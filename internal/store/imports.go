package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"path"
	"strings"

	"github.com/knhanul/haegum/internal/library"
	"github.com/knhanul/haegum/internal/musicxml"
	"github.com/knhanul/haegum/internal/notation"
)

// 일괄 등록. 고르기 전에는 아무 곡도 만들지 않고, 시작한 뒤에는 파일마다 상태를 남겨 언제 멈춰도 이어서 한다.

type Batch struct {
	ID         string         `json:"id"`
	Name       string         `json:"name"`
	Origin     string         `json:"origin"`
	Folder     string         `json:"folder"`
	State      string         `json:"state"`
	Message    string         `json:"message"`
	Instrument string         `json:"instrument"` // 이 묶음의 악보를 어느 악기용으로 넣을지
	CreatedAt  int64          `json:"created_at"`
	UpdatedAt  int64          `json:"updated_at"`
	Total      int            `json:"total"`
	Counts     map[string]int `json:"counts"`   // 상태별. 모두 더하면 total 이다
	Verdicts   map[string]int `json:"verdicts"` // 판정별. 모두 더하면 total 이다
}

type Item struct {
	ID         string  `json:"id"`
	BatchID    string  `json:"batch_id"`
	Path       string  `json:"path"`
	Format     string  `json:"format"`
	Size       int64   `json:"size_bytes"`
	SHA256     string  `json:"-"`
	FileID     *string `json:"file_id"`
	Title      string  `json:"title"`
	Composer   string  `json:"composer"`
	Measures   int     `json:"measures"`
	Verdict    string  `json:"verdict"`
	Reason     string  `json:"reason"`
	MatchPiece *string `json:"match_piece_id"`
	MatchTitle *string `json:"match_title"`
	MatchScore *string `json:"match_score_id"`
	Link       bool    `json:"link"` // 켜면 새 곡이 아니라 match_piece 의 다른 판본으로 넣는다
	Selected   bool    `json:"selected"`
	State      string  `json:"state"`
	Error      string  `json:"error"`
	Attempt    int     `json:"attempt"`
	PieceID    *string `json:"piece_id"`
	ScoreID    *string `json:"score_id"`
	VersionID  *string `json:"version_id"`
	mtime      int64
	print      string
	origin     string
}

const batchSelect = `SELECT id, name, origin, folder, state, message, coalesce(nullif(instrument, ''), 'haegum'), created_at, updated_at FROM import_batches`

func scanBatch(r *sql.Rows) (*Batch, error) {
	b := &Batch{Counts: map[string]int{}, Verdicts: map[string]int{}}
	return b, r.Scan(&b.ID, &b.Name, &b.Origin, &b.Folder, &b.State, &b.Message, &b.Instrument, &b.CreatedAt, &b.UpdatedAt)
}

const itemSelect = `SELECT i.id, i.batch_id, i.path, i.format, i.size_bytes, i.sha256, i.file_id, i.title, i.composer, i.measures, i.verdict, i.reason, i.match_piece, p.title, i.match_score, i.link, i.selected, i.state, i.error, i.attempt, i.piece_id, i.score_id,
	(SELECT id FROM score_versions v WHERE v.score_id = i.score_id AND v.is_current = 1 AND v.owner_id = i.user_id), i.mtime_ms, i.print, (SELECT origin FROM import_batches b WHERE b.id = i.batch_id) FROM import_items i LEFT JOIN pieces p ON p.id = i.match_piece`

func scanItem(r *sql.Rows) (*Item, error) {
	i := &Item{}
	return i, r.Scan(&i.ID, &i.BatchID, &i.Path, &i.Format, &i.Size, &i.SHA256, &i.FileID, &i.Title, &i.Composer, &i.Measures, &i.Verdict, &i.Reason, &i.MatchPiece, &i.MatchTitle, &i.MatchScore, &i.Link, &i.Selected, &i.State, &i.Error, &i.Attempt, &i.PieceID, &i.ScoreID, &i.VersionID, &i.mtime, &i.print, &i.origin)
}

