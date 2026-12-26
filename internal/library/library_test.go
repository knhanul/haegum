package library

import (
	"sort"
	"strings"
	"testing"

	"golang.org/x/text/unicode/norm"
)

func TestNaturalOrder(t *testing.T) {
	l := []string{"중급10강", "중급2강", norm.NFD.String("중급1강"), "중급30강", "중급11강"}
	sort.Slice(l, func(i, j int) bool { return NaturalKey(l[i]) < NaturalKey(l[j]) })
	if got := NFC(strings.Join(l, ",")); got != "중급1강,중급2강,중급10강,중급11강,중급30강" {
		t.Error(got)
	}
}

func TestSuggest(t *testing.T) {
	n := func(p *int) int {
		if p == nil {
			return 0
		}
		return *p
	}
	for _, c := range []struct {
		path, course, kind, song string
		no, part                 int
		review                   bool
	}{
		{"중급/중급1강.mp4", "중급", "lecture", "", 1, 0, false},
		{norm.NFD.String("중급/중급10강.mp4"), "중급", "lecture", "", 10, 0, false},
		{"고급1강.mp4", "고급", "lecture", "", 1, 0, false},
		{"합주/[A Whole New World]4강 2파트 악보 리딩 및 총정리.mp4", "합주", "lecture", "A Whole New World", 4, 2, false},
		{"중급/연주영상/반달.mp4", "중급", "performance", "", 0, 0, false},
		{"중급/중급 3강 연주.mp4", "중급", "lecture", "", 3, 0, true},
		{"중급/반달 연주.mp4", "중급", "performance", "", 0, 0, true},
		{"인사.mp4", "기타", "lecture", "", 0, 0, true},
	} {
		s, reasons := Suggest(c.path)
		if s.CourseTitle != c.course || s.Type != c.kind || s.SongTitle != c.song || n(s.LessonNo) != c.no || n(s.PartNo) != c.part || (len(reasons) > 0) != c.review {
			t.Errorf("%s → %+v no=%d part=%d %v", c.path, s, n(s.LessonNo), n(s.PartNo), reasons)
		}
	}
}

func TestDiffNeverMergesBySizeAlone(t *testing.T) {
	known := []Known{{File: File{"a/옛이름.mp4", "video", 100, 1}, ID: "m1"}}
	items, c := Diff([]File{{"a/1강.mp4", "video", 100, 1}, {"b/1강.mp4", "video", 100, 1}}, known)
	if c.New != 2 || c.Missing != 1 || c.Duplicate != 2 {
		t.Fatalf("%+v", c)
	}
	for _, it := range items {
		if it.Change == New && (it.Default != "skip" || len(it.Relink) != 1 || it.Relink[0].Reason != "크기만 같음") {
			t.Errorf("%+v", it)
		}
	}
}
