package store

import (
	"context"
	"database/sql"
	"strings"

	"github.com/knhanul/haegum/internal/library"
)

type Course struct {
	ID         string `json:"id"`
	Instrument string `json:"instrument"`
	Title      string `json:"title"`
	Level      string `json:"level"`
	SortOrder  int    `json:"sort_order"`
	Enabled    bool   `json:"enabled"`
	Lectures   int    `json:"lecture_count"`
	Performs   int    `json:"performance_count"`
	Completed  int    `json:"completed_count"`
	WatchedMS  int64  `json:"watched_ms"`
	DurationMS int64  `json:"duration_ms"`
}

// 비활성 강의는 과정 통계에서 뺀다
const courseSelect = `
SELECT c.id, c.instrument, c.title, c.level, c.sort_order, c.enabled,
       coalesce(sum(l.lesson_type = 'lecture'), 0), coalesce(sum(l.lesson_type = 'performance'), 0),
       coalesce(sum(p.completion_mode IN ('auto', 'manual')), 0), coalesce(sum(p.watched_ms), 0), coalesce(sum(m.duration_ms), 0)
  FROM courses c
  LEFT JOIN lessons l ON l.course_id = c.id AND l.enabled = 1
  LEFT JOIN media_files m ON m.id = l.video_id
  LEFT JOIN progress p ON p.lesson_id = l.id AND p.user_id = ?`

func scanCourse(r *sql.Rows) (*Course, error) {
	c := &Course{}
	return c, r.Scan(&c.ID, &c.Instrument, &c.Title, &c.Level, &c.SortOrder, &c.Enabled, &c.Lectures, &c.Performs, &c.Completed, &c.WatchedMS, &c.DurationMS)
}

func (d *DB) Courses(ctx context.Context, userID string, includeDisabled bool) ([]*Course, error) {
	return queryAll(ctx, d, scanCourse, courseSelect+` WHERE c.enabled = 1 OR ? GROUP BY c.id ORDER BY c.sort_order, c.title`, userID, includeDisabled)
}

func (d *DB) Course(ctx context.Context, userID, id string) (*Course, error) {
	return queryOne(ctx, d, scanCourse, courseSelect+` WHERE c.id = ? GROUP BY c.id`, userID, id)
}

type CourseInput struct {
	Instrument *string `json:"instrument"`
	Title      *string `json:"title"`
	Level      *string `json:"level"`
	SortOrder  *int    `json:"sort_order"`
	Enabled    *bool   `json:"enabled"`
}

func cleanText(name string, v *string, required bool, max int) error {
	if v == nil {
		return nil
	}
	*v = strings.TrimSpace(library.NFC(*v))
	if required && *v == "" {
		return badInput("%s 을(를) 입력해 주세요", name)
	}
	if len([]rune(*v)) > max {
		return badInput("%s 은(는) %d자까지 쓸 수 있습니다", name, max)
	}
	return nil
}

func (in *CourseInput) check() error {
	if err := cleanText("과정 이름", in.Title, true, 100); err != nil {
		return err
	}
	if err := cleanText("악기", in.Instrument, true, 30); err != nil {
		return err
	}
	return cleanText("단계", in.Level, false, 30)
}

func (d *DB) CreateCourse(ctx context.Context, in CourseInput) (string, error) {
	if in.Title == nil {
		return "", badInput("과정 이름을 입력해 주세요")
	}
	if err := in.check(); err != nil {
		return "", err
	}
	var id string
	err := d.tx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM courses WHERE title = ?`, *in.Title).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return ErrConflict
		}
		var err error
		if id, err = d.ensureCourse(ctx, tx, *in.Title); err != nil {
			return err
		}
		return d.patchCourse(ctx, tx, id, in)
	})
	return id, err
}

// ensureCourse 는 이름이 같은 과정을 찾고, 없으면 만든다.
func (d *DB) ensureCourse(ctx context.Context, tx *sql.Tx, title string) (string, error) {
	var id string
	err := tx.QueryRowContext(ctx, `SELECT id FROM courses WHERE title = ?`, title).Scan(&id)
	if err != sql.ErrNoRows {
		return id, err
	}
	id = newID()
	level, order := library.CourseLevel(title)
	now := d.now()
	_, err = tx.ExecContext(ctx, `INSERT INTO courses (id, title, level, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, id, title, level, order, now, now)
	return id, err
}

func (d *DB) patchCourse(ctx context.Context, q querier, id string, in CourseInput) error {
	return mustChange(q.ExecContext(ctx, `UPDATE courses SET instrument = coalesce(?, instrument), title = coalesce(?, title), level = coalesce(?, level),
		sort_order = coalesce(?, sort_order), enabled = coalesce(?, enabled), updated_at = ? WHERE id = ?`,
		in.Instrument, in.Title, in.Level, in.SortOrder, in.Enabled, d.now(), id))
}

