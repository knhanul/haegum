package scoretest

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"html"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// XML 은 같은 악보를 MusicXML 로 적는다. 숨긴 파트도 MuseScore 처럼 print-object="no" 로 남긴다.
func (s Score) XML() []byte {
	var b strings.Builder
	w := func(f string, a ...any) { fmt.Fprintf(&b, f+"\n", a...) }
	e := html.EscapeString
	beats := s.Beats
	if beats == 0 {
		beats = 4
	}
	w(`<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><work><work-title>%s</work-title></work><identification><creator type="composer">%s</creator></identification><part-list>`, e(s.Title), e(s.Composer))
	for i, p := range s.Parts {
		hide := ""
		if p.Hidden {
			hide = ` print-object="no"`
		}
		w(`<score-part id="P%d"><part-name%s>%s</part-name><score-instrument id="P%d-I1"><instrument-name>%s</instrument-name></score-instrument><midi-instrument id="P%d-I1"><midi-channel>%d</midi-channel><midi-program>%d</midi-program></midi-instrument></score-part>`, i+1, hide, e(p.Name), i+1, e(p.Name), i+1, i+1, p.Program+1)
	}
	w(`</part-list>`)
	pitch := func(midi int) string {
		t := tpc(midi, s.Fifths)
		step := []string{"F", "C", "G", "D", "A", "E", "B"}[(t-13+70)%7]
		alter := (t - 13) / 7
		if t < 13 {
			alter = -1
		}
		base := map[string]int{"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[step]
		a := ""
		if alter != 0 {
			a = fmt.Sprintf("<alter>%d</alter>", alter)
		}
		return fmt.Sprintf("<pitch><step>%s</step>%s<octave>%d</octave></pitch>", step, a, (midi-alter-base)/12-1)
	}
	for i, p := range s.Parts {
		w(`<part id="P%d">`, i+1)
		tied := false
		for m, bar := range p.Bars {
			w(`<measure number="%d">`, m+1)
			if m == 0 {
				clef := `<sign>G</sign><line>2</line>`
				if p.Clef == "F" {
					clef = `<sign>F</sign><line>4</line>`
				}
				w(`<attributes><divisions>4</divisions><key><fifths>%d</fifths></key><time><beats>%d</beats><beat-type>4</beat-type></time><clef>%s</clef></attributes>`, s.Fifths, beats, clef)
			}
			if bpm := s.TempoAt[m]; i == 0 && (bpm > 0 || m == 0 && s.Tempo > 0) {
				if m == 0 {
					bpm = s.Tempo
				}
				w(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>%g</per-minute></metronome></direction-type><sound tempo="%g"/></direction>`, bpm, bpm)
			}
			for _, n := range bar {
				t, dots := duration(n.Len)
				typ := "<voice>1</voice><type>" + t + "</type>" + strings.Repeat("<dot/>", dots)
				if n.Pitch < 0 {
					w(`<note><rest/><duration>%d</duration>%s</note>`, n.Len, typ)
					continue
				}
				if n.Grace > 0 {
					w(`<note><grace slash="yes"/>%s<voice>1</voice><type>eighth</type></note>`, pitch(n.Grace))
				}
				tie, tied2, ly := "", "", ""
				if tied {
					tie, tied2 = `<tie type="stop"/>`, `<tied type="stop"/>`
				}
				if n.Tie {
					tie, tied2 = tie+`<tie type="start"/>`, tied2+`<tied type="start"/>`
				}
				for li, txt := range n.Text {
					if txt != "" {
						ly += fmt.Sprintf(`<lyric number="%d"><syllabic>single</syllabic><text>%s</text></lyric>`, li+1, e(txt))
					}
				}
				not := tied2
				if n.Fing != "" {
					not += `<technical><fingering>` + e(n.Fing) + `</fingering></technical>`
				}
				if not != "" {
					not = "<notations>" + not + "</notations>"
				}
				w(`<note>%s<duration>%d</duration>%s%s%s%s</note>`, pitch(n.Pitch), n.Len, tie, typ, not, ly)
				for _, up := range p.Chord {
					w(`<note><chord/>%s<duration>%d</duration>%s</note>`, pitch(n.Pitch+up), n.Len, typ)
				}
				tied = n.Tie
			}
			w(`</measure>`)
		}
		w(`</part>`)
	}
	w(`</score-partwise>`)
	return []byte(b.String())
}

const fakeEntry = "converted.musicxml"

// Paired 는 변환 결과를 함께 담은 MSCZ 다. 실제 변환기가 없는 곳에서 FakeEngine 이 꺼내 쓴다.
func (s Score) Paired() []byte {
	return Zip(map[string][]byte{"META-INF/container.xml": []byte(`<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="score.mscx"/></rootfiles></container>`), "score.mscx": s.MSCX(), fakeEntry: s.XML()})
}

// FakeEngine 은 시험에서 변환기 자리를 대신한다: --version, -o 출력 입력.
func FakeEngine(args []string) error {
	if len(args) == 1 {
		fmt.Println("MuseScore 0.0.1")
		return nil
	}
	if len(args) > 2 && args[0] == "-r" {
		args = args[2:]
	}
	if len(args) != 3 {
		return errors.New("bad arguments")
	}
	out, in := args[1], args[2]
	b, err := os.ReadFile(in)
	if err != nil {
		return err
	}
	if filepath.Ext(in) == ".mscz" {
		z, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
		if err != nil {
			return err
		}
		f, err := z.Open(fakeEntry)
		if err != nil {
			return err
		}
		if b, err = io.ReadAll(f); err != nil {
			return err
		}
	}
	switch filepath.Ext(out) {
	case ".mscz":
		b = Zip(map[string][]byte{fakeEntry: b})
	case ".pdf":
		b = []byte("%PDF-1.4\n% fake\n")
	}
	return os.WriteFile(out, b, 0o600)
}
