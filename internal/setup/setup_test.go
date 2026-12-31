package setup

import (
	"context"
	"fmt"
	"io"
	"strings"
	"testing"

	"github.com/knhanul/haegum/internal/library"
	"github.com/knhanul/haegum/internal/store"
)

func count(t *testing.T, db *store.DB, query string) (n int) {
	t.Helper()
	if err := db.QueryRow(query).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func library81() []library.File {
	files := []library.File{}
	add := func(kind, p string) {
		files = append(files, library.File{Path: p, Kind: kind, Size: int64(1000 + len(files)), MtimeMS: 1})
	}
	for n := 1; n <= 30; n++ {
		name := fmt.Sprintf("중급/중급%d강_제목.mp4", n)
		if n == 3 {
			name = "중급/중급3강_반달 연주하기.mp4"
		}
		add("video", name)
	}
	for n := 1; n <= 32; n++ {
		add("video", fmt.Sprintf("고급/고급%d강_이제 나도 어엿한 연주자!.mp4", n))
	}
	for n := 1; n <= 6; n++ {
		add("video", fmt.Sprintf("합주/[A Whole New World]%d강 연주.mp4", n))
	}
	add("document", "중급/중급교재.pdf")
	add("document", "고급/고급악보.pdf")
	return files
}

func TestRun(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	files, perf := library81(), []string{"A Whole New World 5강", "A Whole New World 6강"}

	if err := Run(ctx, db, files, []string{"A Whole New World"}, io.Discard); err == nil || count(t, db, `SELECT count(*) FROM scan_runs`) != 0 {
		t.Fatalf("여러 파일에 맞는 이름은 거부하고 아무것도 바꾸지 않아야 한다: %v", err)
	}
	if err := Run(ctx, db, files, perf, io.Discard); err != nil {
		t.Fatal(err)
	}
	for query, want := range map[string]int{
		`SELECT count(*) FROM media_files`:                                                  70,
		`SELECT count(*) FROM lessons`:                                                      68,
		`SELECT count(*) FROM lessons WHERE lesson_type = 'performance'`:                    2,
		`SELECT count(*) FROM lesson_documents`:                                             62,
		`SELECT count(*) FROM lessons WHERE title LIKE '중급3강%' AND lesson_type = 'lecture'`: 1,
	} {
		if n := count(t, db, query); n != want {
			t.Errorf("%s = %d, want %d", query, n, want)
		}
	}

	// 사용자가 고친 내용은 다시 실행해도 그대로여야 한다
	for _, q := range []string{
		`UPDATE lesson_documents SET start_page = 1, end_page = 2, score_page = 2, default_page = 1 WHERE lesson_id = (SELECT id FROM lessons WHERE title LIKE '고급20강%')`,
		`UPDATE lessons SET lesson_type = 'lecture', title = '내 제목' WHERE title LIKE '%5강 연주'`,
		`DELETE FROM lesson_documents WHERE lesson_id = (SELECT id FROM lessons WHERE title LIKE '중급7강%')`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	files[0].Size++ // 바뀐 파일은 건너뛴다
	var out strings.Builder
	if err := Run(ctx, db, files, perf, &out); err != nil {
		t.Fatal(err)
	}
	if count(t, db, `SELECT count(*) FROM lessons`) != 68 || count(t, db, `SELECT count(*) FROM lesson_documents`) != 62 || count(t, db, `SELECT count(*) FROM scan_runs`) != 1 ||
		count(t, db, `SELECT count(*) FROM lessons WHERE title = '내 제목' AND lesson_type = 'lecture'`) != 1 ||
		count(t, db, `SELECT count(*) FROM lesson_documents WHERE start_page = 1 AND end_page = 2`) != 1 {
		t.Fatalf("다시 실행한 결과가 다르다\n%s", &out)
	}
	if !strings.Contains(out.String(), "내용이 바뀐 파일") {
		t.Errorf("건너뛴 이유가 없다\n%s", &out)
	}
}
