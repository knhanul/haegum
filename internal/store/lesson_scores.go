package store

import (
	"archive/zip"
	"bytes"
	"context"
	"database/sql"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"path"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/text/encoding/korean"

	"github.com/knhanul/haegum/internal/library"
	"github.com/knhanul/haegum/internal/musicxml"
)

// 강의별 악보: MusicXML 여러 개를 이름으로 강의에 맞춰 곡의 악보로 넣고 강의에 잇는다.
// 같은 파일을 다시 넣으면 그대로 두고, 고친 파일을 넣으면 같은 악보의 새 판이 된다.

const (
	maxLessonFiles = 200
	maxLessonBytes = 64 << 20
)

type LessonFile struct {
	Name string `json:"name"`
	Data []byte `json:"data"`
}

// LessonChoice 는 화면에서 고친 연결이다. 보내지 않은 파일은 이름으로 찾는다.
type LessonChoice struct {
	Name      string   `json:"name"`
	LessonIDs []string `json:"lesson_ids"`
	Skip      bool     `json:"skip"`
}

// LessonScore 는 파일 하나의 결과다. state: new, replace(새 판), same(이미 같은 악보), unmatched, error, skip
type LessonScore struct {
	Name       string   `json:"name"`
	Title      string   `json:"title"`
	Measures   int      `json:"measures"`
	LessonIDs  []string `json:"lesson_ids"`
	PieceID    string   `json:"piece_id"`
	PieceTitle string   `json:"piece_title"`
	ScoreID    string   `json:"score_id"`
	State      string   `json:"state"`
	Error      string   `json:"error,omitempty"`
	VersionID  string   `json:"version_id,omitempty"`
	Previous   string   `json:"previous_version_id,omitempty"` // 표시를 새 판으로 옮길 때 쓴다
}

