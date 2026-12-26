package store

import (
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/knhanul/haegum/internal/library"
)

type LessonDocument struct {
	ID           string `json:"id"`
	LessonID     string `json:"lesson_id"`
	LessonTitle  string `json:"lesson_title"`
	SongTitle    string `json:"song_title"`
	LessonNo     *int   `json:"lesson_no"`
	CourseID     string `json:"course_id"`
	CourseTitle  string `json:"course_title"`
	DocumentID   string `json:"document_id"`
	DocumentName string `json:"document_name"`
	PageCount    *int   `json:"page_count"`
	Status       string `json:"document_status"`
	StartPage    int    `json:"start_page"`
	EndPage      int    `json:"end_page"`
	ScorePage    *int   `json:"score_page"`
	DefaultPage  int    `json:"default_page"`
	LastPage     *int   `json:"last_page"`
}

const lessonDocSelect = `
SELECT d.id, d.lesson_id, l.title, l.song_title, l.lesson_no, c.id, c.title, d.document_id, m.display_name, m.page_count, m.status,
       d.start_page, d.end_page, d.score_page, d.default_page, p.last_page
  FROM lesson_documents d
  JOIN lessons l ON l.id = d.lesson_id
  JOIN courses c ON c.id = l.course_id
  JOIN media_files m ON m.id = d.document_id
  LEFT JOIN document_positions p ON p.lesson_document_id = d.id AND p.user_id = ?1`

func scanLessonDoc(r *sql.Rows) (*LessonDocument, error) {
	d := &LessonDocument{}
	return d, r.Scan(&d.ID, &d.LessonID, &d.LessonTitle, &d.SongTitle, &d.LessonNo, &d.CourseID, &d.CourseTitle, &d.DocumentID, &d.DocumentName, &d.PageCount, &d.Status,
		&d.StartPage, &d.EndPage, &d.ScorePage, &d.DefaultPage, &d.LastPage)
}

func (d *DB) LessonDocuments(ctx context.Context, userID, lessonID string) ([]*LessonDocument, error) {
	return queryAll(ctx, d, scanLessonDoc, lessonDocSelect+` WHERE d.lesson_id = ?2 ORDER BY d.start_page, d.id`, userID, lessonID)
}

// Scores 는 악보실 목록이다.
func (d *DB) Scores(ctx context.Context, userID string) ([]*LessonDocument, error) {
	return queryAll(ctx, d, scanLessonDoc, lessonDocSelect+` WHERE l.enabled = 1 AND c.enabled = 1`+lessonOrder+`, d.start_page`, userID)
}

func (d *DB) SaveDocumentPosition(ctx context.Context, userID, lessonDocID string, page int) error {
	return d.tx(ctx, func(tx *sql.Tx) error {
		var pages sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT m.page_count FROM lesson_documents d JOIN media_files m ON m.id = d.document_id WHERE d.id = ?`, lessonDocID).Scan(&pages)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if page < 1 || page > 10_000 || (pages.Valid && int64(page) > pages.Int64) {
			return badInput("쪽 번호가 올바르지 않습니다")
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO document_positions VALUES (?, ?, ?, ?) ON CONFLICT (user_id, lesson_document_id) DO UPDATE SET last_page = excluded.last_page, updated_at = excluded.updated_at`,
			userID, lessonDocID, page, d.now())
		return err
	})
}

type DocumentInput struct {
	ID          string `json:"id"` // 기존 연결을 고칠 때만
	DocumentID  string `json:"document_id"`
	StartPage   int    `json:"start_page"`
	EndPage     int    `json:"end_page"`
	ScorePage   *int   `json:"score_page"`
	DefaultPage *int   `json:"default_page"` // 비우면 시작 쪽
}

