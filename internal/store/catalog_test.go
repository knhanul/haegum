package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"

	"path/filepath"
	"testing"

	"github.com/knhanul/haegum/data"
	"github.com/knhanul/haegum/internal/library"
)

// 1.x 의 DB 를 그대로 만든 뒤 2.0 으로 열어, 기존 기록이 남고 곡 구조가 한 번만 생기는지 본다.
func TestUpgradeFromV1(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	old, err := openFile(filepath.Join(dir, DBFile))
	if err != nil {
		t.Fatal(err)
	}
	old.Exec(`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT`)
	for _, m := range []string{"0001_init.sql", "0002_session_admin.sql"} {
		b, _ := migrationFS.ReadFile("migrations/" + m)
		if _, err := old.Exec(string(b)); err != nil {
			t.Fatal(err)
		}
		old.Exec(`INSERT INTO schema_migrations VALUES (?, 1)`, m)
	}
	if err := old.Login(ctx, "https://id.example", "sub", "", false, "hash", "", "csrf", nil, 60_000); err != nil {
		t.Fatal(err)
	}
	s, _ := old.Session(ctx, "hash")
	files := []library.File{{Path: "중급/중급교재.pdf", Kind: "document", Size: 1, MtimeMS: 1}, {Path: "고급/고급악보.pdf", Kind: "document", Size: 1, MtimeMS: 1}}
	for i := 1; i <= 32; i++ {
		files = append(files, library.File{Path: fmt.Sprintf("고급/고급%d강.mp4", i), Kind: "video", Size: 1, MtimeMS: 1})
		if i <= 30 {
			files = append(files, library.File{Path: fmt.Sprintf("중급/중급%d강.mp4", i), Kind: "video", Size: 1, MtimeMS: 1})
		}
	}
	id, _ := old.StartScan(ctx)
	if err := old.FinishScan(ctx, id, files); err != nil {
		t.Fatal(err)
	}
	if _, err := old.ApplyScan(ctx, id, nil); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"intermediate", "advanced"} {
		raw, _ := data.Textbooks.ReadFile(name + "-textbook-mapping.json")
		var doc struct{ Course, Document string }
		json.Unmarshal(raw, &doc)
		rows, _ := ParseMapping("json", string(raw))
		to, err := old.MappingTarget(ctx, doc.Course, doc.Document)
		if err != nil {
			t.Fatal(err)
		}
		if _, ok, err := old.ImportMapping(ctx, to.CourseID, to.DocumentID, rows, true); !ok || err != nil {
			t.Fatal(err)
		}
	}
	lessons, _ := old.Lessons(ctx, s.UserID)
	pos, text := int64(5000), "활을 길게"
	if _, err := old.SaveProgress(ctx, s.UserID, lessons[0].ID, ProgressInput{RequestID: newID(), PositionMS: &pos}); err != nil {
		t.Fatal(err)
	}
	if _, err := old.CreateNote(ctx, s.UserID, lessons[0].ID, NoteInput{Content: &text, PositionMS: &pos}); err != nil {
		t.Fatal(err)
	}
	dump := func(d *DB) string {
		out := ""
		for _, q := range []string{"SELECT id, lesson_id, start_page, end_page, score_page FROM lesson_documents ORDER BY id", "SELECT id, lesson_id, position_ms, version, 0 FROM progress", "SELECT id, lesson_id, content, position_ms, 0 FROM notes"} {
			rows, err := queryAll(ctx, d, func(r *sql.Rows) (string, error) {
				v := make([]any, 5)
				p := []any{&v[0], &v[1], &v[2], &v[3], &v[4]}
				err := r.Scan(p...)
				return fmt.Sprint(v), err
			}, q)
			if err != nil {
				t.Fatal(err)
			}
			out += fmt.Sprint(rows)
		}
		return out
	}
	before := dump(old)
	old.Close()

	d, err := Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	if dump(d) != before {
		t.Fatal("이관하면서 기존 연결, 진도, 메모가 바뀜")
	}
	count := func(q string, args ...any) (n int) {
		t.Helper()
		if err := d.QueryRow(q, args...).Scan(&n); err != nil {
			t.Fatal(q, err)
		}
		return n
	}
	sizes := func() string {
		return fmt.Sprint(count(`SELECT count(*) FROM pieces`), count(`SELECT count(*) FROM piece_sections`), count(`SELECT count(*) FROM scores`), count(`SELECT count(*) FROM lesson_score_links`))
	}
	first := sizes()
	for q, want := range map[string]int{
		`SELECT count(DISTINCT piece_id) FROM lesson_score_links k JOIN lessons l ON l.id = k.lesson_id WHERE l.title LIKE '중급2_강%' AND l.lesson_no BETWEEN 21 AND 23`:                                            1,
		`SELECT count(*) FROM piece_sections s JOIN pieces p ON p.id = s.piece_id WHERE p.title = '지영희류 해금산조'`:                                                                                                    5,
		`SELECT count(*) FROM lesson_score_links k JOIN lessons l ON l.id = k.lesson_id JOIN courses c ON c.id = l.course_id WHERE c.title = '고급' AND l.lesson_no = 8`:                                            2,
		`SELECT count(*) FROM lesson_score_links k JOIN lessons l ON l.id = k.lesson_id JOIN courses c ON c.id = l.course_id WHERE c.title = '고급' AND l.lesson_no = 17 AND k.section_id IS NULL`:                  1,
		`SELECT count(*) FROM lessons l WHERE l.lesson_type = 'lecture' AND NOT EXISTS (SELECT 1 FROM lesson_score_links k WHERE k.lesson_id = l.id)`:                                                             0,
		`SELECT start_page FROM scores s JOIN pieces p ON p.id = s.piece_id WHERE p.title = '반달' AND s.edition = 'fingered'`:                                                                                      8,
		`SELECT count(*) FROM piece_sections s JOIN pieces p ON p.id = s.piece_id WHERE p.title = '정간보 연습곡 1~6'`:                                                                                                  6,
		`SELECT count(*) FROM scores s JOIN piece_sections x ON x.id = s.section_id JOIN pieces p ON p.id = s.piece_id WHERE p.title = '지영희류 해금산조' AND x.title = '굿거리' AND s.start_page = 19 AND s.end_page = 21`: 1,
	} {
		if n := count(q); n != want {
			t.Errorf("%s = %d, want %d", q, n, want)
		}
	}
	// 사용자가 고친 이름과 만든 연결은 다시 맞춰도 남는다
	var piece string
	d.QueryRow(`SELECT id FROM pieces WHERE title = '반달'`).Scan(&piece)
	title := "반달 (내 이름)"
	if err := d.UpdatePiece(ctx, s.UserID, piece, PieceInput{Title: &title}); err != nil {
		t.Fatal(err)
	}
	a, b := int64(1000), int64(9000)
	if _, err := d.SaveLink(ctx, s.UserID, "", LinkInput{LessonID: lessons[0].ID, PieceID: piece, StartMS: &a, EndMS: &b}); err != nil {
		t.Fatal(err)
	}
	d.Close()
	if d, err = Open(ctx, dir); err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if count(`SELECT count(*) FROM pieces WHERE title = ?`, title) != 1 || count(`SELECT count(*) FROM lesson_score_links WHERE user_id IS NOT NULL`) != 1 {
		t.Fatal("고친 내용이 사라짐")
	}
	if got := sizes(); got[:len(got)-3] != first[:len(first)-3] {
		t.Fatal("다시 열 때 늘어남", first, got)
	}

}

