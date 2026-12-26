package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"
	"sort"
	"strings"

	"github.com/google/uuid"
)

const (
	autoCompletePercent = 95
	// 이어진 재생을 5초마다 나눠 보낼 때 생기는 반올림 틈만 메운다
	rangeGapMS    = 250
	maxPositionMS = 24 * 3600_000
)

type Range [2]int64

type ProgressInput struct {
	RequestID   string   `json:"request_id"`
	BaseVersion int64    `json:"base_version"`
	PositionMS  *int64   `json:"position_ms"`
	Watched     []Range  `json:"watched"`
	PracticeMS  int64    `json:"practice_ms"` // 이번에 더할 실제 재생 시간
	Rate        *float64 `json:"playback_rate"`
	Complete    *bool    `json:"complete"`
	Favorite    *bool    `json:"favorite"`
}

func (in *ProgressInput) check() error {
	if _, err := uuid.Parse(in.RequestID); err != nil {
		return badInput("request_id 는 UUID 여야 합니다")
	}
	if in.PositionMS != nil && (*in.PositionMS < 0 || *in.PositionMS > maxPositionMS) {
		return badInput("위치가 올바르지 않습니다")
	}
	if in.Rate != nil && (math.IsNaN(*in.Rate) || *in.Rate < 0.5 || *in.Rate > 2) {
		return badInput("속도는 0.5~2.0 입니다")
	}
	if in.PracticeMS < 0 || in.PracticeMS > maxPositionMS {
		return badInput("재생 시간이 올바르지 않습니다")
	}
	if len(in.Watched) > 1000 {
		return badInput("시청 구간이 너무 많습니다")
	}
	for _, r := range in.Watched {
		if r[0] < 0 || r[1] <= r[0] || r[1] > maxPositionMS {
			return badInput("시청 구간이 올바르지 않습니다")
		}
	}
	return nil
}

// MergeRanges 는 겹치거나 맞닿은 구간을 합치고 영상 길이 안으로 자른다. duration 이 0 이면 자르지 않는다.
func MergeRanges(list []Range, duration int64) (out []Range, total int64) {
	list = append([]Range(nil), list...)
	sort.Slice(list, func(i, j int) bool { return list[i][0] < list[j][0] })
	for _, r := range list {
		if duration > 0 {
			r[1] = min(r[1], duration)
		}
		if r[1] <= r[0] {
			continue
		}
		if n := len(out); n > 0 && r[0] <= out[n-1][1]+rangeGapMS {
			out[n-1][1] = max(out[n-1][1], r[1])
			continue
		}
		out = append(out, r)
	}
	for _, r := range out {
		total += r[1] - r[0]
	}
	return out, total
}

// ProgressOf 는 저장된 학습 상태다. 아직 없으면 기본값(version 0).
func (d *DB) ProgressOf(ctx context.Context, userID, lessonID string) (*Progress, error) {
	l, err := d.Lesson(ctx, userID, lessonID)
	if err != nil {
		return nil, err
	}
	return &l.Progress, nil
}