func (d *DB) fillBatch(ctx context.Context, b *Batch) error {
	type row struct {
		s, v string
		n    int
	}
	rows, err := queryAll(ctx, d, func(r *sql.Rows) (x row, err error) { return x, r.Scan(&x.s, &x.v, &x.n) }, `SELECT state, verdict, count(*) FROM import_items WHERE batch_id = ? GROUP BY state, verdict`, b.ID)
	for _, x := range rows {
		b.Counts[x.s] += x.n
		b.Verdicts[x.v] += x.n
		b.Total += x.n
	}
	return err
}

func (d *DB) CreateBatch(ctx context.Context, userID, name, origin, folder string) (*Batch, error) {
	if err := cleanText("묶음 이름", &name, true, 200); err != nil {
		return nil, err
	}
	id, now := newID(), d.now()
	state := "preview"
	if origin != "upload" {
		state = "scanning"
	}
	if _, err := d.ExecContext(ctx, `INSERT INTO import_batches (id, user_id, name, origin, folder, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, userID, name, origin, folder, state, now, now); err != nil {
		return nil, err
	}
	return d.Batch(ctx, userID, id)
}

func (d *DB) Batch(ctx context.Context, userID, id string) (*Batch, error) {
	b, err := queryOne(ctx, d, scanBatch, batchSelect+` WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return nil, err
	}
	return b, d.fillBatch(ctx, b)
}

func (d *DB) Batches(ctx context.Context, userID string) ([]*Batch, error) {
	list, err := queryAll(ctx, d, scanBatch, batchSelect+` WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`, userID)
	for _, b := range list {
		if err == nil {
			err = d.fillBatch(ctx, b)
		}
	}
	return list, err
}

func (d *DB) Items(ctx context.Context, userID, batchID string) ([]*Item, error) {
	return queryAll(ctx, d, scanItem, itemSelect+` WHERE i.batch_id = ? AND i.user_id = ? ORDER BY i.sort_order`, batchID, userID)
}

func (d *DB) SetBatch(ctx context.Context, id, state, message string) error {
	_, err := d.ExecContext(ctx, `UPDATE import_batches SET state = ?, message = ?, updated_at = ? WHERE id = ?`, state, message, d.now(), id)
	return err
}

func (d *DB) SetBatchInstrument(ctx context.Context, userID, id, instrument string) error {
	if instrument == "" || !validInstrument(instrument) {
		return badInput("악기를 확인해 주세요")
	}
	return mustChange(d.ExecContext(ctx, `UPDATE import_batches SET instrument = ?, updated_at = ? WHERE id = ? AND user_id = ? AND state IN ('preview', 'scanning')`, instrument, d.now(), id, userID))
}

func (d *DB) DeleteBatch(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `DELETE FROM import_batches WHERE id = ? AND user_id = ? AND state NOT IN ('running', 'scanning')`, id, userID))
}

// ScoreFormat 은 이름의 확장자로 형식을 고른다. 받지 않는 파일은 빈 문자열이다.
func ScoreFormat(name string) string {
	switch e := strings.ToLower(strings.TrimPrefix(path.Ext(name), ".")); e {
	case "mscz", "mscx", "mxl", "pdf", "png":
		return e
	case "musicxml", "xml":
		return "musicxml"
	case "jpg", "jpeg":
		return "jpg"
	case "mid", "midi":
		return "mid"
	}
	return ""
}

// Peeked 는 등록하기 전에 파일에서 읽은 것이다.
type Peeked struct {
	Title, Composer, Print string
	Measures               int
}