func (d *DB) UpdateCourse(ctx context.Context, id string, in CourseInput) error {
	if err := in.check(); err != nil {
		return err
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		if in.Title != nil {
			var n int
			if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM courses WHERE title = ? AND id <> ?`, *in.Title, id).Scan(&n); err != nil {
				return err
			}
			if n > 0 {
				return ErrConflict
			}
		}
		return d.patchCourse(ctx, tx, id, in)
	})
}

type Video struct {
	ID         string   `json:"id"`
	Status     string   `json:"status"`
	Note       string   `json:"note,omitempty"`
	DurationMS *int64   `json:"duration_ms"`
	Width      *int     `json:"width"`
	Height     *int     `json:"height"`
	FPS        *float64 `json:"fps"`
	VideoCodec *string  `json:"video_codec"`
	AudioCodec *string  `json:"audio_codec"`
}

type Progress struct {
	PositionMS int64   `json:"position_ms"`
	WatchedMS  int64   `json:"watched_ms"`
	PracticeMS int64   `json:"practice_ms"`
	Rate       float64 `json:"playback_rate"`
	Completion string  `json:"completion_mode"`
	Completed  bool    `json:"completed"`
	Favorite   bool    `json:"favorite"`
	Version    int64   `json:"version"`
	StudiedAt  *int64  `json:"studied_at"`
	Percent    float64 `json:"percent"`
}

type Lesson struct {
	ID          string   `json:"id"`
	CourseID    string   `json:"course_id"`
	CourseTitle string   `json:"course_title"`
	LessonNo    *int     `json:"lesson_no"`
	PartNo      *int     `json:"part_no"`
	WeekNo      *int     `json:"week_no"`
	Title       string   `json:"title"`
	SongTitle   string   `json:"song_title"`
	Type        string   `json:"lesson_type"`
	SortOrder   int      `json:"sort_order"`
	Enabled     bool     `json:"enabled"`
	Video       *Video   `json:"video"`
	Documents   int      `json:"document_count"`
	Notes       int      `json:"note_count"`
	Progress    Progress `json:"progress"`
}

const lessonSelect = `
SELECT l.id, l.course_id, c.title, l.lesson_no, l.part_no, l.week_no, l.title, l.song_title, l.lesson_type, l.sort_order, l.enabled AND c.enabled,
       m.id, m.status, m.status_note, m.duration_ms, m.width, m.height, m.fps, m.video_codec, m.audio_codec,
       (SELECT count(*) FROM lesson_documents d WHERE d.lesson_id = l.id),
       (SELECT count(*) FROM notes n WHERE n.lesson_id = l.id AND n.user_id = ?1),
       coalesce(p.position_ms, 0), coalesce(p.watched_ms, 0), coalesce(p.practice_ms, 0), coalesce(p.playback_rate, 1),
       coalesce(p.completion_mode, 'none'), coalesce(p.favorite, 0), coalesce(p.version, 0), p.studied_at
  FROM lessons l
  JOIN courses c ON c.id = l.course_id
  LEFT JOIN media_files m ON m.id = l.video_id
  LEFT JOIN progress p ON p.lesson_id = l.id AND p.user_id = ?1`

const lessonOrder = ` ORDER BY c.sort_order, c.title, l.lesson_type, l.sort_order, l.sort_key, l.id`

func scanLesson(r *sql.Rows) (*Lesson, error) {
	l := &Lesson{}
	var vid, vstatus, vnote *string
	v := &Video{}
	p := &l.Progress
	err := r.Scan(&l.ID, &l.CourseID, &l.CourseTitle, &l.LessonNo, &l.PartNo, &l.WeekNo, &l.Title, &l.SongTitle, &l.Type, &l.SortOrder, &l.Enabled,
		&vid, &vstatus, &vnote, &v.DurationMS, &v.Width, &v.Height, &v.FPS, &v.VideoCodec, &v.AudioCodec, &l.Documents, &l.Notes,
		&p.PositionMS, &p.WatchedMS, &p.PracticeMS, &p.Rate, &p.Completion, &p.Favorite, &p.Version, &p.StudiedAt)
	if err != nil {
		return nil, err
	}
	if vid != nil {
		v.ID, v.Status, v.Note = *vid, *vstatus, *vnote
		l.Video = v
	}
	p.derive(v.DurationMS)
	return l, nil
}

func (p *Progress) derive(duration *int64) {
	p.Completed = p.Completion == "auto" || p.Completion == "manual"
	if duration != nil && *duration > 0 {
		p.Percent = min(100, float64(p.WatchedMS)*100/float64(*duration))
	}
}

func (d *DB) CourseLessons(ctx context.Context, userID, courseID string, includeDisabled bool) ([]*Lesson, error) {
	return queryAll(ctx, d, scanLesson, lessonSelect+` WHERE l.course_id = ?2 AND (l.enabled = 1 OR ?3)`+lessonOrder, userID, courseID, includeDisabled)
}

// Lessons 는 켜져 있는 모든 강의다(내 학습, 목록 전체 검색).
func (d *DB) Lessons(ctx context.Context, userID string) ([]*Lesson, error) {
	return queryAll(ctx, d, scanLesson, lessonSelect+` WHERE l.enabled = 1 AND c.enabled = 1`+lessonOrder, userID)
}

func (d *DB) Lesson(ctx context.Context, userID, id string) (*Lesson, error) {
	return queryOne(ctx, d, scanLesson, lessonSelect+` WHERE l.id = ?2`, userID, id)
}

// LastLesson 은 가장 최근에 재생한 강의다. 없으면 nil.
func (d *DB) LastLesson(ctx context.Context, userID string) (*Lesson, error) {
	l, err := queryOne(ctx, d, scanLesson, lessonSelect+` WHERE l.enabled = 1 AND c.enabled = 1 AND p.studied_at IS NOT NULL ORDER BY p.studied_at DESC LIMIT 1`, userID)
	if err == ErrNotFound {
		return nil, nil
	}
	return l, err
}

type LessonInput struct {
	CourseID  *string `json:"course_id"`
	VideoID   *string `json:"video_id"`
	LessonNo  *int    `json:"lesson_no"` // 0 이면 번호 없음
	PartNo    *int    `json:"part_no"`
	WeekNo    *int    `json:"week_no"`
	Title     *string `json:"title"`
	SongTitle *string `json:"song_title"`
	Type      *string `json:"lesson_type"`
	SortOrder *int    `json:"sort_order"`
	Enabled   *bool   `json:"enabled"`
}

func (in *LessonInput) check() error {
	if err := cleanText("강의 제목", in.Title, true, 200); err != nil {
		return err
	}
	if err := cleanText("곡명", in.SongTitle, false, 200); err != nil {
		return err
	}
	if in.Type != nil && *in.Type != "lecture" && *in.Type != "performance" {
		return badInput("강의 구분은 lecture 또는 performance 입니다")
	}
	for _, n := range []*int{in.LessonNo, in.PartNo, in.WeekNo} {
		if n != nil && (*n < 0 || *n > 9999) {
			return badInput("번호는 0~9999 입니다")
		}
	}
	return nil
}

func (d *DB) UpdateLesson(ctx context.Context, id string, in LessonInput) error {
	if err := in.check(); err != nil {
		return err
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		if in.CourseID != nil {
			if err := exists(ctx, tx, "과정", `SELECT count(*) FROM courses WHERE id = ?`, *in.CourseID); err != nil {
				return err
			}
		}
		if in.VideoID != nil {
			if err := exists(ctx, tx, "영상", `SELECT count(*) FROM media_files WHERE id = ? AND kind = 'video'`, *in.VideoID); err != nil {
				return err
			}
		}
		if err := mustChange(tx.ExecContext(ctx, `UPDATE lessons SET course_id = coalesce(?, course_id), video_id = coalesce(?, video_id),
			lesson_no = nullif(coalesce(?, lesson_no), 0), part_no = nullif(coalesce(?, part_no), 0), week_no = nullif(coalesce(?, week_no), 0),
			title = coalesce(?, title), song_title = coalesce(?, song_title), lesson_type = coalesce(?, lesson_type),
			sort_order = coalesce(?, sort_order), enabled = coalesce(?, enabled), updated_at = ? WHERE id = ?`,
			in.CourseID, in.VideoID, in.LessonNo, in.PartNo, in.WeekNo, in.Title, in.SongTitle, in.Type, in.SortOrder, in.Enabled, d.now(), id)); err != nil {
			return err
		}
		// 번호나 제목이 바뀌면 정렬 값도 다시 계산한다. 순서를 직접 준 경우에는 그 값을 쓴다
		if in.SortOrder == nil && (in.LessonNo != nil || in.PartNo != nil) {
			var no, part *int
			if err := tx.QueryRowContext(ctx, `SELECT lesson_no, part_no FROM lessons WHERE id = ?`, id).Scan(&no, &part); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE lessons SET sort_order = ? WHERE id = ?`, library.SortOrder(no, part), id); err != nil {
				return err
			}
		}
		if in.Title != nil {
			_, err := tx.ExecContext(ctx, `UPDATE lessons SET sort_key = ? WHERE id = ?`, library.NaturalKey(*in.Title), id)
			return err
		}
		return nil
	})
}

func exists(ctx context.Context, q querier, what, query string, args ...any) error {
	var n int
	if err := q.QueryRowContext(ctx, query, args...).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return badInput("선택한 %s 을(를) 찾을 수 없습니다", what)
	}
	return nil
}