func (in *DocumentInput) check(pages *int) error {
	if in.StartPage < 1 || in.EndPage < in.StartPage || in.EndPage > 10_000 {
		return badInput("시작·종료 쪽이 올바르지 않습니다 (%d~%d)", in.StartPage, in.EndPage)
	}
	if pages != nil && in.EndPage > *pages {
		return badInput("종료 쪽(%d)이 교재 쪽수(%d)보다 큽니다", in.EndPage, *pages)
	}
	if in.ScorePage != nil && (*in.ScorePage < in.StartPage || *in.ScorePage > in.EndPage) {
		return badInput("악보 쪽(%d)이 범위(%d~%d) 밖입니다", *in.ScorePage, in.StartPage, in.EndPage)
	}
	if in.DefaultPage == nil {
		in.DefaultPage = &in.StartPage
	}
	if *in.DefaultPage < in.StartPage || *in.DefaultPage > in.EndPage {
		return badInput("첫 화면 쪽이 범위 밖입니다")
	}
	return nil
}

func documentPages(ctx context.Context, q querier, id string) (*int, error) {
	var pages *int
	err := q.QueryRowContext(ctx, `SELECT page_count FROM media_files WHERE id = ? AND kind = 'document'`, id).Scan(&pages)
	if err == sql.ErrNoRows {
		return nil, badInput("선택한 교재를 찾을 수 없습니다")
	}
	return pages, err
}

// SetLessonDocuments 는 강의의 교재 연결을 통째로 바꾼다. ID 를 보낸 연결은 마지막 쪽과 메모 연결을 유지한다.
func (d *DB) SetLessonDocuments(ctx context.Context, lessonID string, list []DocumentInput) error {
	if len(list) > 20 {
		return badInput("교재는 20개까지 연결할 수 있습니다")
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		old, err := queryAll(ctx, tx, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `SELECT id FROM lesson_documents WHERE lesson_id = ?`, lessonID)
		if err != nil {
			return err
		}
		if _, err := queryOne(ctx, tx, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `SELECT id FROM lessons WHERE id = ?`, lessonID); err != nil {
			return err
		}
		keep, dup := map[string]bool{}, map[string]bool{}
		for i := range list {
			in := &list[i]
			pages, err := documentPages(ctx, tx, in.DocumentID)
			if err != nil {
				return err
			}
			if err := in.check(pages); err != nil {
				return err
			}
			key := fmt.Sprint(in.DocumentID, in.StartPage, "-", in.EndPage)
			if dup[key] || (in.ID != "" && keep[in.ID]) {
				return badInput("같은 교재와 쪽이 두 번 들어 있습니다")
			}
			dup[key] = true
			if in.ID != "" {
				keep[in.ID] = true
			}
		}
		for _, id := range old {
			if keep[id] {
				// 쪽을 서로 바꾸는 편집도 UNIQUE 에 걸리지 않도록 잠시 겹치지 않는 값으로 옮긴다
				_, err = tx.ExecContext(ctx, `UPDATE lesson_documents SET start_page = 1, score_page = NULL, default_page = 1, end_page = 1000000 + rowid WHERE id = ?`, id)
			} else {
				_, err = tx.ExecContext(ctx, `DELETE FROM lesson_documents WHERE id = ?`, id)
			}
			if err != nil {
				return err
			}
		}
		for _, in := range list {
			if in.ID == "" {
				err = insertLessonDoc(ctx, tx, lessonID, in)
			} else {
				err = mustChange(tx.ExecContext(ctx, `UPDATE lesson_documents SET document_id = ?, start_page = ?, end_page = ?, score_page = ?, default_page = ? WHERE id = ? AND lesson_id = ?`,
					in.DocumentID, in.StartPage, in.EndPage, in.ScorePage, *in.DefaultPage, in.ID, lessonID))
				if err == ErrNotFound {
					err = badInput("이 강의의 교재 연결이 아닙니다")
				}
			}
			if err != nil {
				return err
			}
		}
		return nil
	})
}

func insertLessonDoc(ctx context.Context, tx *sql.Tx, lessonID string, in DocumentInput) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO lesson_documents (id, lesson_id, document_id, start_page, end_page, score_page, default_page) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		newID(), lessonID, in.DocumentID, in.StartPage, in.EndPage, in.ScorePage, *in.DefaultPage)
	return err
}

// ---- 매핑 가져오기 ----

