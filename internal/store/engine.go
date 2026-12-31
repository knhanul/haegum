package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/knhanul/haegum/internal/musicxml"
	"github.com/knhanul/haegum/internal/notation"
)

// EngineJob 은 MuseScore 변환기가 할 일이다. import 는 원본 → MusicXML, export 는 판본 → 다른 형식, songbook 은 여러 악보 → 한 PDF.
type EngineJob struct {
	ID         string          `json:"id"`
	Kind       string          `json:"kind"`
	ScoreID    *string         `json:"score_id"`
	VersionID  *string         `json:"version_id"`
	ItemID     *string         `json:"-"`
	Format     string          `json:"format"`
	Name       string          `json:"name"`
	State      string          `json:"state"`
	Attempt    int             `json:"attempt"`
	Message    string          `json:"message"`
	Log        string          `json:"log"`
	Engine     string          `json:"engine"`
	OutFile    *string         `json:"file_id"`
	Report     json.RawMessage `json:"report"`
	CreatedAt  int64           `json:"created_at"`
	FinishedAt *int64          `json:"finished_at"`
}

const engineSelect = `SELECT id, kind, score_id, version_id, item_id, format, name, state, attempt, message, log, engine, out_file, report_json, created_at, finished_at FROM engine_jobs`

func scanEngine(r *sql.Rows) (*EngineJob, error) {
	j, rep := &EngineJob{}, ""
	err := r.Scan(&j.ID, &j.Kind, &j.ScoreID, &j.VersionID, &j.ItemID, &j.Format, &j.Name, &j.State, &j.Attempt, &j.Message, &j.Log, &j.Engine, &j.OutFile, &rep, &j.CreatedAt, &j.FinishedAt)
	j.Report = json.RawMessage(rep)
	return j, err
}

// ExportFormats 는 MuseScore 3.6.2 로 실제 내보내 본 형식이다.
var ExportFormats = map[string]string{"mscz": "application/x-musescore", "pdf": "application/pdf", "mid": "audio/midi", "svg": "image/svg+xml", "png": "image/png", "mp3": "audio/mpeg", "mxl": "application/vnd.recordare.musicxml"}

func keyOf(parts ...string) string {
	h := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return hex.EncodeToString(h[:])
}

type engineInput struct {
	Kind, Ext, Format, Name, Key, Options string
	Score, Version, Item, File            *string
	XML                                   []byte
}