// Peek 은 악보를 끝까지 읽어 보고 제목과 선율 지문을 꺼낸다. 읽지 못하면 이유를 돌려준다.
func Peek(format string, b []byte) (p Peeked, err error) {
	var d *notation.Doc
	switch format {
	case "mscz", "mscx":
		var x []byte
		if x, err = notation.MSCX(b); err == nil {
			d, err = notation.ParseMSCX(x)
		}
	case "musicxml", "mxl":
		var x []byte
		if x, err = musicxml.Extract(b); err == nil {
			if x, err = musicxml.Normalize(x); err == nil {
				d, err = notation.ParseXML(x)
			}
		}
	case "pdf":
		if !strings.HasPrefix(string(b[:min(len(b), 5)]), "%PDF-") {
			err = notation.ErrFormat
		}
		return
	case "png":
		if !strings.HasPrefix(string(b[:min(len(b), 8)]), "\x89PNG\r\n\x1a\n") {
			err = notation.ErrFormat
		}
		return
	case "jpg":
		if !strings.HasPrefix(string(b[:min(len(b), 3)]), "\xff\xd8\xff") {
			err = notation.ErrFormat
		}
		return
	case "mid":
		if !strings.HasPrefix(string(b[:min(len(b), 4)]), "MThd") {
			err = notation.ErrFormat
		}
		return
	default:
		err = badInput("지원하지 않는 형식입니다")
	}
	if err != nil {
		return p, err
	}
	a := notation.Analyze(d)
	return Peeked{Title: d.Title, Composer: d.Composer, Print: a.Print, Measures: len(d.Measures)}, nil
}

type NewItem struct {
	Path   string
	Format string
	Size   int64
	Mtime  int64
	SHA256 string
	FileID *string
	Peek   Peeked
	Err    string
}