// SaveProgress 는 저장 뒤의 상태를 돌려준다. ErrConflict 면 저장하지 않은 것이고, 호출한 쪽이 최신 상태를 다시 읽는다.
func (d *DB) SaveProgress(ctx context.Context, userID, lessonID string, in ProgressInput) (*Progress, error) {
	if err := in.check(); err != nil {
		return nil, err
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		var seen int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM progress_requests WHERE request_id = ?`, in.RequestID).Scan(&seen); err != nil {
			return err
		}
		if seen > 0 {
			return nil // 이미 저장한 요청이 다시 온 것
		}
		var duration sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT m.duration_ms FROM lessons l LEFT JOIN media_files m ON m.id = l.video_id WHERE l.id = ?`, lessonID).Scan(&duration)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		now := d.now()
		if _, err := tx.ExecContext(ctx, `INSERT INTO progress (id, user_id, lesson_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`, newID(), userID, lessonID, now); err != nil {
			return err
		}
		var (
			id, mode         string
			version, watched int64
		)
		if err := tx.QueryRowContext(ctx, `SELECT id, version, completion_mode, watched_ms FROM progress WHERE user_id = ? AND lesson_id = ?`, userID, lessonID).
			Scan(&id, &version, &mode, &watched); err != nil {
			return err
		}
		if version != in.BaseVersion {
			return ErrConflict
		}
		if len(in.Watched) > 0 {
			old, err := queryAll(ctx, tx, func(r *sql.Rows) (v Range, err error) { return v, r.Scan(&v[0], &v[1]) }, `SELECT start_ms, end_ms FROM watched_ranges WHERE progress_id = ?`, id)
			if err != nil {
				return err
			}
			var merged []Range
			merged, watched = MergeRanges(append(old, in.Watched...), duration.Int64)
			if _, err := tx.ExecContext(ctx, `DELETE FROM watched_ranges WHERE progress_id = ?`, id); err != nil {
				return err
			}
			for _, r := range merged {
				if _, err := tx.ExecContext(ctx, `INSERT INTO watched_ranges VALUES (?, ?, ?)`, id, r[0], r[1]); err != nil {
					return err
				}
			}
		}
		switch {
		case in.Complete != nil && *in.Complete:
			mode = "manual"
		case in.Complete != nil:
			mode = "dismissed"
		case mode == "none" && duration.Int64 > 0 && watched*100 >= duration.Int64*autoCompletePercent:
			mode = "auto"
		}
		if in.PositionMS != nil && duration.Int64 > 0 {
			*in.PositionMS = min(*in.PositionMS, duration.Int64)
		}
		var studied *int64 // 즐겨찾기나 완료 표시만 바꾼 것은 최근 학습으로 치지 않는다
		if in.PositionMS != nil || len(in.Watched) > 0 {
			studied = &now
		}
		if _, err := tx.ExecContext(ctx, `UPDATE progress SET position_ms = coalesce(?, position_ms), watched_ms = ?, practice_ms = practice_ms + ?, playback_rate = coalesce(?, playback_rate),
			completion_mode = ?, favorite = coalesce(?, favorite), version = version + 1, studied_at = coalesce(?, studied_at), updated_at = ? WHERE id = ?`,
			in.PositionMS, watched, in.PracticeMS, in.Rate, mode, in.Favorite, studied, now, id); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO progress_requests VALUES (?, ?, ?)`, in.RequestID, id, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	return d.ProgressOf(ctx, userID, lessonID)
}

// ---- 메모 ----

type Note struct {
	ID          string  `json:"id"`
	LessonID    string  `json:"lesson_id"`
	LessonTitle string  `json:"lesson_title"`
	CourseTitle string  `json:"course_title"`
	PositionMS  int64   `json:"position_ms"`
	LessonDocID *string `json:"lesson_document_id"`
	PageNo      *int    `json:"page_no"`
	Content     string  `json:"content"`
	Pinned      bool    `json:"pinned"`
	CreatedAt   int64   `json:"created_at"`
	UpdatedAt   int64   `json:"updated_at"`
}

const noteSelect = `SELECT n.id, n.lesson_id, l.title, c.title, n.position_ms, n.lesson_document_id, n.page_no, n.content, n.pinned, n.created_at, n.updated_at
	FROM notes n JOIN lessons l ON l.id = n.lesson_id JOIN courses c ON c.id = l.course_id WHERE n.user_id = ?`

func scanNote(r *sql.Rows) (*Note, error) {
	n := &Note{}
	return n, r.Scan(&n.ID, &n.LessonID, &n.LessonTitle, &n.CourseTitle, &n.PositionMS, &n.LessonDocID, &n.PageNo, &n.Content, &n.Pinned, &n.CreatedAt, &n.UpdatedAt)
}

func (d *DB) Notes(ctx context.Context, userID string, limit int) ([]*Note, error) {
	return queryAll(ctx, d, scanNote, noteSelect+` ORDER BY n.updated_at DESC LIMIT ?`, userID, limit)
}

func (d *DB) LessonNotes(ctx context.Context, userID, lessonID string) ([]*Note, error) {
	return queryAll(ctx, d, scanNote, noteSelect+` AND n.lesson_id = ? ORDER BY n.pinned DESC, n.position_ms, n.created_at`, userID, lessonID)
}

func (d *DB) note(ctx context.Context, q querier, userID, id string) (*Note, error) {
	return queryOne(ctx, q, scanNote, noteSelect+` AND n.id = ?`, userID, id)
}

type NoteInput struct {
	PositionMS  *int64  `json:"position_ms"`
	LessonDocID *string `json:"lesson_document_id"`
	PageNo      *int    `json:"page_no"`
	Content     *string `json:"content"`
	Pinned      *bool   `json:"pinned"`
}

func (in *NoteInput) check() error {
	if in.Content != nil {
		if *in.Content = strings.TrimSpace(*in.Content); *in.Content == "" {
			return badInput("메모 내용을 입력해 주세요")
		}
		if len([]rune(*in.Content)) > 5000 {
			return badInput("메모는 5000자까지 쓸 수 있습니다")
		}
	}
	if in.PositionMS != nil && (*in.PositionMS < 0 || *in.PositionMS > maxPositionMS) {
		return badInput("위치가 올바르지 않습니다")
	}
	if in.PageNo != nil && (*in.PageNo < 1 || *in.PageNo > 10_000) {
		return badInput("쪽 번호가 올바르지 않습니다")
	}
	return nil
}

func (d *DB) CreateNote(ctx context.Context, userID, lessonID string, in NoteInput) (n *Note, err error) {
	if in.Content == nil || in.PositionMS == nil {
		return nil, badInput("메모 내용과 위치가 필요합니다")
	}
	if err := in.check(); err != nil {
		return nil, err
	}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if _, err := queryOne(ctx, tx, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `SELECT id FROM lessons WHERE id = ?`, lessonID); err != nil {
			return err
		}
		if in.LessonDocID != nil {
			if err := exists(ctx, tx, "교재", `SELECT count(*) FROM lesson_documents WHERE id = ? AND lesson_id = ?`, *in.LessonDocID, lessonID); err != nil {
				return err
			}
		}
		id, now := newID(), d.now()
		pinned := in.Pinned != nil && *in.Pinned
		if _, err := tx.ExecContext(ctx, `INSERT INTO notes (id, user_id, lesson_id, position_ms, lesson_document_id, page_no, content, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			id, userID, lessonID, *in.PositionMS, in.LessonDocID, in.PageNo, *in.Content, pinned, now, now); err != nil {
			return err
		}
		n, err = d.note(ctx, tx, userID, id)
		return err
	})
	return n, err
}