// UnpackLessonFiles 는 ZIP 안의 MusicXML 을 꺼낸다. MXL 은 그 자체가 한 악보라 풀지 않는다.
func UnpackLessonFiles(in []LessonFile) ([]LessonFile, error) {
	out, total := []LessonFile{}, 0
	add := func(name string, b []byte) error {
		if total += len(b); total > maxLessonBytes || len(out) >= maxLessonFiles {
			return badInput("한 번에 악보 %d개, %dMB 까지 넣을 수 있습니다", maxLessonFiles, maxLessonBytes>>20)
		}
		out = append(out, LessonFile{Name: library.NFC(path.Base(strings.ReplaceAll(name, `\`, "/"))), Data: b})
		return nil
	}
	for _, f := range in {
		if !musicxml.IsZip(f.Data) || strings.EqualFold(path.Ext(f.Name), ".mxl") {
			if err := add(f.Name, f.Data); err != nil {
				return nil, err
			}
			continue
		}
		z, err := zip.NewReader(bytes.NewReader(f.Data), int64(len(f.Data)))
		if err != nil {
			return nil, badInput("%s 파일을 열 수 없습니다", f.Name)
		}
		for _, e := range z.File {
			name := e.Name
			if e.NonUTF8 { // 한글 윈도우에서 묶은 ZIP
				if s, err := korean.EUCKR.NewDecoder().String(name); err == nil {
					name = s
				}
			}
			ext, base := strings.ToLower(path.Ext(name)), path.Base(name)
			if e.FileInfo().IsDir() || strings.HasPrefix(base, ".") || strings.HasPrefix(name, "__MACOSX/") || ext != ".musicxml" && ext != ".xml" && ext != ".mxl" {
				continue
			}
			r, err := e.Open()
			if err != nil {
				return nil, badInput("%s 안의 %s 을(를) 읽지 못했습니다", f.Name, base)
			}
			// 머리말의 크기를 믿지 않고 실제로 읽은 양으로 막는다
			b, err := io.ReadAll(io.LimitReader(r, int64(maxLessonBytes-total)+1))
			r.Close()
			if err != nil {
				return nil, badInput("%s 안의 %s 을(를) 읽지 못했습니다", f.Name, base)
			}
			if err := add(name, b); err != nil {
				return nil, err
			}
		}
	}
	seen := map[string]bool{}
	for _, f := range out {
		if seen[f.Name] {
			return nil, badInput("이름이 같은 파일이 두 개 있습니다: %s", f.Name)
		}
		seen[f.Name] = true
	}
	if len(out) == 0 {
		return nil, badInput("MusicXML 파일이 없습니다")
	}
	return out, nil
}

var (
	reOrder  = regexp.MustCompile(`^\d+(\s+|$)`)
	reWeek   = regexp.MustCompile(`^\s*\d+\s*주차(\s*\d+\s*교시)?`)
	reLesson = regexp.MustCompile(`(?:^|[^\d])((\d{1,3})\s*강)(?:$|[\s\d])`)
	reParen  = regexp.MustCompile(`[(\[（][^)\]）]*[)\]）]`)
)

// scoreTitle 은 "05_3주차3교시_My_Heart_Will_Go_On.musicxml" 에서 곡 이름만 남긴다. 강 번호가 적혀 있으면 함께 돌려준다.
func scoreTitle(name string) (title string, no int) {
	s := strings.TrimSpace(strings.Join(strings.Fields(strings.ReplaceAll(strings.TrimSuffix(library.NFC(name), path.Ext(name)), "_", " ")), " "))
	full := s
	if m := reLesson.FindStringSubmatchIndex(s); m != nil {
		no, _ = strconv.Atoi(s[m[4]:m[5]])
		s = s[:m[2]] + " " + s[m[3]:]
	}
	s = strings.TrimSpace(reWeek.ReplaceAllString(reOrder.ReplaceAllString(strings.TrimSpace(s), ""), ""))
	s = strings.TrimSpace(strings.Trim(strings.Join(strings.Fields(s), " "), "-. "))
	if s == "" {
		s = full
	}
	return s, no
}

func letters(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, strings.ReplaceAll(library.NFC(s), "中", "중"))
}

// alike 는 두 곡 이름이 얼마나 같은지다. 3 같음, 2 한쪽이 다른 쪽에 들어 있음, 1 낱말이 모두 들어 있음
func alike(file, song string) int {
	a, b := letters(file), letters(song)
	la, lb := len([]rune(a)), len([]rune(b))
	switch {
	case la < 2 || lb < 2:
		if a != "" && a == b {
			return 3
		}
		return 0
	case a == b:
		return 3
	case strings.Contains(a, b) || strings.Contains(b, a):
		return 2
	}
	words := strings.Fields(strings.ReplaceAll(library.NFC(file), "中", " "))
	for _, w := range words {
		if w = letters(w); w == "" || !strings.Contains(b, w) {
			return 0
		}
	}
	if len(words) < 2 {
		return 0
	}
	return 1
}

type lessonRow struct {
	id, title, song string
	no              *int
	pieces          []pieceRow
}
type pieceRow struct{ id, title string }

func xmlTitles(b []byte) (list []string, measures int) {
	var doc struct {
		Movement string `xml:"movement-title"`
		Parts    []struct {
			Measures []struct{} `xml:"measure"`
		} `xml:"part"`
	}
	if xml.Unmarshal(b, &doc) != nil || len(doc.Parts) == 0 {
		return nil, 0
	}
	if t := strings.TrimSpace(doc.Movement); t != "" {
		list = append(list, t, reParen.ReplaceAllString(t, " "))
		for _, m := range reParen.FindAllString(t, -1) {
			list = append(list, strings.Trim(m, "()[]（）"))
		}
	}
	return list, len(doc.Parts[0].Measures)
}

var errDry = errors.New("dry run")

// ImportLessonScores 는 apply 가 아니면 끝까지 해 본 뒤 모두 되돌려, 미리보기와 실제 결과가 같다.
func (d *DB) ImportLessonScores(ctx context.Context, userID, courseID string, files []LessonFile, choices []LessonChoice, apply bool) ([]*LessonScore, error) {
	files, err := UnpackLessonFiles(files)
	if err != nil {
		return nil, err
	}
	chosen := map[string]LessonChoice{}
	for _, c := range choices {
		chosen[library.NFC(c.Name)] = c
	}
	out := []*LessonScore{}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		lessons, err := lessonRows(ctx, tx, userID, courseID)
		if err != nil {
			return err
		}
		for _, f := range files {
			c, has := chosen[f.Name]
			var pick *LessonChoice
			if has {
				pick = &c
			}
			r, err := d.importLessonScore(ctx, tx, userID, courseID, f, pick, lessons)
			if err != nil {
				return fmt.Errorf("%s: %w", f.Name, err)
			}
			out = append(out, r)
		}
		if !apply {
			return errDry
		}
		return nil
	})
	if err != nil && !errors.Is(err, errDry) {
		return nil, err
	}
	return out, nil
}

func lessonRows(ctx context.Context, tx *sql.Tx, userID, courseID string) ([]*lessonRow, error) {
	list, err := queryAll(ctx, tx, func(r *sql.Rows) (*lessonRow, error) {
		l := &lessonRow{}
		return l, r.Scan(&l.id, &l.title, &l.song, &l.no)
	}, `SELECT l.id, l.title, l.song_title, l.lesson_no FROM lessons l JOIN courses c ON c.id = l.course_id
	     WHERE l.enabled = 1 AND c.enabled = 1 AND (?1 = '' OR l.course_id = ?1) ORDER BY c.sort_order, l.sort_order, l.sort_key`, courseID)
	if err != nil {
		return nil, err
	}
	for _, l := range list {
		if l.pieces, err = queryAll(ctx, tx, func(r *sql.Rows) (p pieceRow, err error) { return p, r.Scan(&p.id, &p.title) },
			`SELECT DISTINCT p.id, p.title FROM lesson_score_links k JOIN pieces p ON p.id = k.piece_id
			  WHERE k.lesson_id = ?1 AND p.trashed_at IS NULL AND (k.user_id IS NULL OR k.user_id = ?2) AND (p.owner_id IS NULL OR p.owner_id = ?2) ORDER BY p.owner_id IS NOT NULL, p.sort_order`, l.id, userID); err != nil {
			return nil, err
		}
	}
	return list, nil
}

func best(names []string, song string) (n int) {
	for _, s := range names {
		n = max(n, alike(s, song))
	}
	return n
}

func (d *DB) importLessonScore(ctx context.Context, tx *sql.Tx, userID, courseID string, f LessonFile, pick *LessonChoice, lessons []*lessonRow) (*LessonScore, error) {
	title, no := scoreTitle(f.Name)
	r := &LessonScore{Name: f.Name, Title: title, LessonIDs: []string{}}
	fail := func(msg string) (*LessonScore, error) { r.State, r.Error = "error", msg; return r, nil }
	raw, err := musicxml.Extract(f.Data)
	if err == nil {
		raw, err = musicxml.Normalize(raw)
	}
	if err != nil {
		return fail(err.Error())
	}
	names, measures := xmlTitles(raw)
	if measures == 0 {
		return fail("마디가 없는 악보입니다")
	}
	names = append([]string{title}, names...)
	r.Measures = measures

	// 1. 강의를 고른다. 화면에서 고른 것이 먼저고, 그다음은 파일 이름의 강 번호, 곡 이름 차례다
	var hit []*lessonRow
	if pick != nil {
		for _, id := range pick.LessonIDs {
			i := -1
			for k, l := range lessons {
				if l.id == id {
					i = k
				}
			}
			if i < 0 {
				return fail("고른 강의를 찾을 수 없습니다")
			}
			hit = append(hit, lessons[i])
		}
	} else {
		top := 0
		for _, l := range lessons {
			n := max(best(names, l.song), best(names, l.title))
			for _, p := range l.pieces {
				n = max(n, best(names, p.title))
			}
			if no > 0 && l.no != nil && *l.no == no && courseID != "" {
				n += 10
			}
			if n > top {
				top, hit = n, nil
			}
			if n == top && n > 0 {
				hit = append(hit, l)
			}
		}
	}
	for _, l := range hit {
		r.LessonIDs = append(r.LessonIDs, l.id)
	}

	// 2. 그 강의의 곡 가운데 이름이 가장 비슷한 곡에 넣는다. 곡이 없으면 내 곡을 만든다
	score := -1
	for _, l := range hit {
		for _, p := range l.pieces {
			if n := best(names, p.title); n > score {
				score, r.PieceID, r.PieceTitle = n, p.id, p.title
			}
		}
	}
	if pick != nil && pick.Skip {
		r.State = "skip"
		return r, nil
	}
	if len(hit) == 0 {
		r.State = "unmatched"
		return r, nil
	}
	now := d.now()
	if r.PieceID == "" {
		r.PieceTitle = title
		err := tx.QueryRowContext(ctx, `SELECT id FROM pieces WHERE owner_id = ? AND title = ? AND trashed_at IS NULL LIMIT 1`, userID, title).Scan(&r.PieceID)
		if err == sql.ErrNoRows {
			r.PieceID = newID()
			_, err = tx.ExecContext(ctx, `INSERT INTO pieces (id, owner_id, title, edited, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`, r.PieceID, userID, title, now, now)
		}
		if err != nil {
			return nil, err
		}
	}

	// 3. 같은 곡에 같은 이름으로 넣은 악보가 있으면 새 판으로 더한다
	key := "lesson-xml/" + userID + "/" + r.PieceID + "/" + letters(title)
	err = tx.QueryRowContext(ctx, `SELECT id FROM scores WHERE source_key = ?`, key).Scan(&r.ScoreID)
	r.State = "new"
	switch {
	case err == sql.ErrNoRows:
		r.ScoreID = newID()
		if _, err := tx.ExecContext(ctx, `INSERT INTO scores (id, piece_id, owner_id, source_key, title, edition, format, notation, edited, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'performance', 'musicxml', 'staff', 1, 400, ?, ?)`,
			r.ScoreID, r.PieceID, userID, key, title, now, now); err != nil {
			return nil, err
		}
	case err != nil:
		return nil, err
	default:
		var last []byte
		err := tx.QueryRowContext(ctx, `SELECT xml_gz FROM score_versions WHERE score_id = ? AND owner_id = ? AND origin = 'import' ORDER BY no DESC LIMIT 1`, r.ScoreID, userID).Scan(&last)
		if err != nil && err != sql.ErrNoRows {
			return nil, err
		}
		r.State = "replace"
		if old, err := unpack(last); err == nil && bytes.Equal(old, raw) {
			r.State = "same"
		}
		if _, err := tx.ExecContext(ctx, `UPDATE scores SET trashed_at = NULL, updated_at = ? WHERE id = ?`, now, r.ScoreID); err != nil {
			return nil, err
		}
		if err := tx.QueryRowContext(ctx, `SELECT id FROM score_versions WHERE score_id = ? AND owner_id = ? AND is_current = 1`, r.ScoreID, userID).Scan(&r.Previous); err != nil && err != sql.ErrNoRows {
			return nil, err
		}
	}
	if r.State != "same" {
		v, _, err := d.addVersion(ctx, tx, userID, r.ScoreID, VersionInput{XML: raw, Origin: "import", Label: "강의별 악보", Reviewed: true, Current: true})
		if err != nil {
			return nil, err
		}
		r.VersionID = v.ID
	}
	for _, l := range hit {
		if _, err := tx.ExecContext(ctx, `INSERT INTO lesson_score_links (id, user_id, lesson_id, piece_id, score_id, created_at, updated_at)
			SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6 WHERE NOT EXISTS (SELECT 1 FROM lesson_score_links WHERE user_id = ?2 AND lesson_id = ?3 AND score_id = ?5 AND start_ms IS NULL)`,
			newID(), userID, l.id, r.PieceID, r.ScoreID, now); err != nil {
			return nil, err
		}
	}
	return r, nil
}

// OwnerUser 는 소유자의 누니 ID 로 앱 안의 사용자를 찾는다. 한 번도 로그인하지 않았으면 없다.
func (d *DB) OwnerUser(ctx context.Context, subject string) (id string, err error) {
	err = d.QueryRowContext(ctx, `SELECT id FROM users WHERE subject = ? ORDER BY last_login_at DESC LIMIT 1`, subject).Scan(&id)
	if err == sql.ErrNoRows {
		err = errors.New("소유자가 아직 한 번도 로그인하지 않았습니다")
	}
	return id, err
}

// CourseByTitle 은 과정 이름으로 ID 를 찾는다.
func (d *DB) CourseByTitle(ctx context.Context, title string) (id string, err error) {
	err = d.QueryRowContext(ctx, `SELECT id FROM courses WHERE title = ? AND enabled = 1`, library.NFC(title)).Scan(&id)
	if err == sql.ErrNoRows {
		err = fmt.Errorf("과정을 찾을 수 없습니다: %s", title)
	}
	return id, err
}

// LessonLabels 는 강의 ID 를 화면에 찍을 이름으로 바꾼다.
func (d *DB) LessonLabels(ctx context.Context) (map[string]string, error) {
	out := map[string]string{}
	_, err := queryAll(ctx, d, func(r *sql.Rows) (struct{}, error) {
		var id, title string
		var no *int
		err := r.Scan(&id, &title, &no)
		if out[id] = title; no != nil {
			out[id] = fmt.Sprintf("%d강", *no)
		}
		return struct{}{}, err
	}, `SELECT id, title, lesson_no FROM lessons`)
	return out, err
}