type MappingRow struct {
	LessonNo  int    `json:"lesson_no"`
	StartPage int    `json:"start_page"`
	EndPage   int    `json:"end_page"`
	ScorePage *int   `json:"score_page"`
	SongTitle string `json:"song_title"`
}

// ParseMapping 은 CSV(머리글 필요) 또는 JSON({"mappings": [...]}) 을 읽는다.
func ParseMapping(format, content string) ([]MappingRow, error) {
	content = strings.TrimPrefix(content, "\ufeff")
	var rows []MappingRow
	switch format {
	case "json":
		var doc struct {
			Mappings []MappingRow `json:"mappings"`
		}
		if err := json.Unmarshal([]byte(content), &doc); err != nil {
			return nil, badInput("JSON 형식이 올바르지 않습니다")
		}
		rows = doc.Mappings
	case "csv":
		r := csv.NewReader(strings.NewReader(content))
		r.TrimLeadingSpace = true
		recs, err := r.ReadAll()
		if err != nil || len(recs) == 0 {
			return nil, badInput("CSV 형식이 올바르지 않습니다")
		}
		col := map[string]int{}
		for i, h := range recs[0] {
			col[strings.TrimSpace(strings.ToLower(h))] = i
		}
		for _, k := range []string{"lesson_no", "start_page", "end_page"} {
			if _, ok := col[k]; !ok {
				return nil, badInput("CSV 첫 줄에 lesson_no, start_page, end_page 가 필요합니다")
			}
		}
		for i, rec := range recs[1:] {
			num := func(k string) (int, error) {
				n, err := strconv.Atoi(strings.TrimSpace(rec[col[k]]))
				if err != nil {
					return 0, badInput("CSV %d번째 줄의 %s 가 숫자가 아닙니다", i+2, k)
				}
				return n, nil
			}
			var m MappingRow
			if m.LessonNo, err = num("lesson_no"); err != nil {
				return nil, err
			}
			if m.StartPage, err = num("start_page"); err != nil {
				return nil, err
			}
			if m.EndPage, err = num("end_page"); err != nil {
				return nil, err
			}
			if j, ok := col["score_page"]; ok && strings.TrimSpace(rec[j]) != "" {
				n, err := num("score_page")
				if err != nil {
					return nil, err
				}
				m.ScorePage = &n
			}
			if j, ok := col["song_title"]; ok {
				m.SongTitle = rec[j]
			}
			rows = append(rows, m)
		}
	default:
		return nil, badInput("format 은 csv 또는 json 입니다")
	}
	if len(rows) == 0 || len(rows) > 500 {
		return nil, badInput("매핑은 1~500줄이어야 합니다")
	}
	return rows, nil
}

type MappingResult struct {
	MappingRow
	LessonID    string `json:"lesson_id,omitempty"`
	LessonTitle string `json:"lesson_title,omitempty"`
	State       string `json:"state"` // new, unchanged, error
	Error       string `json:"error,omitempty"`
}