func (d *DB) addEngine(ctx context.Context, q querier, userID string, in engineInput) (string, error) {
	id := newID()
	var gz []byte
	if in.XML != nil {
		gz = pack(in.XML)
	}
	if in.Options == "" {
		in.Options = "{}"
	}
	_, err := q.ExecContext(ctx, `INSERT INTO engine_jobs (id, user_id, kind, score_id, version_id, item_id, in_file, in_gz, in_ext, format, name, options_json, cache_key, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
		id, userID, in.Kind, in.Score, in.Version, in.Item, in.File, gz, in.Ext, in.Format, in.Name, in.Options, in.Key, d.now())
	return id, err
}

// ExportVersion 은 판본을 다른 형식으로 만든다. 같은 판본, 설정, 엔진으로 만든 파일이 있으면 그대로 쓴다.
// xml 은 운지 표시를 얹은 내보내기용 악보이고, 비면 판본을 그대로 쓴다.
func (d *DB) ExportVersion(ctx context.Context, userID, versionID, format, settings, engine string, xml []byte) (*EngineJob, error) {
	if ExportFormats[format] == "" {
		return nil, badInput("내보낼 수 없는 형식입니다")
	}
	var score, title string
	err := d.QueryRowContext(ctx, `SELECT v.score_id, p.title || CASE WHEN s.title IN ('', p.title) THEN '' ELSE ' - ' || s.title END FROM score_versions v JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id WHERE v.id = ? AND v.owner_id = ?`, versionID, userID).Scan(&score, &title)
	if err == sql.ErrNoRows {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if xml == nil {
		if xml, err = d.VersionXML(ctx, userID, versionID); err != nil {
			return nil, err
		}
	} else if xml, err = musicxml.Normalize(xml); err != nil {
		return nil, badInput("%s", err.Error())
	}
	key := keyOf("export", versionID, format, settings, engine, string(xml))
	old, err := queryOne(ctx, d, scanEngine, engineSelect+` WHERE user_id = ? AND cache_key = ? AND (state IN ('queued', 'running') OR state = 'done' AND out_file IS NOT NULL) ORDER BY created_at DESC LIMIT 1`, userID, key)
	if err != ErrNotFound {
		return old, err
	}
	if err := d.queueRoom(ctx, userID); err != nil {
		return nil, err
	}
	id, err := d.addEngine(ctx, d, userID, engineInput{Kind: "export", Ext: "musicxml", Format: format, Name: title + "." + format, Key: key, Score: &score, Version: &versionID, XML: xml})
	if err != nil {
		return nil, err
	}
	return d.Engine(ctx, userID, id)
}

func (d *DB) queueRoom(ctx context.Context, userID string) error {
	var n int
	if err := d.QueryRowContext(ctx, `SELECT count(*) FROM engine_jobs WHERE user_id = ? AND kind <> 'import' AND state IN ('queued', 'running')`, userID).Scan(&n); err != nil {
		return err
	}
	if n >= 60 {
		return badInput("기다리는 내보내기가 너무 많습니다. 끝난 뒤 다시 요청해 주세요")
	}
	return nil
}

// Songbook 은 고른 악보를 순서대로 묶은 PDF 를 만든다.
func (d *DB) Songbook(ctx context.Context, userID, name string, versionIDs []string, engine string) (*EngineJob, error) {
	if err := cleanText("악보집 이름", &name, true, 100); err != nil {
		return nil, err
	}
	if len(versionIDs) == 0 || len(versionIDs) > 60 {
		return nil, badInput("악보집에는 1~60곡을 넣을 수 있습니다")
	}
	type entry struct {
		Version string `json:"version_id"`
		Title   string `json:"title"`
	}
	list := []entry{}
	for _, id := range versionIDs {
		var t string
		err := d.QueryRowContext(ctx, `SELECT p.title FROM score_versions v JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id WHERE v.id = ? AND v.owner_id = ?`, id, userID).Scan(&t)
		if err == sql.ErrNoRows {
			return nil, badInput("악보집에 넣을 수 없는 악보가 있습니다")
		}
		if err != nil {
			return nil, err
		}
		list = append(list, entry{id, t})
	}
	opts, _ := json.Marshal(list)
	key := keyOf("songbook", name, string(opts), engine)
	old, err := queryOne(ctx, d, scanEngine, engineSelect+` WHERE user_id = ? AND cache_key = ? AND (state IN ('queued', 'running') OR state = 'done' AND out_file IS NOT NULL) ORDER BY created_at DESC LIMIT 1`, userID, key)
	if err != ErrNotFound {
		return old, err
	}
	if err := d.queueRoom(ctx, userID); err != nil {
		return nil, err
	}
	id, err := d.addEngine(ctx, d, userID, engineInput{Kind: "songbook", Ext: "musicxml", Format: "pdf", Name: name + ".pdf", Key: key, Options: string(opts)})
	if err != nil {
		return nil, err
	}
	return d.Engine(ctx, userID, id)
}

func (d *DB) Engine(ctx context.Context, userID, id string) (*EngineJob, error) {
	return queryOne(ctx, d, scanEngine, engineSelect+` WHERE id = ? AND user_id = ?`, id, userID)
}
func (d *DB) Engines(ctx context.Context, userID, scoreID string) ([]*EngineJob, error) {
	return queryAll(ctx, d, scanEngine, engineSelect+` WHERE user_id = ?1 AND kind <> 'import' AND (?2 = '' OR score_id = ?2) ORDER BY created_at DESC LIMIT 60`, userID, scoreID)
}
func (d *DB) RetryEngine(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `UPDATE engine_jobs SET state = 'queued', attempt = 0, message = '', finished_at = NULL WHERE id = ? AND user_id = ? AND state IN ('failed', 'cancelled')`, id, userID))
}
func (d *DB) CancelEngine(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `UPDATE engine_jobs SET state = 'cancelled', lease_until = NULL, finished_at = ?, message = '사용자가 취소했습니다' WHERE id = ? AND user_id = ? AND state IN ('queued', 'running')`, d.now(), id, userID))
}

// ---- 변환기 쪽 ----

type EngineClaim struct {
	ID     string   `json:"id"`
	Kind   string   `json:"kind"`
	Ext    string   `json:"ext"`
	Format string   `json:"format"`
	Name   string   `json:"name"`
	Inputs []string `json:"inputs"` // songbook 이면 제목 목록
}

func (d *DB) expireEngine(ctx context.Context) error {
	now := d.now()
	return d.tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE import_items SET state = CASE WHEN (SELECT attempt FROM engine_jobs j WHERE j.item_id = import_items.id AND j.state = 'running') >= ?1 THEN 'failed' ELSE 'converting' END, error = '변환기가 작업 중에 멈췄습니다', updated_at = ?2
			WHERE id IN (SELECT item_id FROM engine_jobs WHERE state = 'running' AND lease_until < ?2 AND item_id IS NOT NULL)`, maxAttempts, now)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE engine_jobs SET state = CASE WHEN attempt >= ?1 THEN 'failed' ELSE 'queued' END, lease_until = NULL, finished_at = CASE WHEN attempt >= ?1 THEN ?2 END, message = '변환기가 작업 중에 멈췄습니다' WHERE state = 'running' AND lease_until < ?2`, maxAttempts, now)
		return err
	})
}

// ClaimEngine 은 오래 기다린 일 하나를 맡긴다. 악보 인식이 도는 동안에는 주지 않는다. 멈춰 둔 묶음의 일도 건너뛴다.
func (d *DB) ClaimEngine(ctx context.Context, worker, engine string) (c *EngineClaim, err error) {
	if err := d.abandon(ctx, worker); err != nil {
		return nil, err
	}
	if err := d.expireEngine(ctx); err != nil {
		return nil, err
	}
	if err := d.ExpireJobs(ctx); err != nil {
		return nil, err
	}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if busy, err := heavyBusy(ctx, tx); err != nil || busy {
			if err == nil {
				err = ErrNotFound
			}
			return err
		}
		now := d.now()
		opts := ""
		c, err = queryOne(ctx, tx, func(r *sql.Rows) (*EngineClaim, error) {
			c := &EngineClaim{}
			return c, r.Scan(&c.ID, &c.Kind, &c.Ext, &c.Format, &c.Name, &opts)
		}, `SELECT j.id, j.kind, j.in_ext, j.format, j.name, j.options_json FROM engine_jobs j LEFT JOIN import_items i ON i.id = j.item_id LEFT JOIN import_batches b ON b.id = i.batch_id
			WHERE j.state = 'queued' AND (b.id IS NULL OR b.state <> 'paused') ORDER BY j.kind = 'import', j.created_at, j.rowid LIMIT 1`)
		if err != nil {
			return err
		}
		if c.Kind == "songbook" {
			var list []struct {
				Title string `json:"title"`
			}
			json.Unmarshal([]byte(opts), &list)
			for _, e := range list {
				c.Inputs = append(c.Inputs, e.Title)
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE engine_jobs SET state = 'running', attempt = attempt + 1, worker = ?, engine = ?, lease_until = ?, started_at = coalesce(started_at, ?), message = '' WHERE id = ?`, worker, engine, now+leaseMS, now, c.ID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return c, nil
}

