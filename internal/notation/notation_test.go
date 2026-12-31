package notation_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/knhanul/haegum/internal/musicxml"
	"github.com/knhanul/haegum/internal/notation"
	"github.com/knhanul/haegum/internal/scoretest"
)

func mscx(t *testing.T, s scoretest.Score) *notation.Doc {
	t.Helper()
	b, err := notation.MSCX(s.MSCZ())
	if err != nil {
		t.Fatal(err)
	}
	d, err := notation.ParseMSCX(b)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func TestSampleShape(t *testing.T) {
	d := mscx(t, scoretest.Sample())
	a := notation.Analyze(d)
	if a.Measures != 87 || a.Meters[0].Text != "4/4" || a.Tempos[0].Value != 70 || a.Keys[0].Value != 2 {
		t.Fatalf("머리 정보 %+v", a)
	}
	v := a.Parts[0]
	if v.Notes != 314 || notation.Name(v.Low) != "B3" || notation.Name(v.High) != "A5" {
		t.Fatalf("선율 %+v", v)
	}
	if a.Melody != 0 || len(a.Accomp) != 1 || a.Accomp[0] != 1 || !a.Parts[2].Hidden || a.Parts[2].Duplicate != 1 || a.Parts[4].Duplicate != 1 {
		t.Fatalf("파트 %+v %v", a.Parts, a.Accomp)
	}
	if a.Lines[0].Hint != "symbol" || a.Lines[0].Count != 314 || a.Lines[1].Hint != "lyric" || a.Lines[1].Count != 293 {
		t.Fatalf("줄 %+v", a.Lines)
	}
	if a.Tonic == nil {
		t.Fatal("으뜸음을 짐작하지 못함")
	}
}

func TestLineShapes(t *testing.T) {
	a := notation.Analyze(mscx(t, scoretest.Make(1, "가", scoretest.Options{Marks: true, Lyrics: true})))
	b := notation.Analyze(mscx(t, scoretest.Make(2, "나", scoretest.Options{Marks: true, Lyrics: true, Swap: true})))
	// 줄 순서가 바뀌어도 같은 유형으로 묶이고, 노랫말과 섞이지 않는다
	if a.Lines[0].Hint != "symbol" || b.Lines[1].Hint != "symbol" || a.Lines[1].Shape != b.Lines[0].Shape || a.Lines[0].Shape == a.Lines[1].Shape {
		t.Fatalf("%+v\n%+v", a.Lines, b.Lines)
	}
	for raw, want := range map[string]string{"2↑": "숫자+화살표", "④": "원숫자", "4": "숫자", "ㅡ": "긴줄", "사": "한글"} {
		if got := notation.Class(raw); got != want {
			t.Errorf("%s: %s", raw, got)
		}
	}
}

func TestPrintIgnoresKey(t *testing.T) {
	s := scoretest.Make(3, "가", scoretest.Options{Marks: true})
	p := notation.Analyze(mscx(t, s)).Print
	for _, b := range s.Parts[0].Bars {
		for i := range b {
			if b[i].Pitch >= 0 {
				b[i].Pitch -= 12
			}
		}
	}
	if q := notation.Analyze(mscx(t, s)).Print; p == "" || p != q {
		t.Fatal("한 옥타브 내린 사본의 지문이 다름")
	}
	if q := notation.Analyze(mscx(t, scoretest.Make(4, "가", scoretest.Options{}))).Print; p == q {
		t.Fatal("다른 곡의 지문이 같음")
	}
}

func TestRejects(t *testing.T) {
	big := make([]byte, 100<<20)
	for name, b := range map[string][]byte{
		"폭탄": scoretest.Zip(map[string][]byte{"a.mscx": big}), "경로": scoretest.Zip(map[string][]byte{"../a.mscx": []byte("<museScore/>")}),
		"빈": scoretest.Zip(map[string][]byte{"a.txt": nil}), "글": []byte("hello")} {
		if _, err := notation.MSCX(b); err == nil {
			t.Error(name, "을 받아들임")
		}
	}
	if _, err := notation.ParseMSCX([]byte(`<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><museScore version="3"/>`)); err == nil {
		t.Error("외부 엔티티를 받아들임")
	}
}

// 실제 MuseScore 로 바꾼 결과와 한 음씩 견준다. MSCORE_BIN 이 있을 때만 돈다.
func TestRealConversion(t *testing.T) {
	bin := os.Getenv("MSCORE_BIN")
	if bin == "" {
		t.Skip("MSCORE_BIN 없음")
	}
	for name, s := range map[string]scoretest.Score{"표본": scoretest.Sample(), "운지": scoretest.Make(9, "운지", scoretest.Options{Fing: true, Lyrics: true})} {
		dir := t.TempDir()
		in, out := filepath.Join(dir, "in.mscz"), filepath.Join(dir, "out.musicxml")
		os.WriteFile(in, s.MSCZ(), 0o600)
		if b, err := exec.Command(bin, "-o", out, in).CombinedOutput(); err != nil {
			t.Fatalf("%v %s", err, b)
		}
		raw, err := os.ReadFile(out)
		if err != nil {
			t.Fatal(err)
		}
		raw, err = musicxml.Normalize(raw)
		if err != nil {
			t.Fatal(err)
		}
		x, err := notation.ParseXML(raw)
		if err != nil {
			t.Fatal(err)
		}
		r, ids := notation.Compare(mscx(t, s), x)
		if !r.OK || r.Matched != r.Notes[0] || len(ids) == 0 {
			t.Fatalf("%s: %+v", name, r)
		}
		if name == "표본" && (len(r.HiddenParts) != 3 || len(r.Duplicates) != 3) {
			t.Fatalf("숨긴 파트 %v 중복 %v", r.HiddenParts, r.Duplicates)
		}
		// 하나를 지워도 뒤의 기호가 밀리지 않는다
		cut := strings.Index(string(raw), "<lyric ")
		end := strings.Index(string(raw)[cut:], "</lyric>") + cut + 8
		if name == "운지" {
			continue
		}
		y, err := notation.ParseXML([]byte(string(raw[:cut]) + string(raw[end:])))
		if err != nil {
			t.Fatal(err)
		}
		if r, _ := notation.Compare(mscx(t, s), y); r.Counts["lyric"] != 1 || len(r.Diffs) != 1 {
			t.Fatalf("한 글자만 빠져야 함: %+v", r.Counts)
		}
	}
}