// AddItem 은 파일 하나를 묶음에 넣고 신규, 같은 파일, 판본 후보, 읽기 실패 가운데 무엇인지 판정한다.
func (d *DB) AddItem(ctx context.Context, userID, batchID string, in NewItem) (*Item, error) {
	in.Path = library.NFC(strings.ReplaceAll(in.Path, `\`, "/"))
	if len(in.Path) > 1000 {
		return nil, badInput("파일 경로가 너무 깁니다")
	}
	title, _ := scoreTitle(path.Base(in.Path))
	if t := strings.TrimSpace(in.Peek.Title); len([]rune(letters(t))) >= 2 && len(t) <= 200 {
		title = t
	}
	it := &Item{ID: newID(), Verdict: "new", State: "preview", Selected: true}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		var origin, state string
		err := tx.QueryRowContext(ctx, `SELECT origin, state FROM import_batches WHERE id = ? AND user_id = ?`, batchID, userID).Scan(&origin, &state)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if state != "preview" && state != "scanning" {
			return badInput("이미 시작한 묶음에는 파일을 더할 수 없습니다")
		}
		if origin == "watch" {
			origin = "nas"
		}
		type hit struct{ piece, score, title string }
		scanHit := func(r *sql.Rows) (h hit, err error) { return h, r.Scan(&h.piece, &h.score, &h.title) }
		use := func(h hit, verdict, reason string, link bool) {
			it.Verdict, it.Reason, it.MatchPiece, it.Link = verdict, reason, &h.piece, link
			if h.score != "" {
				it.MatchScore = &h.score
			}
		}
		if in.Err != "" {
			it.Verdict, it.Reason, it.Error, it.Selected = "error", in.Err, in.Err, false
		} else {
			// 바이트가 같은 파일: 이미 등록했거나 이 묶음에 먼저 들어왔다
			h, err := queryOne(ctx, tx, scanHit, `SELECT s.piece_id, s.id, p.title FROM files f JOIN score_files x ON x.file_id = f.id JOIN scores s ON s.id = x.score_id JOIN pieces p ON p.id = s.piece_id WHERE f.owner_id = ? AND f.sha256 = ? AND f.kind = 'score' AND s.trashed_at IS NULL AND p.trashed_at IS NULL LIMIT 1`, userID, in.SHA256)
			if err != nil && err != ErrNotFound {
				return err
			}
			var twin int
			if e := tx.QueryRowContext(ctx, `SELECT count(*) FROM import_items WHERE batch_id = ? AND sha256 = ? AND verdict <> 'error'`, batchID, in.SHA256).Scan(&twin); e != nil {
				return e
			}
			moved := ""
			tx.QueryRowContext(ctx, `SELECT path FROM score_sources WHERE user_id = ? AND origin = ? AND path = ? AND sha256 <> ? AND score_id IS NOT NULL`, userID, origin, in.Path, in.SHA256).Scan(&moved)
			switch {
			case err == nil:
				use(h, "same", "이미 등록한 파일과 내용이 같습니다", false)
				it.Selected = false
			case twin > 0:
				it.Verdict, it.Reason, it.Selected = "same", "이 묶음 안에 같은 파일이 있습니다", false
			case moved != "":
				h, err := queryOne(ctx, tx, scanHit, `SELECT s.piece_id, s.id, p.title FROM score_sources c JOIN scores s ON s.id = c.score_id JOIN pieces p ON p.id = s.piece_id WHERE c.user_id = ? AND c.origin = ? AND c.path = ? AND s.trashed_at IS NULL`, userID, origin, in.Path)
				if err == nil {
					use(h, "edition", "같은 자리의 원본이 바뀌었습니다", true)
				} else if err != ErrNotFound {
					return err
				}
			default:
				if in.Peek.Print != "" {
					h, err := queryOne(ctx, tx, scanHit, `SELECT s.piece_id, s.id, p.title FROM version_index i JOIN score_versions v ON v.id = i.version_id JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id
						WHERE v.owner_id = ? AND v.is_current = 1 AND s.trashed_at IS NULL AND p.trashed_at IS NULL AND json_extract(i.analysis_json, '$.print') = ? LIMIT 1`, userID, in.Peek.Print)
					if err == nil {
						use(h, "edition", "선율이 같은 곡이 있습니다", true)
						break
					} else if err != ErrNotFound {
						return err
					}
					// 같은 곡을 MSCZ 와 MusicXML 로 함께 넣는 일이 흔하다. 먼저 들어온 것을 곡으로 삼고 나머지는 그 곡의 판본으로 본다
					var first string
					if err := tx.QueryRowContext(ctx, `SELECT path FROM import_items WHERE batch_id = ? AND print = ? AND verdict <> 'error' ORDER BY sort_order LIMIT 1`, batchID, in.Peek.Print).Scan(&first); err == nil {
						it.Verdict, it.Reason, it.Link = "edition", "이 묶음의 "+path.Base(first)+" 파일과 선율이 같습니다", true
						break
					} else if err != sql.ErrNoRows {
						return err
					}
				}
				list, err := queryAll(ctx, tx, scanHit, `SELECT id, '', title FROM pieces WHERE (owner_id IS NULL OR owner_id = ?) AND trashed_at IS NULL`, userID)
				if err != nil {
					return err
				}
				for _, h := range list {
					if alike(title, h.title) == 3 { // 제목만 같으면 후보로 알리기만 하고 합치지 않는다
						use(h, "edition", "제목이 같은 곡이 있습니다. 다른 곡일 수 있어 따로 넣도록 해 두었습니다", false)
						break
					}
				}
			}
		}
		if it.Verdict == "same" || it.Verdict == "error" {
			it.State = map[string]string{"same": "skipped", "error": "failed"}[it.Verdict]
		}
		now := d.now()
		if _, err := tx.ExecContext(ctx, `INSERT INTO import_items (id, batch_id, user_id, path, format, size_bytes, mtime_ms, sha256, file_id, title, composer, measures, print, verdict, reason, match_piece, match_score, link, selected, state, error, sort_order, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT count(*) FROM import_items WHERE batch_id = ?2), ?)`,
			it.ID, batchID, userID, in.Path, in.Format, in.Size, in.Mtime, in.SHA256, in.FileID, title, in.Peek.Composer, in.Peek.Measures, in.Peek.Print, it.Verdict, it.Reason, it.MatchPiece, it.MatchScore, it.Link, it.Selected, it.State, it.Error, now); err != nil {
			return err
		}
		if it.Verdict == "same" && it.MatchScore != nil { // 같은 파일은 자리만 남긴다
			if err := d.saveSource(ctx, tx, userID, origin, in.Path, in.Size, in.Mtime, in.SHA256, *it.MatchScore); err != nil {
				return err
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE import_batches SET updated_at = ? WHERE id = ?`, now, batchID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return queryOne(ctx, d, scanItem, itemSelect+` WHERE i.id = ?`, it.ID)
}

func (d *DB) saveSource(ctx context.Context, q querier, userID, origin, p string, size, mtime int64, sum, scoreID string) error {
	_, err := q.ExecContext(ctx, `INSERT INTO score_sources VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'present', ?) ON CONFLICT (user_id, origin, path) DO UPDATE SET size_bytes = excluded.size_bytes, mtime_ms = excluded.mtime_ms, sha256 = excluded.sha256, score_id = excluded.score_id, state = 'present', seen_at = excluded.seen_at`,
		newID(), userID, origin, p, size, mtime, sum, scoreID, d.now())
	return err
}

type ItemPatch struct {
	IDs      []string `json:"ids"`
	Selected *bool    `json:"selected"`
	Title    *string  `json:"title"`
	Link     *bool    `json:"link"`
	PieceID  *string  `json:"piece_id"` // 직접 고른 곡의 판본으로
}

func (d *DB) PatchItems(ctx context.Context, userID, batchID string, in ItemPatch) error {
	if err := cleanText("곡 이름", in.Title, true, 200); err != nil {
		return err
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		if in.PieceID != nil {
			if err := visiblePiece(ctx, tx, userID, *in.PieceID); err != nil {
				return err
			}
		}
		for _, id := range in.IDs {
			if err := mustChange(tx.ExecContext(ctx, `UPDATE import_items SET selected = coalesce(?, selected), title = coalesce(?, title), match_piece = coalesce(?, match_piece), link = CASE WHEN ?3 IS NOT NULL THEN 1 ELSE coalesce(?, link) END, updated_at = ? WHERE id = ? AND batch_id = ? AND user_id = ? AND state = 'preview'`,
				in.Selected, in.Title, in.PieceID, in.Link, d.now(), id, batchID, userID)); err != nil {
				return err
			}
		}
		return nil
	})
}