// abandon 은 다시 켜진 작업기가 새 일을 물으면 앞서 들고 있던 일을 바로 내려놓는다. 작업기는 한 번에 하나만 한다.
func (d *DB) abandon(ctx context.Context, worker string) error {
	for _, t := range []string{"engine_jobs", "conversion_jobs"} {
		if _, err := d.ExecContext(ctx, `UPDATE `+t+` SET lease_until = 0 WHERE state = 'running' AND worker = ?`, worker); err != nil {
			return err
		}
	}
	return nil
}

func heavyBusy(ctx context.Context, q querier) (bool, error) {
	var n int
	err := q.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM conversion_jobs WHERE state = 'running') + (SELECT count(*) FROM engine_jobs WHERE state = 'running')`).Scan(&n)
	return n > 0, err
}

func (d *DB) BeatEngine(ctx context.Context, worker, id, message string) (bool, error) {
	res, err := d.ExecContext(ctx, `UPDATE engine_jobs SET lease_until = ?, message = ? WHERE id = ? AND worker = ? AND state = 'running'`, d.now()+leaseMS, message, id, worker)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// EngineSource 는 맡은 일의 입력이다. 파일이면 id 를, 아니면 본문을 준다. songbook 은 몇 번째 악보인지로 찾는다.
func (d *DB) EngineSource(ctx context.Context, worker, id string, index int) (file string, body []byte, err error) {
	var f, user, kind, opts *string
	var gz []byte
	err = d.QueryRowContext(ctx, `SELECT in_file, in_gz, user_id, kind, options_json FROM engine_jobs WHERE id = ? AND worker = ? AND state = 'running'`, id, worker).Scan(&f, &gz, &user, &kind, &opts)
	if err == sql.ErrNoRows {
		return "", nil, ErrNotFound
	}
	if err != nil {
		return "", nil, err
	}
	switch {
	case *kind == "songbook":
		var list []struct {
			Version string `json:"version_id"`
		}
		json.Unmarshal([]byte(*opts), &list)
		if index < 0 || index >= len(list) {
			return "", nil, ErrNotFound
		}
		body, err = d.VersionXML(ctx, *user, list[index].Version)
		return "", body, err
	case f != nil:
		return *f, nil, nil
	}
	body, err = unpack(gz)
	return "", body, err
}

// EngineOwner 는 결과 파일을 누구 것으로 저장할지다.
func (d *DB) EngineOwner(ctx context.Context, worker, id string) (userID string, j *EngineJob, err error) {
	j, err = queryOne(ctx, d, func(r *sql.Rows) (*EngineJob, error) { return scanEngine(r) }, engineSelect+` WHERE id = ? AND worker = ? AND state = 'running'`, id, worker)
	if err != nil {
		return "", nil, err
	}
	return userID, j, d.QueryRowContext(ctx, `SELECT user_id FROM engine_jobs WHERE id = ?`, id).Scan(&userID)
}

func (d *DB) FailEngine(ctx context.Context, worker, id, message, log string) error {
	return d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		if err := mustChange(tx.ExecContext(ctx, `UPDATE engine_jobs SET state = 'failed', message = ?, log = ?, lease_until = NULL, finished_at = ? WHERE id = ? AND worker = ? AND state = 'running'`, message, tail(log), now, id, worker)); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE import_items SET state = 'failed', error = ?, updated_at = ? WHERE id = (SELECT item_id FROM engine_jobs WHERE id = ?)`, message, now, id)
		return err
	})
}

