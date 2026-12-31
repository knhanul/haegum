package musicxml

import (
	"archive/zip"
	"bytes"
	"errors"
	"os"
	"strings"
	"testing"
)

const small = `<?xml version="1.0"?><!DOCTYPE score-partwise PUBLIC "x" "http://example.com/a.dtd"><score-partwise><part-list><score-part id="P1"/></part-list><part id="P1"><measure number="1"><note><rest/><duration>1</duration></note><note id="n1"><rest/><duration>1</duration></note><note id="n1"><rest/></note></measure></part></score-partwise>`

func TestNormalize(t *testing.T) {
	out, err := Normalize([]byte(small))
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if strings.Contains(s, "DOCTYPE") || !strings.Contains(s, `<measure id="m1" number="1">`) || strings.Count(s, `id="n1"`) != 1 || !strings.Contains(s, `id="n2"`) || !strings.Contains(s, `id="n3"`) {
		t.Fatal(s)
	}
	again, err := Normalize(out)
	if err != nil || !bytes.Equal(again, out) {
		t.Fatal("다시 처리하면 달라짐", err)
	}
	if raw, err := os.ReadFile("../../e2e/fixtures/practice.musicxml"); err != nil {
		t.Fatal(err)
	} else if _, err := Normalize(raw); err != nil {
		t.Fatal(err)
	}
}

func TestRejects(t *testing.T) {
	for name, c := range map[string]struct {
		src  string
		want error
	}{
		"외부 엔티티":   {`<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><score-partwise><part><measure/></part></score-partwise>`, ErrEntity},
		"다른 문서":    {`<html/>`, ErrFormat},
		"깨짐":       {`<score-partwise><part>`, ErrFormat},
		"timewise": {`<score-timewise/>`, ErrTimewise},
		"깊은 중첩":    {`<score-partwise><part>` + strings.Repeat("<a>", 100), ErrFormat},
	} {
		if _, err := Normalize([]byte(c.src)); !errors.Is(err, c.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func mxl(t *testing.T, files map[string]string) []byte {
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	for n, body := range files {
		w, err := z.Create(n)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(body))
	}
	z.Close()
	return b.Bytes()
}

func TestExtract(t *testing.T) {
	c := func(p string) string {
		return `<container><rootfiles><rootfile full-path="` + p + `"/></rootfiles></container>`
	}
	out, err := Extract(mxl(t, map[string]string{"META-INF/container.xml": c("a/score.xml"), "a/score.xml": small}))
	if err != nil || string(out) != small {
		t.Fatal(err)
	}
	if _, err := Extract(mxl(t, map[string]string{"META-INF/container.xml": c("../../etc/passwd"), "../../etc/passwd": "x"})); !errors.Is(err, ErrFormat) {
		t.Fatal(err)
	}
	if _, err := Extract(mxl(t, map[string]string{"big.xml": strings.Repeat(" ", MaxXML+10)})); !errors.Is(err, ErrTooLarge) {
		t.Fatal("팽창 제한", err)
	}
}

func TestMerge(t *testing.T) {
	p := func(m string) []byte {
		return []byte(`<score-partwise><part id="P1"><measure number="` + m + `"/></part></score-partwise>`)
	}
	out, err := Merge([][]byte{p("1"), p("2"), p("3")})
	if err != nil || strings.Count(string(out), "<measure") != 3 || strings.Count(string(out), "<part ") != 1 {
		t.Fatal(string(out), err)
	}
}

func TestRepairDivisions(t *testing.T) {
	doc := func(div, body string) string {
		return "<score-partwise><part><measure><attributes><divisions>" + div + "</divisions></attributes>" + body + "</measure></part></score-partwise>"
	}
	note := func(d, typ string) string {
		return "<note><duration>" + d + "</duration><type>" + typ + "</type></note>"
	}
	for _, c := range [][2]string{
		{doc("0", note("1", "whole")+note("1", "whole")), doc("1", note("4", "whole")+note("4", "whole"))},
		{doc("0", note("1", "half")+note("2", "whole")), doc("1", note("2", "half")+note("4", "whole"))},
		{doc("2", note("2", "quarter")), doc("2", note("2", "quarter"))},
	} {
		if got := string(RepairDivisions([]byte(c[0]))); got != c[1] {
			t.Errorf("%s\n원하는 값 %s", got, c[1])
		}
	}
}