// 낱장 PDF 는 이름이 정확히 같은 교재 곡에만 이어지고, 같은 강의의 겹친 연결은 하나로 보인다.
func TestAttachSheet(t *testing.T) {
	ctx := context.Background()
	d, err := Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if err := d.Login(ctx, "https://id.example", "sub", "", false, "hash", "", "csrf", nil, 60_000); err != nil {
		t.Fatal(err)
	}
	s, _ := d.Session(ctx, "hash")
	id, _ := d.StartScan(ctx)
	d.FinishScan(ctx, id, []library.File{{Path: "연주/거위의꿈.pdf", Kind: "document", Size: 1, MtimeMS: 1}, {Path: "연주/거위의꿈 2.pdf", Kind: "document", Size: 1, MtimeMS: 1}, {Path: "연주/거위의 꿈.mp4", Kind: "video", Size: 1, MtimeMS: 1}})
	if _, err := d.ApplyScan(ctx, id, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := d.Exec(`UPDATE lessons SET song_title = '거위의 꿈'`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := d.SyncPieces(ctx); err != nil {
			t.Fatal(err)
		}
	}
	list, err := d.Pieces(ctx, s.UserID, false)
	if err != nil || len(list) != 1 || list[0].ScoreCount != 1 || list[0].Instruments != "haegum" {
		t.Fatalf("%v %+v", err, list)
	}
	p, err := d.Piece(ctx, s.UserID, list[0].ID)
	if err != nil || p.Scores[0].DocumentID == nil || len(p.Links) != 1 || p.Links[0].Own {
		t.Fatalf("%v %+v", err, p)
	}
	if _, err := d.SaveLink(ctx, s.UserID, "", LinkInput{LessonID: p.Links[0].LessonID, PieceID: p.ID, ScoreID: &p.Scores[0].ID}); err != nil {
		t.Fatal(err)
	}
	if p, _ = d.Piece(ctx, s.UserID, p.ID); len(p.Links) != 1 || !p.Links[0].Own || p.Links[0].ScoreID == nil {
		t.Fatalf("겹친 연결 %+v", p.Links)
	}
}