func tail(s string) string {
	if len(s) > 8000 {
		s = s[len(s)-8000:]
	}
	return strings.ToValidUTF8(s, "")
}

// FinishImport 는 변환한 MusicXML 을 원본과 견주고 첫 판으로 저장한다.
func (d *DB) FinishImport(ctx context.Context, worker, id string, xml, original []byte, log string) error {
	return d.tx(ctx, func(tx *sql.Tx) error {
		var user, score, ext, engine string
		var item *string
		err := tx.QueryRowContext(ctx, `SELECT user_id, score_id, in_ext, engine, item_id FROM engine_jobs WHERE id = ? AND worker = ? AND state = 'running' AND kind = 'import'`, id, worker).Scan(&user, &score, &ext, &engine, &item)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		in := indexInput{Engine: engine, Settings: "import:" + ext}
		if ext == "mscz" || ext == "mscx" {
			b, err := notation.MSCX(original)
			if err == nil {
				in.Original, err = notation.ParseMSCX(b)
			}
			if err != nil {
				in.Original = nil
			}
		}
		origin, reviewed := "import", true
		if ext == "mid" {
			origin, reviewed = "midi", false
		}
		var cur *string
		if err := tx.QueryRowContext(ctx, `SELECT (SELECT id FROM score_versions WHERE score_id = ? AND owner_id = ? AND is_current = 1)`, score, user).Scan(&cur); err != nil {
			return err
		}
		v, _, err := d.addVersion(ctx, tx, user, score, VersionInput{XML: xml, Origin: origin, Label: "원본에서 변환", ParentID: cur, Reviewed: reviewed, Current: true, index: &in})
		if err != nil {
			return err
		}
		var rep string
		if err := tx.QueryRowContext(ctx, `SELECT report_json FROM version_index WHERE version_id = ?`, v.ID).Scan(&rep); err != nil {
			return err
		}
		now := d.now()
		if rep == "" {
			rep = "{}"
		}
		if _, err := tx.ExecContext(ctx, `UPDATE engine_jobs SET state = 'done', version_id = ?, message = '', log = ?, report_json = ?, lease_until = NULL, finished_at = ? WHERE id = ?`, v.ID, tail(log), rep, now, id); err != nil {
			return err
		}
		if item == nil {
			return nil
		}
		state, err := itemState(ctx, tx, v.ID, reviewed)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE import_items SET state = ?, error = '', updated_at = ? WHERE id = ?`, state, now, *item)
		return err
	})
}

// itemState 는 등록이 끝난 악보를 바로 쓸 수 있는지 확인할 것이 남았는지로 나눈다.
func itemState(ctx context.Context, q querier, versionID string, reviewed bool) (string, error) {
	var rep string
	var unknown int
	if err := q.QueryRowContext(ctx, `SELECT coalesce((SELECT report_json FROM version_index WHERE version_id = ?1), ''), (SELECT count(*) FROM symbol_lines WHERE version_id = ?1 AND confirmed_at IS NULL AND hint IN ('symbol', 'fingering'))`, versionID).Scan(&rep, &unknown); err != nil {
		return "", err
	}
	var r struct {
		OK bool `json:"ok"`
	}
	json.Unmarshal([]byte(rep), &r)
	if !reviewed || unknown > 0 || rep != "" && !r.OK {
		return "review", nil
	}
	return "ready", nil
}

// FinishExport 는 만든 파일을 잇는다. MSCZ 는 다시 열어 본 결과를 판본과 견준 보고를 함께 남긴다.
func (d *DB) FinishExport(ctx context.Context, worker, id, fileID string, reopened []byte, log string) error {
	report := "{}"
	if reopened != nil {
		_, body, err := d.EngineSource(ctx, worker, id, 0)
		if err != nil {
			return err
		}
		a, e1 := notation.ParseXML(body)
		var b *notation.Doc
		norm, e2 := musicxml.Normalize(reopened)
		if e2 == nil {
			b, e2 = notation.ParseXML(norm)
		}
		if e1 != nil || e2 != nil {
			return fmt.Errorf("reopen: %v %v", e1, e2)
		}
		r, _ := notation.Compare(a, b)
		j, _ := json.Marshal(r)
		report = string(j)
	}
	return mustChange(d.ExecContext(ctx, `UPDATE engine_jobs SET state = 'done', out_file = ?, report_json = ?, message = '', log = ?, in_gz = NULL, lease_until = NULL, finished_at = ? WHERE id = ? AND worker = ? AND state = 'running'`, fileID, report, tail(log), d.now(), id, worker))
}

func (d *DB) EngineCounts(ctx context.Context) (queued, running int, err error) {
	return queued, running, d.QueryRowContext(ctx, `SELECT coalesce(sum(state = 'queued'), 0), coalesce(sum(state = 'running'), 0) FROM engine_jobs`).Scan(&queued, &running)
}
