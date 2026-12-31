package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"path"
	"strings"
	"unicode"

	"github.com/knhanul/haegum/data"
	"github.com/knhanul/haegum/internal/library"
)

// 쪽표로 연결한 강의를 곡·구성·판본으로 묶는다. 여러 번 실행해도 같은 행을 다시 쓰고,
// 사용자가 고친 이름(edited)과 사용자가 만든 자료, 시각을 지정한 연결은 건드리지 않는다.

type catScore struct {
	Edition  string `json:"edition"`
	Start    int    `json:"start"`
	End      int    `json:"end"`
	Title    string `json:"title"`
	Notation string `json:"notation"`
}

type catSection struct {
	Key     string     `json:"key"`
	Title   string     `json:"title"`
	Jangdan string     `json:"jangdan"`
	Scores  []catScore `json:"scores"`
}

type catPiece struct {
	Key      string       `json:"key"`
	Title    string       `json:"title"`
	Form     string       `json:"form"`
	Genre    string       `json:"genre"`
	Jangdan  string       `json:"jangdan"`
	Notation string       `json:"notation"`
	Scores   []catScore   `json:"scores"`
	Sections []catSection `json:"sections"`
	Lessons  []struct {
		No       int      `json:"no"`
		Sections []string `json:"sections"`
	} `json:"lessons"`
}

// pages 는 이 곡이 차지하는 쪽 범위다.
func (p *catPiece) covers(start, end int) bool {
	hit := func(list []catScore) bool {
		for _, s := range list {
			if s.Start <= end && start <= s.End {
				return true
			}
		}
		return false
	}
	if hit(p.Scores) {
		return true
	}
	for _, s := range p.Sections {
		if hit(s.Scores) {
			return true
		}
	}
	return false
}

var editionTitle = map[string]string{"guide": "운지 설명", "fingered": "운지판", "plain": "운지 생략판", "original": "원본", "performance": "연주용 악보"}

type lessonDocRow struct {
	id, lesson, course, doc, song, title string
	no                                   *int
	start, end                           int
	kind                                 string
}

// SyncPieces 는 서버를 시작할 때와 강의·교재 연결이 바뀐 뒤에 부른다.
func (d *DB) SyncPieces(ctx context.Context) error {
	return d.tx(ctx, func(tx *sql.Tx) error { return d.syncPieces(ctx, tx) })
}

func (d *DB) syncPieces(ctx context.Context, tx *sql.Tx) error {
	var cat struct {
		Courses []struct {
			Course string     `json:"course"`
			Pieces []catPiece `json:"pieces"`
		} `json:"courses"`
	}
	if err := json.Unmarshal(data.Pieces, &cat); err != nil {
		return err
	}
	rows, err := queryAll(ctx, tx, func(r *sql.Rows) (v lessonDocRow, err error) {
		return v, r.Scan(&v.id, &v.lesson, &v.course, &v.doc, &v.song, &v.title, &v.no, &v.start, &v.end, &v.kind)
	}, `SELECT coalesce(d.id, ''), l.id, c.title, coalesce(d.document_id, ''), l.song_title, l.title, l.lesson_no, coalesce(d.start_page, 0), coalesce(d.end_page, 0), l.lesson_type
	      FROM lessons l JOIN courses c ON c.id = l.course_id LEFT JOIN lesson_documents d ON d.lesson_id = l.id
	     WHERE l.enabled = 1 AND c.enabled = 1 ORDER BY c.sort_order, l.sort_order, l.sort_key, d.start_page`)
	if err != nil {
		return err
	}
	s := &syncer{d: d, tx: tx, ctx: ctx, seen: map[string]bool{}}
	used := map[string]bool{}
	for ci, c := range cat.Courses {
		for pi := range c.Pieces {
			p := &c.Pieces[pi]
			docs := map[string]bool{}
			var links []lessonDocRow
			secs := map[string][]string{}
			for _, l := range p.Lessons {
				for _, r := range rows {
					if r.id != "" && r.kind == "lecture" && r.course == c.Course && r.no != nil && *r.no == l.No && p.covers(r.start, r.end) {
						links = append(links, r)
						secs[r.id] = l.Sections
						docs[r.doc] = true
						used[r.id] = true
					}
				}
			}
			if len(links) == 0 {
				continue
			}
			if err := s.piece(p, docs, links, secs, c.Course, ci*1000+pi); err != nil {
				return fmt.Errorf("%s: %w", p.Key, err)
			}
		}
	}
	// 표에 없는 연결은 강의에 적힌 곡명으로 묶는다. 곡명이 같은 연주 영상과 악보 없는 강의도 같은 곡에 붙인다
	for _, r := range rows {
		if used[r.id] && r.id != "" {
			continue
		}
		name := r.song
		if name == "" {
			if r.id == "" {
				continue
			}
			name = r.title
		}
		if err := s.generic(r, name); err != nil {
			return err
		}
	}
	if err := s.attach(); err != nil {
		return err
	}
	return s.clean()
}

