package store

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"strings"
	"testing"

	"golang.org/x/text/encoding/korean"

	"github.com/knhanul/haegum/internal/library"
)

func TestScoreTitle(t *testing.T) {
	for in, want := range map[string]string{
		"05_3주차3교시_My_Heart_Will_Go_On.musicxml": "My Heart Will Go On/0",
		"16_9주차_천년만세_계면가락도드리.musicxml":           "천년만세 계면가락도드리/0",
		"고급 18강 축배의 노래.xml":                      "고급 축배의 노래/18",
		"18강_축배의_노래.mxl":                         "축배의 노래/18",
		"7강.musicxml":                            "7강/7",
		"10월의 어느 멋진 날에.musicxml":                 "10월의 어느 멋진 날에/0",
	} {
		title, no := scoreTitle(in)
		if got := fmt.Sprintf("%s/%d", title, no); got != want {
			t.Errorf("%s: %q, want %q", in, got, want)
		}
	}
	for _, c := range []struct {
		a, b string
		n    int
	}{{"천년만세 계면가락도드리", "천년만세 중 계면가락도드리", 1}, {"천년만세 中 계면가락도드리", "천년만세 중 계면가락도드리", 3}, {"천년만세 양청도드리", "천년만세 중 계면가락도드리", 0}, {"moon river", "Moon River", 3}, {"비", "비익련리", 0}} {
		if n := alike(c.a, c.b); n != c.n {
			t.Error(c.a, c.b, n)
		}
	}
}

func lessonXML(title string, notes int) string {
	n := strings.Repeat(`<note><pitch><step>A</step><octave>4</octave></pitch><duration>4</duration></note>`, notes)
	return `<?xml version="1.0"?><score-partwise version="3.1"><movement-title>` + title + `</movement-title><part-list><score-part id="P1"><part-name>해금</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>` + n + `</measure></part></score-partwise>`
}

func zipOf(t *testing.T, files map[string]string, cp949 bool) []byte {
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	for name, body := range files {
		h := &zip.FileHeader{Name: name, Method: zip.Deflate}
		if cp949 {
			h.Name, _ = korean.EUCKR.NewEncoder().String(name)
			h.NonUTF8 = true
		}
		w, err := z.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(body))
	}
	z.Close()
	return b.Bytes()
}

func TestImportLessonScores(t *testing.T) {
	ctx := context.Background()
	d, user, _ := seeded(t)
	id, _ := d.StartScan(ctx)
	files := []library.File{{Path: "중급/중급1강.mp4", Kind: "video", Size: 1, MtimeMS: 1}}
	for _, n := range []int{2, 21, 22, 23} {
		files = append(files, library.File{Path: fmt.Sprintf("중급/중급%d강.mp4", n), Kind: "video", Size: int64(n), MtimeMS: 1})
	}
	if err := d.FinishScan(ctx, id, files); err != nil {
		t.Fatal(err)
	}
	if _, err := d.ApplyScan(ctx, id, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := d.ExecContext(ctx, `UPDATE lessons SET song_title = CASE lesson_no WHEN 1 THEN 'Moon River' WHEN 2 THEN 'Nella Fantasia' ELSE '천년만세 중 계면가락도드리' END`); err != nil {
		t.Fatal(err)
	}
	if err := d.SyncPieces(ctx); err != nil {
		t.Fatal(err)
	}
	course, err := d.CourseByTitle(ctx, "중급")
	if err != nil {
		t.Fatal(err)
	}
	count := func(q string) (n int) {
		if err := d.QueryRowContext(ctx, q).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	pack := []LessonFile{{Name: "악보.zip", Data: zipOf(t, map[string]string{
		"묶음/01_1주차2교시_Nella_Fantasia.musicxml": lessonXML("Nella Fantasia", 4), "묶음/16_9주차_천년만세_계면가락도드리.musicxml": lessonXML("천년만세 中 계면가락도드리", 4),
		"묶음/모르는_곡.musicxml": lessonXML("모르는 곡", 4), "묶음/깨짐.musicxml": "<html/>", "묶음/읽어보기.txt": "x",
	}, true)}}

	// 미리보기는 아무것도 남기지 않는다
	rows, err := d.ImportLessonScores(ctx, user, course, pack, nil, false)
	if err != nil {
		t.Fatal(err)
	}
	by := func(rows []*LessonScore, part string) *LessonScore {
		for _, r := range rows {
			if strings.Contains(r.Name, part) {
				return r
			}
		}
		t.Fatalf("%s 이(가) 없음", part)
		return nil
	}
	if len(rows) != 4 || count(`SELECT count(*) FROM scores WHERE owner_id IS NOT NULL`) != 0 {
		t.Fatal("미리보기", len(rows))
	}
	if r := by(rows, "계면"); r.State != "new" || len(r.LessonIDs) != 3 || r.PieceTitle != "천년만세 중 계면가락도드리" {
		t.Error("세 강의가 함께 쓰는 곡", *r)
	}
	if by(rows, "모르는").State != "unmatched" || by(rows, "깨짐").State != "error" {
		t.Error("찾지 못한 파일과 깨진 파일", *by(rows, "모르는"), *by(rows, "깨짐"))
	}

	// 못 찾은 파일은 강의를 골라 넣고, 다시 넣어도 늘지 않는다
	first := by(rows, "Nella").LessonIDs[0]
	pick := []LessonChoice{{Name: "모르는_곡.musicxml", LessonIDs: []string{first}}, {Name: "깨짐.musicxml", Skip: true}}
	for i := range 2 {
		if rows, err = d.ImportLessonScores(ctx, user, course, pack, pick, true); err != nil {
			t.Fatal(err)
		}
		if want := []string{"new", "same"}[i]; by(rows, "Nella").State != want || by(rows, "모르는").State != want {
			t.Error(i, *by(rows, "Nella"), *by(rows, "모르는"))
		}
	}
	if n, l := count(`SELECT count(*) FROM scores WHERE owner_id IS NOT NULL`), count(`SELECT count(*) FROM lesson_score_links WHERE user_id IS NOT NULL`); n != 3 || l != 5 {
		t.Error("악보와 연결", n, l)
	}

	// 고친 파일은 같은 악보의 새 판이 되고, 쪽표를 다시 맞춰도 남는다
	fixed := []LessonFile{{Name: "Nella Fantasia.musicxml", Data: []byte(lessonXML("Nella Fantasia", 3))}}
	rows, err = d.ImportLessonScores(ctx, user, course, fixed, nil, true)
	if err != nil || rows[0].State != "replace" || rows[0].Previous == "" || rows[0].VersionID == rows[0].Previous {
		t.Fatal(err, *rows[0])
	}
	if err := d.SyncPieces(ctx); err != nil {
		t.Fatal(err)
	}
	links, err := d.LessonLinks(ctx, user, first)
	own := 0
	for _, l := range links {
		if l.Own && l.ScoreID != nil {
			own++
		}
	}
	if err != nil || own != 2 {
		t.Error(err, own)
	}
	if v, err := d.Versions(ctx, user, rows[0].ScoreID); err != nil || len(v) != 2 || !v[0].Current {
		t.Error("새 판", v, err)
	}
	// 다른 사람에게는 보이지 않는다
	if l, _ := d.LessonLinks(ctx, "someone", first); len(l) != 1 {
		t.Error("남의 연결이 보임", len(l))
	}
}
