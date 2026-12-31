package store

import (
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"sort"
	"time"
)

// ---- 개인 파일 ----

type FileRow struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Mime      string `json:"mime"`
	Size      int64  `json:"size_bytes"`
	SHA256    string `json:"-"`
	State     string `json:"state"`
	CreatedAt int64  `json:"created_at"`
}

const fileSelect = `SELECT id, kind, name, mime, size_bytes, sha256, state, created_at FROM files`

func scanFile(r *sql.Rows) (*FileRow, error) {
	f := &FileRow{}
	return f, r.Scan(&f.ID, &f.Kind, &f.Name, &f.Mime, &f.Size, &f.SHA256, &f.State, &f.CreatedAt)
}

// BeginFile 은 내용을 쓰기 전에 자리를 만든다. 쓰다가 멈춘 자리는 PendingFiles 로 찾아 치운다.
func (d *DB) BeginFile(ctx context.Context, userID, kind, name, mime string) (string, error) {
	if err := cleanText("파일 이름", &name, true, 300); err != nil {
		return "", err
	}
	id := newID()
	_, err := d.ExecContext(ctx, `INSERT INTO files (id, owner_id, kind, name, mime, state, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`, id, userID, kind, name, mime, d.now())
	return id, err
}

func (d *DB) FinishFile(ctx context.Context, id string, size int64, sum string) (*FileRow, error) {
	if err := mustChange(d.ExecContext(ctx, `UPDATE files SET size_bytes = ?, sha256 = ?, state = 'ready' WHERE id = ? AND state = 'pending'`, size, sum, id)); err != nil {
		return nil, err
	}
	return queryOne(ctx, d, scanFile, fileSelect+` WHERE id = ?`, id)
}

func (d *DB) DropFile(ctx context.Context, id string) error {
	_, err := d.ExecContext(ctx, `DELETE FROM files WHERE id = ?`, id)
	return err
}

func (d *DB) File(ctx context.Context, userID, id string) (*FileRow, error) {
	return queryOne(ctx, d, scanFile, fileSelect+` WHERE id = ? AND owner_id = ? AND state <> 'pending'`, id, userID)
}

func (d *DB) FilesUsed(ctx context.Context) (n int64, err error) {
	return n, d.QueryRowContext(ctx, `SELECT coalesce(sum(size_bytes), 0) FROM files`).Scan(&n)
}

func (d *DB) SetFileState(ctx context.Context, id, state string) error {
	_, err := d.ExecContext(ctx, `UPDATE files SET state = ? WHERE id = ? AND state <> 'pending'`, state, id)
	return err
}

// ReplaceFile 은 없어진 원본을 같은 내용의 파일로 다시 잇는다. 내용이 다르면 거절한다.
func (d *DB) ReplaceFile(ctx context.Context, userID, id, sum string) error {
	f, err := d.File(ctx, userID, id)
	if err != nil {
		return err
	}
	if f.SHA256 != sum {
		return badInput("처음 올린 파일과 내용이 다릅니다. 다른 판본으로 새로 등록해 주세요")
	}
	return d.SetFileState(ctx, id, "ready")
}

func (d *DB) ReadyFiles(ctx context.Context) ([]FileRow, error) { return readyFiles(ctx, d) }

func readyFiles(ctx context.Context, q querier) ([]FileRow, error) {
	list, err := queryAll(ctx, q, scanFile, fileSelect+` WHERE state <> 'pending' AND kind <> 'omr' ORDER BY id`)
	out := make([]FileRow, len(list))
	for i, f := range list {
		out[i] = *f
	}
	return out, err
}

// FileIndex 는 백업 DB 에 적힌 파일 목록이다. 개인 파일 표가 없는 옛 백업은 빈 목록이다.
func FileIndex(ctx context.Context, path string) ([]FileRow, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro&immutable=1")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	var n int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'files'`).Scan(&n); err != nil || n == 0 {
		return nil, err
	}
	return readyFiles(ctx, db)
}

// StaleFiles 는 지워도 되는 파일이다: 쓰다 만 것, 끝난 변환의 입력 그림, 하루가 지나도 아무 데도 쓰지 않은 것.
func (d *DB) StaleFiles(ctx context.Context) ([]string, error) {
	now := d.now()
	return queryAll(ctx, d, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `
SELECT id FROM files f WHERE (state = 'pending' AND created_at < ?1)
    OR (kind = 'omr' AND created_at < ?2 AND NOT EXISTS (SELECT 1 FROM conversion_pages p JOIN conversion_jobs j ON j.id = p.job_id WHERE p.file_id = f.id AND j.state IN ('queued', 'running')))
    OR (kind = 'score' AND created_at < ?3 AND NOT EXISTS (SELECT 1 FROM score_files x WHERE x.file_id = f.id)
        AND NOT EXISTS (SELECT 1 FROM import_items i JOIN import_batches b ON b.id = i.batch_id WHERE i.file_id = f.id AND i.state IN ('preview', 'waiting', 'converting', 'failed') AND b.updated_at > ?2))
    OR (kind = 'recording' AND created_at < ?3 AND NOT EXISTS (SELECT 1 FROM recordings x WHERE x.file_id = f.id) AND NOT EXISTS (SELECT 1 FROM score_backings x WHERE x.file_id = f.id))`,
		now-3600_000, now-7*24*3600_000, now-24*3600_000)
}