// attach 는 교재 쪽표에 없는 낱장 PDF 를 같은 이름의 곡에 잇는다. 이름이 정확히 같고 그 곡에 교재 악보가 하나도 없을 때만 잇는다.
func (s *syncer) attach() error {
	type doc struct {
		id, name string
		pages    *int
	}
	docs, err := queryAll(s.ctx, s.tx, func(r *sql.Rows) (v doc, err error) { return v, r.Scan(&v.id, &v.name, &v.pages) }, `SELECT id, relative_path, page_count FROM media_files WHERE kind = 'document' AND status <> 'missing' ORDER BY relative_path`)
	if err != nil {
		return err
	}
	bare, err := queryAll(s.ctx, s.tx, func(r *sql.Rows) (v [2]string, err error) { return v, r.Scan(&v[0], &v[1]) }, `SELECT p.id, p.title FROM pieces p WHERE p.owner_id IS NULL AND p.trashed_at IS NULL AND NOT EXISTS (SELECT 1 FROM scores x WHERE x.piece_id = p.id AND x.owner_id IS NULL AND coalesce(x.source_key, '') NOT LIKE 'sheet/%')`)
	if err != nil {
		return err
	}
	for _, p := range bare {
		want := plainName(p[1])
		for _, d := range docs {
			if want == "" || plainName(strings.TrimSuffix(path.Base(d.name), path.Ext(d.name))) != want {
				continue
			}
			if _, err := s.upsert("scores", "sheet/"+d.id, map[string]any{"title": "원본", "start_page": 1, "end_page": d.pages, "notation": "staff", "sort_order": 0, "edition": "original"},
				merge(s.stamps(), map[string]any{"piece_id": p[0], "format": "textbook", "document_id": d.id})); err != nil {
				return err
			}
		}
	}
	return nil
}

// plainName 은 띄어쓰기와 문장 부호를 뺀 이름이다.
func plainName(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, library.NFC(s))
}

type syncer struct {
	d    *DB
	tx   *sql.Tx
	ctx  context.Context
	seen map[string]bool
}

func (s *syncer) upsert(table, key string, cols map[string]any, create map[string]any) (string, error) {
	var id string
	var edited bool
	err := s.tx.QueryRowContext(s.ctx, `SELECT id, edited FROM `+table+` WHERE source_key = ?`, key).Scan(&id, &edited)
	if err != nil && err != sql.ErrNoRows {
		return "", err
	}
	if err == nil {
		if edited {
			return id, nil
		}
		set, args := []string{}, []any{}
		for k, v := range cols {
			set, args = append(set, k+" = ?"), append(args, v)
		}
		_, err = s.tx.ExecContext(s.ctx, `UPDATE `+table+` SET `+strings.Join(set, ", ")+` WHERE id = ?`, append(args, id)...)
		return id, err
	}
	id = newID()
	names, marks, args := []string{"id", "source_key"}, []string{"?", "?"}, []any{id, key}
	for _, m := range []map[string]any{cols, create} {
		for k, v := range m {
			names, marks, args = append(names, k), append(marks, "?"), append(args, v)
		}
	}
	_, err = s.tx.ExecContext(s.ctx, `INSERT INTO `+table+` (`+strings.Join(names, ", ")+`) VALUES (`+strings.Join(marks, ", ")+`)`, args...)
	return id, err
}

func (s *syncer) stamps() map[string]any {
	now := s.d.now()
	return map[string]any{"created_at": now, "updated_at": now}
}