// StartBatch 는 고른 파일만 줄을 세운다. 고르지 않은 파일은 건너뜀으로 끝난다.
func (d *DB) StartBatch(ctx context.Context, userID, id string) error {
	return d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		if err := mustChange(tx.ExecContext(ctx, `UPDATE import_batches SET state = 'running', message = '', updated_at = ? WHERE id = ? AND user_id = ? AND state IN ('preview', 'paused')`, now, id, userID)); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE import_items SET state = CASE WHEN selected = 1 THEN 'waiting' ELSE 'skipped' END, updated_at = ? WHERE batch_id = ? AND state = 'preview'`, now, id)
		return err
	})
}

func (d *DB) PauseBatch(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `UPDATE import_batches SET state = 'paused', updated_at = ? WHERE id = ? AND user_id = ? AND state = 'running'`, d.now(), id, userID))
}

// RetryBatch 는 실패한 파일만 다시 줄을 세운다. 읽지 못한 파일은 다시 올려야 하므로 그대로 둔다.
func (d *DB) RetryBatch(ctx context.Context, userID, id string) (n int64, err error) {
	return n, d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		if err := mustChange(tx.ExecContext(ctx, `UPDATE import_batches SET state = 'running', message = '', updated_at = ? WHERE id = ? AND user_id = ? AND state IN ('running', 'paused', 'done')`, now, id, userID)); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `UPDATE import_items SET state = 'waiting', error = '', updated_at = ? WHERE batch_id = ? AND state = 'failed' AND verdict <> 'error'`, now, id)
		if err == nil {
			n, err = res.RowsAffected()
		}
		return err
	})
}

// NextItem 은 진행 중인 묶음에서 다음에 등록할 파일이다.
func (d *DB) NextItem(ctx context.Context) (userID string, it *Item, err error) {
	it, err = queryOne(ctx, d, scanItem, itemSelect+` JOIN import_batches b ON b.id = i.batch_id WHERE i.state = 'waiting' AND b.state = 'running' ORDER BY b.created_at, i.sort_order LIMIT 1`)
	if err != nil {
		return "", nil, err
	}
	return userID, it, d.QueryRowContext(ctx, `SELECT user_id FROM import_items WHERE id = ?`, it.ID).Scan(&userID)
}

// SettleBatches 는 남은 파일이 없는 묶음을 끝낸다.
func (d *DB) SettleBatches(ctx context.Context) error {
	_, err := d.ExecContext(ctx, `UPDATE import_batches SET state = 'done', updated_at = ? WHERE state = 'running' AND NOT EXISTS (SELECT 1 FROM import_items i WHERE i.batch_id = import_batches.id AND i.state IN ('waiting', 'converting', 'preview'))`, d.now())
	return err
}

func (d *DB) FailItem(ctx context.Context, id, msg string) error {
	_, err := d.ExecContext(ctx, `UPDATE import_items SET state = 'failed', error = ?, attempt = attempt + 1, updated_at = ? WHERE id = ?`, msg, d.now(), id)
	return err
}

// Register 는 파일 하나를 곡으로 등록한다. MusicXML 은 바로 판본까지, 변환이 필요한 원본은 변환기 줄에 세운다.
// 곡, 악보, 출처, 상태를 한 번에 저장하므로 도중에 꺼져도 반쯤 등록된 곡이 남지 않는다.
func (d *DB) Register(ctx context.Context, userID string, it *Item, body []byte) error {
	var xml []byte
	if it.Format == "musicxml" || it.Format == "mxl" {
		x, err := musicxml.Extract(body)
		if err == nil {
			x, err = musicxml.Normalize(x)
		}
		if err != nil {
			return badInput("%s", err.Error())
		}
		xml = x
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		if it.ScoreID != nil { // 변환만 실패한 파일을 다시 하는 경우
			var n int
			if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM scores WHERE id = ? AND trashed_at IS NULL`, *it.ScoreID).Scan(&n); err != nil {
				return err
			}
			if n == 0 {
				it.ScoreID, it.PieceID = nil, nil
			}
		}
		if it.ScoreID == nil {
			piece := ""
			if it.Link && it.MatchPiece != nil {
				if err := visiblePiece(ctx, tx, userID, *it.MatchPiece); err == nil {
					piece = *it.MatchPiece
				}
			} else if it.Link && it.Verdict == "edition" { // 같은 묶음에서 먼저 등록한 곡
				err := tx.QueryRowContext(ctx, `SELECT i.piece_id FROM import_items i JOIN pieces p ON p.id = i.piece_id WHERE i.batch_id = ?1 AND i.id <> ?2 AND i.piece_id IS NOT NULL AND p.trashed_at IS NULL
					AND i.print <> '' AND i.print = (SELECT print FROM import_items WHERE id = ?2) ORDER BY i.sort_order LIMIT 1`, it.BatchID, it.ID).Scan(&piece)
				if err != nil && err != sql.ErrNoRows {
					return err
				}
			}
			title := it.Title
			if piece == "" {
				piece = newID()
				if _, err := tx.ExecContext(ctx, `INSERT INTO pieces (id, owner_id, title, composer, edited, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`, piece, userID, title, it.Composer, now, now); err != nil {
					return err
				}
			} else {
				title = strings.TrimSuffix(path.Base(it.Path), path.Ext(it.Path))
			}
			score := newID()
			format, src := map[string]string{"pdf": "pdf", "png": "image", "jpg": "image"}[it.Format], ""
			if format == "" {
				format = "musicxml"
				if xml == nil {
					src = it.Format
				}
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO scores (id, piece_id, owner_id, title, edition, format, notation, edited, sort_order, src_format, instrument, created_at, updated_at) VALUES (?, ?, ?, ?, 'original', ?, 'staff', 1, 500, ?, coalesce((SELECT instrument FROM import_batches WHERE id = ?), ''), ?, ?)`, score, piece, userID, title, format, src, it.BatchID, now, now); err != nil {
				return err
			}
			if it.FileID == nil {
				return badInput("원본 파일이 없습니다")
			}
			if err := setScoreFiles(ctx, tx, userID, score, []ScoreFileInput{{FileID: *it.FileID, View: json.RawMessage("{}")}}); err != nil {
				return err
			}
			origin := it.origin
			if origin == "watch" {
				origin = "nas"
			}
			if err := d.saveSource(ctx, tx, userID, origin, it.Path, it.Size, it.mtime, it.SHA256, score); err != nil {
				return err
			}
			// 이 묶음에 같은 파일이 더 있었다면 그 자리도 남긴다
			twins, err := queryAll(ctx, tx, scanItem, itemSelect+` WHERE i.batch_id = ? AND i.sha256 = ? AND i.id <> ?`, it.BatchID, it.SHA256, it.ID)
			if err != nil {
				return err
			}
			for _, t := range twins {
				if err := d.saveSource(ctx, tx, userID, origin, t.Path, t.Size, t.mtime, t.SHA256, score); err != nil {
					return err
				}
			}
			it.PieceID, it.ScoreID = &piece, &score
		}
		state := "review"
		switch {
		case xml != nil:
			v, _, err := d.addVersion(ctx, tx, userID, *it.ScoreID, VersionInput{XML: xml, Origin: "import", Label: "가져온 원본", Reviewed: true, Current: true})
			if err != nil {
				return err
			}
			if state, err = itemState(ctx, tx, v.ID, true); err != nil {
				return err
			}
		case it.Format == "mscz" || it.Format == "mscx" || it.Format == "mid":
			state = "converting"
			if _, err := tx.ExecContext(ctx, `UPDATE engine_jobs SET state = 'cancelled' WHERE item_id = ? AND state = 'queued'`, it.ID); err != nil {
				return err
			}
			if _, err := d.addEngine(ctx, tx, userID, engineInput{Kind: "import", Ext: it.Format, Format: "musicxml", Name: path.Base(it.Path), Key: keyOf("import", it.SHA256), Score: it.ScoreID, Item: &it.ID, File: it.FileID}); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `UPDATE import_items SET state = ?, error = ?, piece_id = ?, score_id = ?, attempt = attempt + 1, updated_at = ? WHERE id = ?`, state, "", it.PieceID, it.ScoreID, now, it.ID)
		return err
	})
}

// ---- NAS 폴더 ----

type Watch struct {
	ID        string `json:"id"`
	Folder    string `json:"folder"`
	Enabled   bool   `json:"enabled"`
	Message   string `json:"message"`
	ScannedAt *int64 `json:"scanned_at"`
	UserID    string `json:"-"`
}

func scanWatch(r *sql.Rows) (*Watch, error) {
	w := &Watch{}
	return w, r.Scan(&w.ID, &w.Folder, &w.Enabled, &w.Message, &w.ScannedAt, &w.UserID)
}

const watchSelect = `SELECT id, folder, enabled, message, scanned_at, user_id FROM watch_folders`

func (d *DB) Watches(ctx context.Context, userID string) ([]*Watch, error) {
	return queryAll(ctx, d, scanWatch, watchSelect+` WHERE (?1 = '' OR user_id = ?1) ORDER BY folder`, userID)
}
func (d *DB) SaveWatch(ctx context.Context, userID, folder string, enabled bool) (*Watch, error) {
	if _, err := d.ExecContext(ctx, `INSERT INTO watch_folders (id, user_id, folder, enabled, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, folder) DO UPDATE SET enabled = excluded.enabled`, newID(), userID, folder, enabled, d.now()); err != nil {
		return nil, err
	}
	return queryOne(ctx, d, scanWatch, watchSelect+` WHERE user_id = ? AND folder = ?`, userID, folder)
}
func (d *DB) DeleteWatch(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `DELETE FROM watch_folders WHERE id = ? AND user_id = ?`, id, userID))
}
func (d *DB) WatchScanned(ctx context.Context, id, msg string) error {
	_, err := d.ExecContext(ctx, `UPDATE watch_folders SET scanned_at = ?, message = ? WHERE id = ?`, d.now(), msg, id)
	return err
}

type Source struct {
	ID      string  `json:"id"`
	Origin  string  `json:"origin"`
	Path    string  `json:"path"`
	Size    int64   `json:"size_bytes"`
	Mtime   int64   `json:"mtime_ms"`
	SHA256  string  `json:"-"`
	ScoreID *string `json:"score_id"`
	Title   *string `json:"title"`
	State   string  `json:"state"`
}

func scanSource(r *sql.Rows) (*Source, error) {
	s := &Source{}
	return s, r.Scan(&s.ID, &s.Origin, &s.Path, &s.Size, &s.Mtime, &s.SHA256, &s.ScoreID, &s.Title, &s.State)
}

const sourceSelect = `SELECT c.id, c.origin, c.path, c.size_bytes, c.mtime_ms, c.sha256, c.score_id, p.title, c.state FROM score_sources c LEFT JOIN scores s ON s.id = c.score_id LEFT JOIN pieces p ON p.id = s.piece_id`

func (d *DB) Sources(ctx context.Context, userID, scoreID string) ([]*Source, error) {
	return queryAll(ctx, d, scanSource, sourceSelect+` WHERE c.user_id = ?1 AND (?2 = '' OR c.score_id = ?2) ORDER BY c.state, c.path LIMIT 2000`, userID, scoreID)
}

// NASSources 는 폴더 아래에서 전에 본 파일이다.
func (d *DB) NASSources(ctx context.Context, userID, folder string) (map[string]*Source, error) {
	like := likeEscape(folder) + "/%"
	if folder == "." || folder == "" {
		like = "%"
	}
	list, err := queryAll(ctx, d, scanSource, sourceSelect+` WHERE c.user_id = ? AND c.origin = 'nas' AND c.path LIKE ? ESCAPE '\'`, userID, like)
	out := map[string]*Source{}
	for _, s := range list {
		out[s.Path] = s
	}
	return out, err
}

// SettleSources 는 끝까지 훑은 폴더에서 보이지 않는 원본을 사라짐으로 적는다. 곡은 지우지 않는다.
// 같은 내용이 새 자리에 있으면 이름을 바꾼 것으로 본다.
func (d *DB) SettleSources(ctx context.Context, userID, folder string, seen map[string]bool) (missing, moved int, err error) {
	old, err := d.NASSources(ctx, userID, folder)
	if err != nil {
		return 0, 0, err
	}
	for p, s := range old {
		if seen[p] {
			if s.State == "missing" {
				_, err = d.ExecContext(ctx, `UPDATE score_sources SET state = 'present', seen_at = ? WHERE id = ?`, d.now(), s.ID)
			}
		} else {
			var twin int
			if err := d.QueryRowContext(ctx, `SELECT count(*) FROM score_sources WHERE user_id = ? AND origin = 'nas' AND sha256 = ? AND state = 'present' AND id <> ?`, userID, s.SHA256, s.ID).Scan(&twin); err != nil {
				return missing, moved, err
			}
			if twin > 0 { // 같은 내용이 다른 자리에 있다: 이름이 바뀌었다
				moved++
				_, err = d.ExecContext(ctx, `DELETE FROM score_sources WHERE id = ?`, s.ID)
			} else {
				missing++
				_, err = d.ExecContext(ctx, `UPDATE score_sources SET state = 'missing' WHERE id = ?`, s.ID)
			}
		}
		if err != nil {
			return missing, moved, err
		}
	}
	return missing, moved, nil
}

// RecoverImports 는 서버가 다시 켜졌을 때 훑다 만 묶음을 정리한다. 등록 중이던 묶음은 남은 파일부터 이어진다.
func (d *DB) RecoverImports(ctx context.Context) error {
	_, err := d.ExecContext(ctx, `UPDATE import_batches SET state = 'failed', message = '서버가 다시 시작되어 검색을 멈췄습니다. 다시 검색해 주세요', updated_at = ? WHERE state = 'scanning'`, d.now())
	return err
}

func (d *DB) SetItemFile(ctx context.Context, id, fileID string) error {
	return mustChange(d.ExecContext(ctx, `UPDATE import_items SET file_id = ? WHERE id = ?`, fileID, id))
}
func (d *DB) DropItem(ctx context.Context, id string) error {
	_, err := d.ExecContext(ctx, `DELETE FROM import_items WHERE id = ?`, id)
	return err
}

// SafeCell 은 표 계산 프로그램이 수식으로 읽지 않게 한다.
func SafeCell(s string) string { return safeCell(s) }
