package store

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/knhanul/haegum/internal/library"
)

type MediaRef struct {
	ID      string
	Path    string
	Kind    string
	Size    int64
	MtimeMS int64
	Status  string
}

func scanRef(r *sql.Rows) (*MediaRef, error) {
	m := &MediaRef{}
	return m, r.Scan(&m.ID, &m.Path, &m.Kind, &m.Size, &m.MtimeMS, &m.Status)
}

const refCols = `SELECT id, relative_path, kind, size_bytes, mtime_ms, status FROM media_files`

// PlayableVideo 는 켜져 있는 강의에 연결된 영상만 찾는다.
func (d *DB) PlayableVideo(ctx context.Context, id string) (*MediaRef, error) {
	return queryOne(ctx, d, scanRef, refCols+` m WHERE id = ? AND kind = 'video' AND EXISTS (
		SELECT 1 FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.video_id = m.id AND l.enabled = 1 AND c.enabled = 1)`, id)
}

type MobileSource struct {
	MediaRef
	DurationMS int64
}

// MobileSources 는 스마트폰용으로 변환할 영상을 과정과 강의 차례대로 돌려준다.
func (d *DB) MobileSources(ctx context.Context) ([]MobileSource, error) {
	return queryAll(ctx, d, func(r *sql.Rows) (MobileSource, error) {
		var m MobileSource
		return m, r.Scan(&m.ID, &m.Path, &m.Size, &m.MtimeMS, &m.DurationMS)
	}, `SELECT m.id, m.relative_path, m.size_bytes, m.mtime_ms, m.duration_ms FROM media_files m
		JOIN lessons l ON l.video_id = m.id JOIN courses c ON c.id = l.course_id
		WHERE m.kind = 'video' AND m.status = 'ok' AND m.duration_ms > 0 AND l.enabled = 1 AND c.enabled = 1
		GROUP BY m.id ORDER BY min(c.sort_order), min(c.title), min(l.lesson_type = 'performance'), min(l.sort_order), min(l.lesson_no), m.relative_path`)
}

func (d *DB) DocumentRef(ctx context.Context, id string) (*MediaRef, error) {
	return queryOne(ctx, d, scanRef, refCols+` WHERE id = ? AND kind = 'document'`, id)
}

// NextPending 은 분석할 영상 하나를 돌려준다. 없으면 nil.
func (d *DB) NextPending(ctx context.Context) (*MediaRef, error) {
	m, err := queryOne(ctx, d, scanRef, refCols+` WHERE status = 'pending' AND kind = 'video' ORDER BY scanned_at, relative_path LIMIT 1`)
	if err == ErrNotFound {
		return nil, nil
	}
	return m, err
}

type ProbeResult struct {
	Status, Note           string
	DurationMS             int64
	VideoCodec, AudioCodec string
	Width, Height          int
	FPS                    float64
	Bitrate                int64
}

// SaveProbe 는 분석하는 동안 파일이 바뀌지 않았을 때만 저장한다.
func (d *DB) SaveProbe(ctx context.Context, m *MediaRef, p ProbeResult) error {
	_, err := d.ExecContext(ctx, `UPDATE media_files SET status = ?, status_note = ?, duration_ms = nullif(?, 0), video_codec = nullif(?, ''), audio_codec = nullif(?, ''),
		width = nullif(?, 0), height = nullif(?, 0), fps = nullif(?, 0.0), bitrate = nullif(?, 0)
		WHERE id = ? AND status = 'pending' AND size_bytes = ? AND mtime_ms = ?`,
		p.Status, p.Note, p.DurationMS, p.VideoCodec, p.AudioCodec, p.Width, p.Height, p.FPS, p.Bitrate, m.ID, m.Size, m.MtimeMS)
	return err
}

// SetPageCount 는 PDF 를 연 화면이 알려 준 쪽수를 처음 한 번만 기록한다.
func (d *DB) SetPageCount(ctx context.Context, id string, n int) error {
	if n < 1 || n > 10_000 {
		return badInput("쪽수가 올바르지 않습니다")
	}
	_, err := d.ExecContext(ctx, `UPDATE media_files SET page_count = ? WHERE id = ? AND kind = 'document' AND page_count IS NULL`, n, id)
	return err
}