// Purge 는 휴지통의 곡, 악보, 녹음을 영구 삭제하고 지울 파일 ID 를 돌려준다.
func (d *DB) Purge(ctx context.Context, userID, kind, id string) (files []string, err error) {
	str := func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }
	err = d.tx(ctx, func(tx *sql.Tx) error {
		switch kind {
		case "recording":
			files, err = queryAll(ctx, tx, str, `SELECT file_id FROM recordings WHERE id = ? AND user_id = ? AND trashed_at IS NOT NULL`, id, userID)
			if err != nil || len(files) == 0 {
				return orNotFound(err)
			}
			_, err = tx.ExecContext(ctx, `DELETE FROM recordings WHERE id = ?`, id)
		case "score", "piece":
			col, table := "id", "scores"
			if kind == "piece" {
				col, table = "piece_id", "pieces"
			}
			if err := mustChange(tx.ExecContext(ctx, `UPDATE `+table+` SET updated_at = updated_at WHERE id = ? AND owner_id = ? AND trashed_at IS NOT NULL`, id, userID)); err != nil {
				return err
			}
			files, err = queryAll(ctx, tx, str, `SELECT x.file_id FROM score_files x JOIN scores s ON s.id = x.score_id WHERE s.`+col+` = ? AND NOT EXISTS (SELECT 1 FROM score_files y JOIN scores t ON t.id = y.score_id WHERE y.file_id = x.file_id AND t.`+col+` <> ?)`, id, id)
			if err != nil {
				return err
			}
			songs, err := queryAll(ctx, tx, str, `SELECT b.file_id FROM score_backings b JOIN scores s ON s.id = b.score_id WHERE s.`+col+` = ?`, id)
			if err != nil {
				return err
			}
			files = append(files, songs...)
			_, err = tx.ExecContext(ctx, `DELETE FROM `+table+` WHERE id = ?`, id)
		default:
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		for _, f := range files {
			if _, err := tx.ExecContext(ctx, `DELETE FROM files WHERE id = ? AND owner_id = ?`, f, userID); err != nil {
				return err
			}
		}
		return nil
	})
	return files, err
}

func orNotFound(err error) error {
	if err == nil {
		return ErrNotFound
	}
	return err
}

// ---- 변환본과 교정본 ----

type Version struct {
	ID        string  `json:"id"`
	ScoreID   string  `json:"score_id"`
	No        int     `json:"no"`
	ParentID  *string `json:"parent_id"`
	Origin    string  `json:"origin"`
	Label     string  `json:"label"`
	Reviewed  bool    `json:"reviewed"`
	Current   bool    `json:"current"`
	CreatedAt int64   `json:"created_at"`
}

const versionSelect = `SELECT id, score_id, no, parent_id, origin, label, reviewed, is_current, created_at FROM score_versions`

func scanVersion(r *sql.Rows) (*Version, error) {
	v := &Version{}
	return v, r.Scan(&v.ID, &v.ScoreID, &v.No, &v.ParentID, &v.Origin, &v.Label, &v.Reviewed, &v.Current, &v.CreatedAt)
}

func pack(b []byte) []byte {
	var out bytes.Buffer
	w := gzip.NewWriter(&out)
	w.Write(b)
	w.Close()
	return out.Bytes()
}

func unpack(b []byte) ([]byte, error) {
	r, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	return io.ReadAll(r)
}

func (d *DB) Versions(ctx context.Context, userID, scoreID string) ([]*Version, error) {
	if err := visibleScore(ctx, d, userID, scoreID); err != nil {
		return nil, err
	}
	return queryAll(ctx, d, scanVersion, versionSelect+` WHERE score_id = ? AND owner_id = ? ORDER BY no DESC`, scoreID, userID)
}

func (d *DB) VersionXML(ctx context.Context, userID, id string) ([]byte, error) {
	var b []byte
	err := d.QueryRowContext(ctx, `SELECT xml_gz FROM score_versions WHERE id = ? AND owner_id = ?`, id, userID).Scan(&b)
	if err == sql.ErrNoRows {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return unpack(b)
}

type VersionInput struct {
	XML      []byte
	ParentID *string
	Origin   string
	Label    string
	Reviewed bool
	Current  bool
	index    *indexInput
}

// AddVersion 은 늘 새 판을 만든다. parent 가 지금 판이 아니면 저장은 하되 지금 판을 바꾸지 않고 ErrConflict 를 함께 돌려준다.
func (d *DB) AddVersion(ctx context.Context, userID, scoreID string, in VersionInput) (v *Version, err error) {
	if err := cleanText("판 이름", &in.Label, false, 200); err != nil {
		return nil, err
	}
	conflict := false
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if err := visibleScore(ctx, tx, userID, scoreID); err != nil {
			return err
		}
		v, conflict, err = d.addVersion(ctx, tx, userID, scoreID, in)
		return err
	})
	if err == nil && conflict {
		err = ErrConflict
	}
	return v, err
}