func (d *DB) UpdateNote(ctx context.Context, userID, id string, in NoteInput) (*Note, error) {
	if err := in.check(); err != nil {
		return nil, err
	}
	if in.LessonDocID != nil {
		return nil, badInput("교재 연결은 메모를 만들 때만 정할 수 있습니다")
	}
	if err := mustChange(d.ExecContext(ctx, `UPDATE notes SET position_ms = coalesce(?, position_ms), page_no = coalesce(?, page_no), content = coalesce(?, content), pinned = coalesce(?, pinned), updated_at = ? WHERE id = ? AND user_id = ?`,
		in.PositionMS, in.PageNo, in.Content, in.Pinned, d.now(), id, userID)); err != nil {
		return nil, err
	}
	return d.note(ctx, d, userID, id)
}

func (d *DB) DeleteNote(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `DELETE FROM notes WHERE id = ? AND user_id = ?`, id, userID))
}

// ---- 설정 ----

type Settings struct {
	DefaultRate  float64 `json:"default_rate"`
	SplitPercent int     `json:"split_percent"` // 넓은 화면에서 영상 쪽 너비
	Layout       string  `json:"layout"`        // split, video, score, score_only
}

func DefaultSettings() Settings { return Settings{DefaultRate: 1, SplitPercent: 55, Layout: "split"} }

func (s Settings) check() error {
	if math.IsNaN(s.DefaultRate) || s.DefaultRate < 0.5 || s.DefaultRate > 2 {
		return badInput("기본 속도는 0.5~2.0 입니다")
	}
	if s.SplitPercent < 25 || s.SplitPercent > 75 {
		return badInput("영상 너비는 25~75%% 입니다")
	}
	switch s.Layout {
	case "split", "video", "score", "score_only":
		return nil
	}
	return badInput("화면 배치 값이 올바르지 않습니다")
}

func (d *DB) Settings(ctx context.Context, userID string) (Settings, error) {
	s := DefaultSettings()
	var raw string
	err := d.QueryRowContext(ctx, `SELECT preferences_json FROM settings WHERE user_id = ?`, userID).Scan(&raw)
	if err == sql.ErrNoRows {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	return s, json.Unmarshal([]byte(raw), &s)
}

func (d *DB) SaveSettings(ctx context.Context, userID string, s Settings) error {
	if err := s.check(); err != nil {
		return err
	}
	raw, _ := json.Marshal(s)
	_, err := d.ExecContext(ctx, `INSERT INTO settings VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at`, userID, string(raw), d.now())
	return err
}