// AdminFile 에는 원본 경로를 넣지 않는다.
type AdminFile struct {
	ID         string   `json:"id"`
	Kind       string   `json:"kind"`
	Name       string   `json:"name"`
	SizeBytes  int64    `json:"size_bytes"`
	Status     string   `json:"status"`
	Note       string   `json:"note"`
	DurationMS *int64   `json:"duration_ms"`
	VideoCodec *string  `json:"video_codec"`
	AudioCodec *string  `json:"audio_codec"`
	Width      *int     `json:"width"`
	Height     *int     `json:"height"`
	FPS        *float64 `json:"fps"`
	Bitrate    *int64   `json:"bitrate"`
	PageCount  *int     `json:"page_count"`
	Lessons    int      `json:"lesson_count"`
	ScannedAt  int64    `json:"scanned_at"`
}

func (d *DB) AdminFiles(ctx context.Context, kind string) ([]*AdminFile, error) {
	return queryAll(ctx, d, func(r *sql.Rows) (*AdminFile, error) {
		f := &AdminFile{}
		return f, r.Scan(&f.ID, &f.Kind, &f.Name, &f.SizeBytes, &f.Status, &f.Note, &f.DurationMS, &f.VideoCodec, &f.AudioCodec, &f.Width, &f.Height, &f.FPS, &f.Bitrate, &f.PageCount, &f.Lessons, &f.ScannedAt)
	}, `SELECT id, kind, display_name, size_bytes, status, status_note, duration_ms, video_codec, audio_codec, width, height, fps, bitrate, page_count,
		CASE kind WHEN 'video' THEN (SELECT count(*) FROM lessons l WHERE l.video_id = m.id) ELSE (SELECT count(*) FROM lesson_documents x WHERE x.document_id = m.id) END, scanned_at
		FROM media_files m WHERE ?1 = '' OR kind = ?1 ORDER BY kind DESC, display_name`, kind)
}

func (d *DB) MediaStatusCounts(ctx context.Context) (map[string]int, error) {
	out := map[string]int{}
	type kv struct {
		k string
		n int
	}
	list, err := queryAll(ctx, d, func(r *sql.Rows) (v kv, err error) { return v, r.Scan(&v.k, &v.n) }, `SELECT status, count(*) FROM media_files GROUP BY status`)
	for _, v := range list {
		out[v.k] = v.n
	}
	return out, err
}

// ---- 스캔 ----

type ScanRun struct {
	ID         string         `json:"id"`
	State      string         `json:"state"`
	StartedAt  int64          `json:"started_at"`
	FinishedAt *int64         `json:"finished_at"`
	Counts     library.Counts `json:"counts"`
	Error      string         `json:"error"`
	Items      []library.Item `json:"-"`
}

func (d *DB) StartScan(ctx context.Context) (string, error) {
	id := newID()
	err := d.tx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM scan_runs WHERE state = 'running'`).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return ErrConflict
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO scan_runs (id, state, started_at) VALUES (?, 'running', ?)`, id, d.now())
		return err
	})
	return id, err
}

func (d *DB) FailScan(ctx context.Context, id, safeError string) error {
	_, err := d.ExecContext(ctx, `UPDATE scan_runs SET state = 'failed', finished_at = ?, safe_error = ? WHERE id = ? AND state = 'running'`, d.now(), safeError, id)
	return err
}

// FinishScan 은 찾은 파일을 DB 와 비교해 미리보기를 저장한다. 아직 아무것도 반영하지 않는다.
func (d *DB) FinishScan(ctx context.Context, id string, found []library.File) error {
	return d.tx(ctx, func(tx *sql.Tx) error {
		items, counts, err := compareFiles(ctx, tx, found)
		if err != nil {
			return err
		}
		preview, err := json.Marshal(items)
		if err != nil {
			return err
		}
		cj, _ := json.Marshal(counts)
		if _, err := tx.ExecContext(ctx, `UPDATE scan_runs SET state = 'superseded', preview_json = NULL WHERE state = 'ready'`); err != nil {
			return err
		}
		return mustChange(tx.ExecContext(ctx, `UPDATE scan_runs SET state = 'ready', finished_at = ?, counts_json = ?, preview_json = ? WHERE id = ? AND state = 'running'`,
			d.now(), string(cj), string(preview), id))
	})
}