func (d *DB) addVersion(ctx context.Context, tx *sql.Tx, userID, scoreID string, in VersionInput) (*Version, bool, error) {
	var cur *string
	var no int
	if err := tx.QueryRowContext(ctx, `SELECT (SELECT id FROM score_versions WHERE score_id = ?1 AND owner_id = ?2 AND is_current = 1), coalesce(max(no), 0) + 1 FROM score_versions WHERE score_id = ?1 AND owner_id = ?2`, scoreID, userID).Scan(&cur, &no); err != nil {
		return nil, false, err
	}
	conflict := in.Origin == "edit" && in.ParentID != nil && cur != nil && *cur != *in.ParentID
	makeCurrent := cur == nil || in.Current && !conflict
	if in.ParentID != nil {
		if err := exists(ctx, tx, "이전 판", `SELECT count(*) FROM score_versions WHERE id = ? AND score_id = ? AND owner_id = ?`, *in.ParentID, scoreID, userID); err != nil {
			return nil, false, err
		}
	}
	if makeCurrent {
		if _, err := tx.ExecContext(ctx, `UPDATE score_versions SET is_current = 0 WHERE score_id = ? AND owner_id = ?`, scoreID, userID); err != nil {
			return nil, false, err
		}
	}
	id := newID()
	if _, err := tx.ExecContext(ctx, `INSERT INTO score_versions (id, score_id, owner_id, no, parent_id, origin, label, reviewed, is_current, xml_gz, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, scoreID, userID, no, in.ParentID, in.Origin, in.Label, in.Reviewed, makeCurrent, pack(in.XML), d.now()); err != nil {
		return nil, false, err
	}
	idx := indexInput{}
	if in.index != nil {
		idx = *in.index
	}
	var bad *InputError
	if _, _, err := d.indexVersion(ctx, tx, id, in.XML, idx); err != nil && !errors.As(err, &bad) {
		return nil, false, err // 분석하지 못한 악보도 저장은 한다
	}
	if in.ParentID != nil {
		if err := d.carryFingerings(ctx, tx, userID, *in.ParentID, id, in.XML); err != nil {
			return nil, false, err
		}
		if err := d.indexCases(ctx, tx, userID, id); err != nil {
			return nil, false, err
		}
	}
	v, err := queryOne(ctx, tx, scanVersion, versionSelect+` WHERE id = ?`, id)
	return v, conflict, err
}

// SetVersion 은 지금 쓰는 판, 검토 여부, 이름을 바꾼다.
func (d *DB) SetVersion(ctx context.Context, userID, id string, current, reviewed *bool, label *string) (*Version, error) {
	if err := cleanText("판 이름", label, false, 200); err != nil {
		return nil, err
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		v, err := queryOne(ctx, tx, scanVersion, versionSelect+` WHERE id = ? AND owner_id = ?`, id, userID)
		if err != nil {
			return err
		}
		if current != nil && *current {
			if _, err := tx.ExecContext(ctx, `UPDATE score_versions SET is_current = 0 WHERE score_id = ? AND owner_id = ?`, v.ScoreID, userID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE score_versions SET is_current = 1 WHERE id = ?`, id); err != nil {
				return err
			}
		}
		if _, err = tx.ExecContext(ctx, `UPDATE score_versions SET reviewed = coalesce(?, reviewed), label = coalesce(?, label) WHERE id = ?`, reviewed, label, id); err != nil {
			return err
		}
		if reviewed != nil && *reviewed {
			if _, err = tx.ExecContext(ctx, `UPDATE conversion_jobs SET state = 'done' WHERE state = 'review' AND user_id = ? AND score_id = ?`, userID, v.ScoreID); err != nil {
				return err
			}
		}
		if err := d.indexCases(ctx, tx, userID, id); err != nil {
			return err
		}
		return d.refreshItem(ctx, tx, id)
	})
	if err != nil {
		return nil, err
	}
	return queryOne(ctx, d, scanVersion, versionSelect+` WHERE id = ?`, id)
}

// ---- 악보 위 표시 ----

type Annotation struct {
	ID        string          `json:"id"`
	VersionID *string         `json:"version_id"`
	Kind      string          `json:"kind"`
	Anchor    json.RawMessage `json:"anchor"`
	Data      json.RawMessage `json:"data"`
	State     string          `json:"state"`
	UpdatedAt int64           `json:"updated_at"`
}

func (d *DB) Annotations(ctx context.Context, userID, scoreID string) ([]*Annotation, error) {
	if err := visibleScore(ctx, d, userID, scoreID); err != nil {
		return nil, err
	}
	return queryAll(ctx, d, func(r *sql.Rows) (*Annotation, error) {
		a, x, y := &Annotation{}, "", ""
		err := r.Scan(&a.ID, &a.VersionID, &a.Kind, &x, &y, &a.State, &a.UpdatedAt)
		a.Anchor, a.Data = json.RawMessage(x), json.RawMessage(y)
		return a, err
	}, `SELECT id, version_id, kind, anchor_json, data_json, state, updated_at FROM score_annotations WHERE user_id = ? AND score_id = ? ORDER BY created_at`, userID, scoreID)
}

var annotationKinds = map[string]bool{"finger": true, "string": true, "bow": true, "slur": true, "position": true, "ornament": true, "yul": true, "jangdan": true, "memo": true, "weak": true, "section": true}