func (s *syncer) scores(prefix, piece string, section any, title string, list []catScore, docs map[string]bool, order int) error {
	for doc := range docs {
		for i, sc := range list {
			name := sc.Title
			if name == "" {
				name = editionTitle[sc.Edition]
			}
			if title != "" {
				name = title + " " + name
			}
			notation := sc.Notation
			if notation == "" {
				notation = "staff"
			}
			key := fmt.Sprintf("%s/%s/%d@%s", prefix, sc.Edition, sc.Start, doc)
			if _, err := s.upsert("scores", key, map[string]any{"title": name, "section_id": section, "start_page": sc.Start, "end_page": sc.End, "notation": notation, "sort_order": order + i, "edition": sc.Edition},
				merge(s.stamps(), map[string]any{"piece_id": piece, "format": "textbook", "document_id": doc})); err != nil {
				return err
			}
		}
	}
	return nil
}

func merge(a, b map[string]any) map[string]any {
	for k, v := range b {
		a[k] = v
	}
	return a
}

func (s *syncer) piece(p *catPiece, docs map[string]bool, links []lessonDocRow, secs map[string][]string, level string, order int) error {
	id, err := s.upsert("pieces", p.Key, map[string]any{"title": p.Title, "form": p.Form, "genre": p.Genre, "level": level, "jangdan": p.Jangdan, "sort_order": order}, s.stamps())
	if err != nil {
		return err
	}
	if err := s.scores(p.Key, id, nil, "", p.Scores, docs, 0); err != nil {
		return err
	}
	ids := map[string]string{}
	for i, sec := range p.Sections {
		key := p.Key + "#" + sec.Key
		sid, err := s.upsert("piece_sections", key, map[string]any{"title": sec.Title, "jangdan": sec.Jangdan, "sort_order": i}, map[string]any{"piece_id": id})
		if err != nil {
			return err
		}
		ids[sec.Key] = sid
		if err := s.scores(key, id, sid, sec.Title, sec.Scores, docs, (i+1)*10); err != nil {
			return err
		}
	}
	for _, r := range links {
		list := secs[r.id]
		if len(list) == 0 {
			list = []string{""}
		}
		for _, k := range list {
			var sid any
			if k != "" {
				sid = ids[k]
			}
			if err := s.link(r.lesson, id, sid, k); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *syncer) link(lesson, piece string, section any, sub string) error {
	key := lesson + "/" + piece + "/" + sub
	s.seen[key] = true
	now := s.d.now()
	_, err := s.tx.ExecContext(s.ctx, `INSERT INTO lesson_score_links (id, source_key, lesson_id, piece_id, section_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (source_key) DO NOTHING`,
		newID(), key, lesson, piece, section, now, now)
	return err
}

func (s *syncer) generic(r lessonDocRow, name string) error {
	plain := strings.ToLower(strings.Join(strings.Fields(library.NFC(name)), ""))
	key := "song/" + plain
	// 같은 이름의 곡이 이미 표에 있으면 그 곡에 붙인다
	var piece string
	err := s.tx.QueryRowContext(s.ctx, `SELECT id FROM pieces WHERE owner_id IS NULL AND (source_key = ?1 OR lower(replace(title, ' ', '')) = ?2) ORDER BY source_key = ?1 LIMIT 1`, key, plain).Scan(&piece)
	if err == sql.ErrNoRows {
		piece, err = s.upsert("pieces", key, map[string]any{"title": name, "level": r.course, "sort_order": 9000}, s.stamps())
	}
	if err != nil {
		return err
	}
	if r.id != "" {
		if err := s.scores("song/"+plain, piece, nil, "", []catScore{{Edition: "original", Start: r.start, End: r.end, Title: fmt.Sprintf("교재 %d~%d쪽", r.start, r.end)}}, map[string]bool{r.doc: true}, 0); err != nil {
			return err
		}
	}
	return s.link(r.lesson, piece, nil, "")
}

// clean 은 쪽표에서 없어진 강의 연결만 지운다. 시각을 지정했거나 사용자가 만든 연결은 남긴다.
func (s *syncer) clean() error {
	keys, err := queryAll(s.ctx, s.tx, func(r *sql.Rows) (k string, err error) { return k, r.Scan(&k) }, `SELECT source_key FROM lesson_score_links WHERE source_key IS NOT NULL AND user_id IS NULL`)
	if err != nil {
		return err
	}
	for _, k := range keys {
		if !s.seen[k] {
			if _, err := s.tx.ExecContext(s.ctx, `DELETE FROM lesson_score_links WHERE source_key = ?`, k); err != nil {
				return err
			}
		}
	}
	return nil
}