// CompareFiles 는 찾은 파일을 DB 와 비교만 한다. 스캔 기록을 남기지 않는다.
func (d *DB) CompareFiles(ctx context.Context, found []library.File) ([]library.Item, library.Counts, error) {
	return compareFiles(ctx, d, found)
}

func compareFiles(ctx context.Context, q querier, found []library.File) ([]library.Item, library.Counts, error) {
	known, err := queryAll(ctx, q, func(r *sql.Rows) (k library.Known, err error) {
		return k, r.Scan(&k.ID, &k.Path, &k.Kind, &k.Size, &k.MtimeMS, &k.Missing, &k.Lesson)
	}, `SELECT id, relative_path, kind, size_bytes, mtime_ms, status = 'missing',
		coalesce((SELECT c.title || ' › ' || l.title FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.video_id = m.id LIMIT 1), '') FROM media_files m`)
	if err != nil {
		return nil, library.Counts{}, err
	}
	items, counts := library.Diff(found, known)
	return items, counts, nil
}

const scanCols = `SELECT id, state, started_at, finished_at, counts_json, coalesce(preview_json, '[]'), safe_error FROM scan_runs`

func scanScan(r *sql.Rows) (*ScanRun, error) {
	s := &ScanRun{}
	var counts, preview string
	if err := r.Scan(&s.ID, &s.State, &s.StartedAt, &s.FinishedAt, &counts, &preview, &s.Error); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(counts), &s.Counts); err != nil {
		return nil, err
	}
	return s, json.Unmarshal([]byte(preview), &s.Items)
}

func (d *DB) Scan(ctx context.Context, id string) (*ScanRun, error) {
	return queryOne(ctx, d, scanScan, scanCols+` WHERE id = ?`, id)
}