// SaveAnnotations 는 여러 표시를 한 번에 넣고 고치고 지운다. 화면이 만든 UUID 를 그대로 쓰므로 다시 보내도 늘지 않는다.
func (d *DB) SaveAnnotations(ctx context.Context, userID, scoreID string, put []Annotation, del []string) error {
	if len(put)+len(del) > 5000 {
		return badInput("한 번에 저장할 표시가 너무 많습니다")
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		if err := visibleScore(ctx, tx, userID, scoreID); err != nil {
			return err
		}
		now := d.now()
		for _, a := range put {
			if len(a.ID) < 8 || len(a.ID) > 64 || !annotationKinds[a.Kind] || a.State != "" && a.State != "ok" && a.State != "review" {
				return badInput("표시 형식이 올바르지 않습니다")
			}
			if a.State == "" {
				a.State = "ok"
			}
			if err := checkJSON(a.Anchor, 2048); err != nil {
				return err
			}
			if err := checkJSON(a.Data, 8192); err != nil {
				return err
			}
			if a.VersionID != nil {
				if err := exists(ctx, tx, "판", `SELECT count(*) FROM score_versions WHERE id = ? AND score_id = ? AND owner_id = ?`, *a.VersionID, scoreID, userID); err != nil {
					return err
				}
			}
			if err := mustChange(tx.ExecContext(ctx, `INSERT INTO score_annotations (id, user_id, score_id, version_id, kind, anchor_json, data_json, state, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
				ON CONFLICT (id) DO UPDATE SET version_id = ?4, kind = ?5, anchor_json = ?6, data_json = ?7, state = ?8, updated_at = ?9 WHERE user_id = ?2 AND score_id = ?3`,
				a.ID, userID, scoreID, a.VersionID, a.Kind, string(a.Anchor), string(a.Data), a.State, now)); err != nil {
				return err
			}
		}
		for _, id := range del {
			if _, err := tx.ExecContext(ctx, `DELETE FROM score_annotations WHERE id = ? AND user_id = ? AND score_id = ?`, id, userID, scoreID); err != nil {
				return err
			}
		}
		return nil
	})
}

// ---- 이름 붙인 개인 설정 ----

type Doc struct {
	ID        string          `json:"id"`
	Kind      string          `json:"kind"`
	Name      string          `json:"name"`
	PieceID   *string         `json:"piece_id"`
	ScoreID   *string         `json:"score_id"`
	Data      json.RawMessage `json:"data"`
	Version   int             `json:"version"`
	Trashed   *int64          `json:"trashed_at,omitempty"`
	UpdatedAt int64           `json:"updated_at"`
}

const docSelect = `SELECT id, kind, name, piece_id, score_id, data_json, version, trashed_at, updated_at FROM user_docs`

func scanDoc(r *sql.Rows) (*Doc, error) {
	x, data := &Doc{}, ""
	err := r.Scan(&x.ID, &x.Kind, &x.Name, &x.PieceID, &x.ScoreID, &data, &x.Version, &x.Trashed, &x.UpdatedAt)
	x.Data = json.RawMessage(data)
	return x, err
}

func (d *DB) Docs(ctx context.Context, userID, kind, pieceID, scoreID string, trashed bool) ([]*Doc, error) {
	return queryAll(ctx, d, scanDoc, docSelect+` WHERE user_id = ?1 AND (?2 = '' OR kind = ?2) AND (?3 = '' OR piece_id = ?3) AND (?4 = '' OR score_id = ?4) AND (trashed_at IS NOT NULL) = ?5 ORDER BY kind, name, created_at`, userID, kind, pieceID, scoreID, trashed)
}

func (d *DB) Doc(ctx context.Context, userID, id string) (*Doc, error) {
	return queryOne(ctx, d, scanDoc, docSelect+` WHERE id = ? AND user_id = ?`, id, userID)
}

type DocInput struct {
	Kind        string          `json:"kind"`
	Name        *string         `json:"name"`
	PieceID     *string         `json:"piece_id"`
	ScoreID     *string         `json:"score_id"`
	Data        json.RawMessage `json:"data"`
	BaseVersion int             `json:"base_version"`
}

const maxDoc = 1 << 20