// ImportMapping 은 과정의 강의 번호로 교재를 연결한다. apply 가 false 면 검사만 한다. 오류가 한 줄이라도 있으면 반영하지 않는다.
func (d *DB) ImportMapping(ctx context.Context, courseID, documentID string, rows []MappingRow, apply bool) (out []MappingResult, applied bool, err error) {
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if err := exists(ctx, tx, "과정", `SELECT count(*) FROM courses WHERE id = ?`, courseID); err != nil {
			return err
		}
		pages, err := documentPages(ctx, tx, documentID)
		if err != nil {
			return err
		}
		type lesson struct{ id, title, song string }
		failed := false
		seen := map[string]bool{}
		for _, m := range rows {
			m.SongTitle = strings.TrimSpace(library.NFC(m.SongTitle))
			res := MappingResult{MappingRow: m, State: "error"}
			in := DocumentInput{DocumentID: documentID, StartPage: m.StartPage, EndPage: m.EndPage, ScorePage: m.ScorePage}
			found, err := queryAll(ctx, tx, func(r *sql.Rows) (l lesson, err error) { return l, r.Scan(&l.id, &l.title, &l.song) },
				`SELECT id, title, song_title FROM lessons WHERE course_id = ? AND lesson_no = ? AND lesson_type = 'lecture' AND enabled = 1`, courseID, m.LessonNo)
			if err != nil {
				return err
			}
			key := fmt.Sprint(m.LessonNo, ":", m.StartPage, "-", m.EndPage)
			if e := in.check(pages); e != nil {
				res.Error = e.Error()
			} else if len(found) == 0 {
				res.Error = fmt.Sprintf("이 과정에 %d강이 없습니다", m.LessonNo)
			} else if len(found) > 1 {
				res.Error = fmt.Sprintf("%d강이 %d개라 정할 수 없습니다. 강의 편집에서 직접 연결해 주세요", m.LessonNo, len(found))
			} else if seen[key] {
				res.Error = "같은 줄이 두 번 있습니다"
			} else {
				seen[key] = true
				res.LessonID, res.LessonTitle, res.State = found[0].id, found[0].title, "new"
				var n int
				if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM lesson_documents WHERE lesson_id = ? AND document_id = ? AND start_page = ? AND end_page = ? AND score_page IS ?`,
					found[0].id, documentID, m.StartPage, m.EndPage, m.ScorePage).Scan(&n); err != nil {
					return err
				}
				if n > 0 {
					res.State = "unchanged"
				}
			}
			failed = failed || res.State == "error"
			if apply && res.State == "new" {
				// 쪽 범위가 같고 악보 쪽만 다르면 고치고, 아니면 새로 연결한다
				if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_documents (id, lesson_id, document_id, start_page, end_page, score_page, default_page) VALUES (?, ?, ?, ?, ?, ?, ?)
					ON CONFLICT (lesson_id, document_id, start_page, end_page) DO UPDATE SET score_page = excluded.score_page`,
					newID(), res.LessonID, documentID, m.StartPage, m.EndPage, m.ScorePage, *in.DefaultPage); err != nil {
					return err
				}
				if m.SongTitle != "" && found[0].song == "" {
					if _, err := tx.ExecContext(ctx, `UPDATE lessons SET song_title = ?, updated_at = ? WHERE id = ?`, m.SongTitle, d.now(), res.LessonID); err != nil {
						return err
					}
				}
			}
			out = append(out, res)
		}
		if apply && failed {
			return errRollback
		}
		applied = apply
		return nil
	})
	if err == errRollback {
		return out, false, nil
	}
	return out, applied, err
}

// MappingTarget 은 쪽표를 연결할 과정과 교재, 그 교재가 이미 연결된 강의 번호다.
type MappingTarget struct {
	CourseID, DocumentID string
	Linked               map[int]bool
}

// MappingTarget 은 이름이 정확히 같은 과정과 교재를 하나씩 찾는다.
func (d *DB) MappingTarget(ctx context.Context, course, document string) (MappingTarget, error) {
	t := MappingTarget{Linked: map[int]bool{}}
	str := func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }
	courses, err := queryAll(ctx, d, str, `SELECT id FROM courses WHERE title = ?`, course)
	if err != nil {
		return t, err
	}
	docs, err := queryAll(ctx, d, str, `SELECT id FROM media_files WHERE kind = 'document' AND display_name = ? AND status <> 'missing'`, document)
	if err != nil {
		return t, err
	}
	if len(courses) != 1 || len(docs) != 1 {
		return t, badInput("%s 과정 %d개, %s PDF %d개를 찾았습니다. 하나씩 있어야 합니다", course, len(courses), document, len(docs))
	}
	t.CourseID, t.DocumentID = courses[0], docs[0]
	nos, err := queryAll(ctx, d, func(r *sql.Rows) (n int, err error) { return n, r.Scan(&n) },
		`SELECT DISTINCT l.lesson_no FROM lesson_documents d JOIN lessons l ON l.id = d.lesson_id
			WHERE l.course_id = ? AND d.document_id = ? AND l.lesson_no IS NOT NULL AND l.lesson_type = 'lecture' AND l.enabled = 1`, t.CourseID, t.DocumentID)
	for _, n := range nos {
		t.Linked[n] = true
	}
	return t, err
}

var errRollback = fmt.Errorf("rollback")