// LatestScans 는 최근 시도와 최근 성공을 따로 돌려준다. 없으면 nil.
func (d *DB) LatestScans(ctx context.Context) (attempt, success *ScanRun, err error) {
	attempt, err = queryOne(ctx, d, scanScan, scanCols+` ORDER BY started_at DESC LIMIT 1`)
	if err == ErrNotFound {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	success, err = queryOne(ctx, d, scanScan, scanCols+` WHERE state IN ('ready', 'applied', 'superseded') ORDER BY started_at DESC LIMIT 1`)
	if err == ErrNotFound {
		err = nil
	}
	return attempt, success, err
}

// Decision 은 미리보기 한 줄에 대한 사용자의 선택이다. 보내지 않은 줄은 default_action 을 따른다.
type Decision struct {
	ItemID     string              `json:"item_id"`
	Action     string              `json:"action"` // add, update, missing, relink, skip
	MediaID    string              `json:"media_id"`
	Suggestion *library.Suggestion `json:"suggestion"`
}

type ApplyResult struct {
	Added    int `json:"added"`
	Updated  int `json:"updated"`
	Relinked int `json:"relinked"`
	Missing  int `json:"missing"`
	Skipped  int `json:"skipped"`
}

// ApplyScan 은 미리보기를 한 트랜잭션으로 반영한다. 강의·진도·메모는 지우지 않는다.
func (d *DB) ApplyScan(ctx context.Context, id string, decisions []Decision) (res ApplyResult, err error) {
	chosen := map[string]Decision{}
	for _, dec := range decisions {
		chosen[dec.ItemID] = dec
	}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		run, err := queryOne(ctx, tx, scanScan, scanCols+` WHERE id = ?`, id)
		if err != nil {
			return err
		}
		if run.State != "ready" {
			return ErrConflict
		}
		now := d.now()
		seen := map[string]bool{}
		relinked := map[string]bool{}
		for _, it := range run.Items {
			seen[it.ID] = true
			if dec := chosen[it.ID]; dec.Action == "relink" {
				if relinked[dec.MediaID] {
					return badInput("한 자료를 두 파일에 연결할 수 없습니다: %s", it.Name)
				}
				relinked[dec.MediaID] = true
			}
		}
		for itemID := range chosen {
			if !seen[itemID] {
				return badInput("미리보기에 없는 항목입니다")
			}
		}
		for _, it := range run.Items {
			dec, ok := chosen[it.ID]
			action := it.Default
			if ok && dec.Action != "" {
				action = dec.Action
			}
			f := it.File
			switch {
			case action == "skip":
				res.Skipped++
			case action == "missing" && it.Change == library.Missing:
				if relinked[it.MediaID] {
					continue // 이 자료는 새 위치에 다시 연결된다
				}
				if err := mustChange(tx.ExecContext(ctx, `UPDATE media_files SET status = 'missing', status_note = '최근 스캔에서 찾지 못함', scanned_at = ? WHERE id = ?`, now, it.MediaID)); err != nil {
					return err
				}
				res.Missing++
			case action == "update" && (it.Change == library.Changed || it.Change == library.Returned):
				if err := setFile(ctx, tx, it.MediaID, f, now); err != nil {
					return err
				}
				res.Updated++
			case action == "relink" && it.Change == library.New:
				if err := relinkable(it, dec.MediaID); err != nil {
					return err
				}
				if err := setFile(ctx, tx, dec.MediaID, f, now); err != nil {
					return err
				}
				res.Relinked++
			case action == "add" && it.Change == library.New:
				if err := d.addMedia(ctx, tx, it, dec.Suggestion, now); err != nil {
					return err
				}
				res.Added++
			default:
				return badInput("이 항목에 쓸 수 없는 처리입니다: %s", it.Name)
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE scan_runs SET state = 'applied', preview_json = NULL WHERE id = ?`, id)
		return err
	})
	if err != nil {
		res = ApplyResult{}
	}
	return res, err
}

func relinkable(it library.Item, mediaID string) error {
	for _, c := range it.Relink {
		if c.MediaID == mediaID {
			return nil
		}
	}
	return badInput("다시 연결할 자료를 후보에서 골라 주세요: %s", it.Name)
}

// setFile 은 같은 ID 에 새 파일 정보를 넣고 다시 분석하게 한다. 이전 길이는 새 분석이 끝날 때까지 남겨 둔다.
func setFile(ctx context.Context, tx *sql.Tx, id string, f library.File, now int64) error {
	return mustChange(tx.ExecContext(ctx, `UPDATE media_files SET relative_path = ?, display_name = ?, size_bytes = ?, mtime_ms = ?, page_count = NULL,
		status = CASE kind WHEN 'video' THEN 'pending' ELSE 'ok' END, status_note = '', scanned_at = ? WHERE id = ? AND kind = ?`,
		f.Path, library.Stem(f.Path), f.Size, f.MtimeMS, now, id, f.Kind))
}

func (d *DB) addMedia(ctx context.Context, tx *sql.Tx, it library.Item, override *library.Suggestion, now int64) error {
	f, id := it.File, newID()
	status := "ok"
	if f.Kind == "video" {
		status = "pending"
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO media_files (id, relative_path, kind, display_name, size_bytes, mtime_ms, status, scanned_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		id, f.Path, f.Kind, library.Stem(f.Path), f.Size, f.MtimeMS, status, now); err != nil {
		return err
	}
	if f.Kind != "video" {
		return nil
	}
	s := *it.Suggestion
	if override != nil {
		s = *override
	}
	if err := cleanText("과정 이름", &s.CourseTitle, true, 100); err != nil {
		return err
	}
	in := LessonInput{Title: &s.Title, SongTitle: &s.SongTitle, Type: &s.Type, LessonNo: s.LessonNo, PartNo: s.PartNo, WeekNo: s.WeekNo}
	if err := in.check(); err != nil {
		return err
	}
	courseID, err := d.ensureCourse(ctx, tx, s.CourseTitle)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO lessons (id, course_id, video_id, lesson_no, part_no, week_no, title, song_title, lesson_type, sort_order, sort_key, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, newID(), courseID, id, zeroNil(s.LessonNo), zeroNil(s.PartNo), zeroNil(s.WeekNo), s.Title, s.SongTitle, s.Type,
		library.SortOrder(zeroNil(s.LessonNo), zeroNil(s.PartNo)), library.NaturalKey(s.Title), now, now)
	return err
}

func zeroNil(n *int) *int {
	if n != nil && *n == 0 {
		return nil
	}
	return n
}