func (d *DB) CreateDoc(ctx context.Context, userID string, in DocInput) (*Doc, error) {
	if in.Name == nil {
		return nil, badInput("이름이 필요합니다")
	}
	if err := cleanText("이름", in.Name, true, 200); err != nil {
		return nil, err
	}
	if err := checkJSON(in.Data, maxDoc); err != nil {
		return nil, err
	}
	id := newID()
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if in.PieceID != nil {
			if err := visiblePiece(ctx, tx, userID, *in.PieceID); err != nil {
				return err
			}
		}
		if in.ScoreID != nil {
			if err := visibleScore(ctx, tx, userID, *in.ScoreID); err != nil {
				return err
			}
		}
		if in.Kind == "prefs" { // 두 화면이 동시에 처음 만들 수 있다. 먼저 만든 것을 쓴다
			old, err := queryOne(ctx, tx, scanDoc, docSelect+` WHERE user_id = ? AND kind = 'prefs' AND name = ?`, userID, *in.Name)
			if err == nil {
				id = old.ID
				return nil
			} else if err != ErrNotFound {
				return err
			}
		}
		now := d.now()
		_, err := tx.ExecContext(ctx, `INSERT INTO user_docs (id, user_id, kind, name, piece_id, score_id, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, userID, in.Kind, *in.Name, in.PieceID, in.ScoreID, string(in.Data), now, now)
		if err != nil && in.Kind != "" {
			return badInput("저장할 수 없는 종류입니다")
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	return d.Doc(ctx, userID, id)
}

// UpdateDoc 은 다른 화면이 먼저 저장했으면 ErrConflict 를 돌려준다. 바뀌기 전 내용은 최근 20개를 남긴다.
func (d *DB) UpdateDoc(ctx context.Context, userID, id string, in DocInput) (*Doc, error) {
	if err := cleanText("이름", in.Name, true, 200); err != nil {
		return nil, err
	}
	if len(in.Data) > 0 {
		if err := checkJSON(in.Data, maxDoc); err != nil {
			return nil, err
		}
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		old, err := queryOne(ctx, tx, scanDoc, docSelect+` WHERE id = ? AND user_id = ?`, id, userID)
		if err != nil {
			return err
		}
		if old.Version != in.BaseVersion {
			return ErrConflict
		}
		var data any
		if len(in.Data) > 0 && string(in.Data) != string(old.Data) {
			data = string(in.Data)
			if old.Kind != "prefs" {
				if _, err := tx.ExecContext(ctx, `INSERT INTO user_doc_history VALUES (?, ?, ?, ?)`, id, old.Version, string(old.Data), old.UpdatedAt); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, `DELETE FROM user_doc_history WHERE doc_id = ? AND version <= ?`, id, old.Version-20); err != nil {
					return err
				}
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE user_docs SET name = coalesce(?, name), data_json = coalesce(?, data_json), version = version + 1, updated_at = ? WHERE id = ?`, in.Name, data, d.now(), id)
		return err
	})
	if err != nil {
		return nil, err
	}
	return d.Doc(ctx, userID, id)
}

type DocRevision struct {
	Version int             `json:"version"`
	Data    json.RawMessage `json:"data"`
	SavedAt int64           `json:"saved_at"`
}

func (d *DB) DocHistory(ctx context.Context, userID, id string) ([]*DocRevision, error) {
	return queryAll(ctx, d, func(r *sql.Rows) (*DocRevision, error) {
		v, data := &DocRevision{}, ""
		err := r.Scan(&v.Version, &data, &v.SavedAt)
		v.Data = json.RawMessage(data)
		return v, err
	}, `SELECT h.version, h.data_json, h.saved_at FROM user_doc_history h JOIN user_docs u ON u.id = h.doc_id WHERE u.id = ? AND u.user_id = ? ORDER BY h.version DESC`, id, userID)
}

// ---- 연습 기록 ----

type SessionInput struct {
	Activity  string          `json:"activity"`
	PieceID   *string         `json:"piece_id"`
	SectionID *string         `json:"section_id"`
	ScoreID   *string         `json:"score_id"`
	Mode      string          `json:"mode"`
	Range     json.RawMessage `json:"range"`
	BPM       *float64        `json:"bpm"` // 한 회를 끝까지 마친 가장 빠른 속도
	Rounds    int             `json:"rounds"`
	Finished  bool            `json:"finished"`
	Accurate  *bool           `json:"accurate"`
	Note      *string         `json:"note"`
	Spans     []Range         `json:"spans"`
}

type PracticeSession struct {
	ID         string          `json:"id"`
	Activity   string          `json:"activity"`
	PieceID    *string         `json:"piece_id"`
	PieceTitle *string         `json:"piece_title"`
	SectionID  *string         `json:"section_id"`
	ScoreID    *string         `json:"score_id"`
	Mode       string          `json:"mode"`
	Range      json.RawMessage `json:"range"`
	BPM        *float64        `json:"bpm"`
	Rounds     int             `json:"rounds"`
	Finished   bool            `json:"finished"`
	Accurate   *bool           `json:"accurate"`
	ActiveMS   int64           `json:"active_ms"`
	Note       string          `json:"note"`
	StartedAt  int64           `json:"started_at"`
}

const sessionSelect = `SELECT s.id, s.activity, s.piece_id, p.title, s.section_id, s.score_id, s.mode, s.range_json, s.bpm, s.rounds, s.finished, s.accurate, s.active_ms, s.note, s.started_at
  FROM practice_sessions s LEFT JOIN pieces p ON p.id = s.piece_id`

func scanSession(r *sql.Rows) (*PracticeSession, error) {
	s, g := &PracticeSession{}, ""
	err := r.Scan(&s.ID, &s.Activity, &s.PieceID, &s.PieceTitle, &s.SectionID, &s.ScoreID, &s.Mode, &g, &s.BPM, &s.Rounds, &s.Finished, &s.Accurate, &s.ActiveMS, &s.Note, &s.StartedAt)
	s.Range = json.RawMessage(g)
	return s, err
}

// SavePractice 는 화면이 만든 세션 ID 로 여러 번 불러도 되는 저장이다. spans 는 실제로 연습한 벽시계 구간이고,
// 이미 다른 화면이 기록한 시각과 겹치는 부분은 더하지 않는다.
func (d *DB) SavePractice(ctx context.Context, userID, id string, in SessionInput) (*PracticeSession, error) {
	if len(id) < 8 || len(id) > 64 || in.Activity == "" || len(in.Activity) > 40 || len(in.Mode) > 40 || len(in.Spans) > 500 || in.Rounds < 0 {
		return nil, badInput("연습 기록 형식이 올바르지 않습니다")
	}
	if len(in.Range) == 0 {
		in.Range = json.RawMessage("{}")
	}
	if err := checkJSON(in.Range, 4096); err != nil {
		return nil, err
	}
	if in.Note != nil && len(*in.Note) > 5000 {
		return nil, badInput("메모가 너무 깁니다")
	}
	now := d.now()
	for _, s := range in.Spans {
		if s[1] <= s[0] || s[1] > now+60_000 || s[0] < now-7*24*3600_000 || s[1]-s[0] > 3600_000 {
			return nil, badInput("연습한 시각이 올바르지 않습니다")
		}
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if in.PieceID != nil {
			if err := visiblePiece(ctx, tx, userID, *in.PieceID); err != nil {
				return err
			}
		}
		if in.ScoreID != nil {
			if err := visibleScore(ctx, tx, userID, *in.ScoreID); err != nil {
				return err
			}
		}
		start := now
		for _, s := range in.Spans {
			start = min(start, s[0])
		}
		if err := mustChange(tx.ExecContext(ctx, `INSERT INTO practice_sessions (id, user_id, activity, piece_id, section_id, score_id, mode, range_json, bpm, rounds, finished, accurate, note, started_at, updated_at)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, coalesce(?13, ''), ?14, ?15)
			ON CONFLICT (id) DO UPDATE SET mode = ?7, range_json = ?8, bpm = CASE WHEN ?9 IS NULL THEN bpm ELSE max(coalesce(bpm, 0), ?9) END, rounds = max(rounds, ?10), finished = max(finished, ?11), accurate = coalesce(?12, accurate), note = coalesce(?13, note), updated_at = ?15
			WHERE user_id = ?2`, id, userID, in.Activity, in.PieceID, in.SectionID, in.ScoreID, in.Mode, string(in.Range), in.BPM, in.Rounds, in.Finished, in.Accurate, in.Note, start, now)); err != nil {
			return err
		}
		var added int64
		for _, s := range in.Spans {
			busy, err := queryAll(ctx, tx, func(r *sql.Rows) (v Range, err error) { return v, r.Scan(&v[0], &v[1]) }, `SELECT start_ms, end_ms FROM practice_spans WHERE user_id = ? AND start_ms < ? AND end_ms > ? ORDER BY start_ms`, userID, s[1], s[0])
			if err != nil {
				return err
			}
			for _, free := range subtract(s, busy) {
				if _, err := tx.ExecContext(ctx, `INSERT INTO practice_spans VALUES (?, ?, ?, ?)`, userID, free[0], free[1], id); err != nil {
					return err
				}
				added += free[1] - free[0]
			}
		}
		if added > 0 {
			if _, err := tx.ExecContext(ctx, `UPDATE practice_sessions SET active_ms = active_ms + ? WHERE id = ?`, added, id); err != nil {
				return err
			}
			if in.PieceID != nil {
				if _, err := tx.ExecContext(ctx, `INSERT INTO piece_states (user_id, piece_id, practiced_at, updated_at) VALUES (?1, ?2, ?3, ?3) ON CONFLICT (user_id, piece_id) DO UPDATE SET practiced_at = ?3`, userID, *in.PieceID, now); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return queryOne(ctx, d, scanSession, sessionSelect+` WHERE s.id = ?`, id)
}

// subtract 는 시작 순서로 정렬된 busy 를 뺀 나머지다.
func subtract(s Range, busy []Range) (out []Range) {
	at := s[0]
	for _, b := range busy {
		if b[0] > at {
			out = append(out, Range{at, min(b[0], s[1])})
		}
		at = max(at, b[1])
	}
	if at < s[1] {
		out = append(out, Range{at, s[1]})
	}
	return out
}

func (d *DB) PracticeSessions(ctx context.Context, userID, pieceID string, limit int) ([]*PracticeSession, error) {
	return queryAll(ctx, d, scanSession, sessionSelect+` WHERE s.user_id = ?1 AND (?2 = '' OR s.piece_id = ?2) AND s.active_ms > 0 ORDER BY s.started_at DESC LIMIT ?3`, userID, pieceID, limit)
}

type DayTotal struct {
	Day string           `json:"day"` // 한국 날짜
	MS  int64            `json:"ms"`
	By  map[string]int64 `json:"by"`
}

type PieceTotal struct {
	PieceID string   `json:"piece_id"`
	Title   string   `json:"title"`
	MS      int64    `json:"ms"`
	BPM     *float64 `json:"best_bpm"`
	Rounds  int      `json:"rounds"`
	Last    int64    `json:"last_at"`
	Rating  int      `json:"rating"`
	Goal    string   `json:"goal"`
}

type PracticeStats struct {
	Days   []*DayTotal   `json:"days"`
	Pieces []*PieceTotal `json:"pieces"`
}

// PracticeStats 는 [from, to) 의 연습 시간을 한국 자정에서 나눠 날짜별로 더한다.
func (d *DB) PracticeStats(ctx context.Context, userID string, from, to int64) (*PracticeStats, error) {
	type span struct {
		a, b int64
		act  string
	}
	list, err := queryAll(ctx, d, func(r *sql.Rows) (v span, err error) { return v, r.Scan(&v.a, &v.b, &v.act) },
		`SELECT p.start_ms, p.end_ms, s.activity FROM practice_spans p JOIN practice_sessions s ON s.id = p.session_id WHERE p.user_id = ? AND p.end_ms > ? AND p.start_ms < ?`, userID, from, to)
	if err != nil {
		return nil, err
	}
	days := map[string]*DayTotal{}
	for _, s := range list {
		a, b := max(s.a, from), min(s.b, to)
		for a < b {
			t := time.UnixMilli(a).In(kst)
			next := time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, kst).UnixMilli()
			end := min(b, next)
			key := t.Format("2006-01-02")
			if days[key] == nil {
				days[key] = &DayTotal{Day: key, By: map[string]int64{}}
			}
			days[key].MS += end - a
			days[key].By[s.act] += end - a
			a = end
		}
	}
	out := &PracticeStats{Days: []*DayTotal{}}
	for _, v := range days {
		out.Days = append(out.Days, v)
	}
	sort.Slice(out.Days, func(i, j int) bool { return out.Days[i].Day < out.Days[j].Day })
	out.Pieces, err = queryAll(ctx, d, func(r *sql.Rows) (*PieceTotal, error) {
		p := &PieceTotal{}
		return p, r.Scan(&p.PieceID, &p.Title, &p.MS, &p.BPM, &p.Rounds, &p.Last, &p.Rating, &p.Goal)
	}, `SELECT s.piece_id, p.title, sum(s.active_ms), max(s.bpm), sum(s.rounds), max(s.updated_at), coalesce(max(x.rating), 0), coalesce(max(x.goal), '')
		FROM practice_sessions s JOIN pieces p ON p.id = s.piece_id LEFT JOIN piece_states x ON x.piece_id = s.piece_id AND x.user_id = s.user_id
		WHERE s.user_id = ? AND s.started_at >= ? AND s.started_at < ? AND s.active_ms > 0 GROUP BY s.piece_id, p.title ORDER BY 3 DESC`, userID, from, to)
	return out, err
}

type PitchResult struct {
	ID        string          `json:"id"`
	SessionID *string         `json:"session_id"`
	PieceID   *string         `json:"piece_id"`
	ScoreID   *string         `json:"score_id"`
	Data      json.RawMessage `json:"data"`
	CreatedAt int64           `json:"created_at"`
}

func (d *DB) AddPitchResult(ctx context.Context, userID string, in PitchResult) (string, error) {
	if err := checkJSON(in.Data, 256<<10); err != nil {
		return "", err
	}
	id := newID()
	return id, d.tx(ctx, func(tx *sql.Tx) error {
		if in.PieceID != nil {
			if err := visiblePiece(ctx, tx, userID, *in.PieceID); err != nil {
				return err
			}
		}
		if in.ScoreID != nil {
			if err := visibleScore(ctx, tx, userID, *in.ScoreID); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO pitch_results VALUES (?, ?, (SELECT id FROM practice_sessions WHERE id = ? AND user_id = ?), ?, ?, ?, ?)`, id, userID, in.SessionID, userID, in.PieceID, in.ScoreID, string(in.Data), d.now())
		return err
	})
}

func (d *DB) PitchResults(ctx context.Context, userID, pieceID string, limit int) ([]*PitchResult, error) {
	return queryAll(ctx, d, func(r *sql.Rows) (*PitchResult, error) {
		p, data := &PitchResult{}, ""
		err := r.Scan(&p.ID, &p.SessionID, &p.PieceID, &p.ScoreID, &data, &p.CreatedAt)
		p.Data = json.RawMessage(data)
		return p, err
	}, `SELECT id, session_id, piece_id, score_id, data_json, created_at FROM pitch_results WHERE user_id = ?1 AND (?2 = '' OR piece_id = ?2) ORDER BY created_at DESC LIMIT ?3`, userID, pieceID, limit)
}

// ---- 녹음 ----

type Recording struct {
	ID         string          `json:"id"`
	FileID     string          `json:"file_id"`
	Mime       string          `json:"mime"`
	Size       int64           `json:"size_bytes"`
	PieceID    *string         `json:"piece_id"`
	PieceTitle *string         `json:"piece_title"`
	ScoreID    *string         `json:"score_id"`
	Title      string          `json:"title"`
	Range      json.RawMessage `json:"range"`
	BPM        *float64        `json:"bpm"`
	DurationMS int64           `json:"duration_ms"`
	OffsetMS   int64           `json:"offset_ms"`
	Note       string          `json:"note"`
	Trashed    *int64          `json:"trashed_at,omitempty"`
	CreatedAt  int64           `json:"created_at"`
	Edit       json.RawMessage `json:"edit"`    // 자르기, 음량, 잔향, 잡음 줄이기. 녹음 원본은 바꾸지 않는다
	Backing    json.RawMessage `json:"backing"` // 함께 울린 반주를 다시 만들 판본과 속도
}

const recordingSelect = `SELECT r.id, r.file_id, f.mime, f.size_bytes, r.piece_id, p.title, r.score_id, r.title, r.range_json, r.bpm, r.duration_ms, r.offset_ms, r.note, r.trashed_at, r.created_at, r.edit_json, r.backing_json
  FROM recordings r JOIN files f ON f.id = r.file_id LEFT JOIN pieces p ON p.id = r.piece_id`

func scanRecording(r *sql.Rows) (*Recording, error) {
	x, g, e, b := &Recording{}, "", "", ""
	err := r.Scan(&x.ID, &x.FileID, &x.Mime, &x.Size, &x.PieceID, &x.PieceTitle, &x.ScoreID, &x.Title, &g, &x.BPM, &x.DurationMS, &x.OffsetMS, &x.Note, &x.Trashed, &x.CreatedAt, &e, &b)
	x.Range, x.Edit, x.Backing = json.RawMessage(g), json.RawMessage(e), json.RawMessage(b)
	return x, err
}

func (d *DB) Recordings(ctx context.Context, userID, pieceID string, trashed bool) ([]*Recording, error) {
	return queryAll(ctx, d, scanRecording, recordingSelect+` WHERE r.user_id = ?1 AND (?2 = '' OR r.piece_id = ?2) AND (r.trashed_at IS NOT NULL) = ?3 ORDER BY r.created_at DESC LIMIT 1000`, userID, pieceID, trashed)
}

func (d *DB) Recording(ctx context.Context, userID, id string) (*Recording, error) {
	return queryOne(ctx, d, scanRecording, recordingSelect+` WHERE r.id = ? AND r.user_id = ?`, id, userID)
}

type RecordingInput struct {
	FileID     string          `json:"file_id"`
	PieceID    *string         `json:"piece_id"`
	ScoreID    *string         `json:"score_id"`
	Title      *string         `json:"title"`
	Range      json.RawMessage `json:"range"`
	BPM        *float64        `json:"bpm"`
	DurationMS int64           `json:"duration_ms"`
	OffsetMS   *int64          `json:"offset_ms"`
	Note       *string         `json:"note"`
	CreatedAt  int64           `json:"created_at"` // 녹음한 시각. 늦게 올려도 유지한다
	Edit       json.RawMessage `json:"edit"`
	Backing    json.RawMessage `json:"backing"`
}

func (in *RecordingInput) check() error {
	if err := cleanText("녹음 이름", in.Title, true, 200); err != nil {
		return err
	}
	if in.Note != nil && len(*in.Note) > 5000 {
		return badInput("메모가 너무 깁니다")
	}
	for _, j := range []json.RawMessage{in.Range, in.Edit, in.Backing} {
		if len(j) > 0 {
			if err := checkJSON(j, 8192); err != nil {
				return err
			}
		}
	}
	return nil
}

func (d *DB) AddRecording(ctx context.Context, userID string, in RecordingInput) (*Recording, error) {
	if in.Title == nil || in.DurationMS < 0 {
		return nil, badInput("녹음 이름과 길이가 필요합니다")
	}
	if err := in.check(); err != nil {
		return nil, err
	}
	if len(in.Range) == 0 {
		in.Range = json.RawMessage("{}")
	}
	if len(in.Backing) == 0 {
		in.Backing = json.RawMessage("{}")
	}
	id, now := newID(), d.now()
	if in.CreatedAt <= 0 || in.CreatedAt > now+60_000 {
		in.CreatedAt = now
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if err := exists(ctx, tx, "녹음 파일", `SELECT count(*) FROM files WHERE id = ? AND owner_id = ? AND kind = 'recording' AND state = 'ready' AND NOT EXISTS (SELECT 1 FROM score_backings b WHERE b.file_id = files.id)`, in.FileID, userID); err != nil {
			return err
		}
		// 응답을 받지 못해 다시 보낸 저장은 처음 것을 돌려준다
		if err := tx.QueryRowContext(ctx, `SELECT id FROM recordings WHERE file_id = ?`, in.FileID).Scan(&id); err != sql.ErrNoRows {
			return err
		}
		if in.PieceID != nil {
			if err := visiblePiece(ctx, tx, userID, *in.PieceID); err != nil {
				return err
			}
		}
		if in.ScoreID != nil {
			if err := visibleScore(ctx, tx, userID, *in.ScoreID); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO recordings (id, user_id, file_id, piece_id, score_id, title, range_json, bpm, duration_ms, offset_ms, note, created_at, backing_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, coalesce(?, 0), coalesce(?, ''), ?, ?)`,
			id, userID, in.FileID, in.PieceID, in.ScoreID, *in.Title, string(in.Range), in.BPM, in.DurationMS, in.OffsetMS, in.Note, in.CreatedAt, string(in.Backing))
		return err
	})
	if err != nil {
		return nil, err
	}
	return d.Recording(ctx, userID, id)
}

func (d *DB) UpdateRecording(ctx context.Context, userID, id string, in RecordingInput) (*Recording, error) {
	if err := in.check(); err != nil {
		return nil, err
	}
	var rng any
	if len(in.Range) > 0 {
		rng = string(in.Range)
	}
	var edit any
	if len(in.Edit) > 0 {
		edit = string(in.Edit)
	}
	if err := mustChange(d.ExecContext(ctx, `UPDATE recordings SET title = coalesce(?, title), note = coalesce(?, note), offset_ms = coalesce(?, offset_ms), range_json = coalesce(?, range_json), edit_json = coalesce(?, edit_json) WHERE id = ? AND user_id = ?`, in.Title, in.Note, in.OffsetMS, rng, edit, id, userID)); err != nil {
		return nil, err
	}
	return d.Recording(ctx, userID, id)
}
