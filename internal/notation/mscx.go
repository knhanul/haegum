package notation

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"math"
	"path"
	"strconv"
	"strings"
)

const (
	maxZipTotal   = 96 << 20
	maxZipEntries = 400
)

// IsMSCX 는 압축하지 않은 MuseScore 악보인지 앞부분으로 본다.
func IsMSCX(b []byte) bool { return bytes.Contains(b[:min(len(b), 1024)], []byte("<museScore")) }

// MSCX 는 MSCZ 에서 악보 본문을 꺼낸다. MSCX 는 그대로 돌려준다. 압축 폭탄과 이상한 경로를 막는다.
func MSCX(b []byte) ([]byte, error) {
	if !bytes.HasPrefix(b, []byte("PK\x03\x04")) {
		if IsMSCX(b) {
			return b, nil
		}
		return nil, ErrFormat
	}
	z, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil || len(z.File) > maxZipEntries {
		return nil, ErrFormat
	}
	total := uint64(0)
	var hit *zip.File
	for _, f := range z.File {
		if strings.Contains(f.Name, "..") || path.IsAbs(f.Name) || strings.Contains(f.Name, `\`) {
			return nil, ErrFormat
		}
		if total += f.UncompressedSize64; total > maxZipTotal {
			return nil, fmt.Errorf("압축을 풀면 %dMB 가 넘어 열지 않았습니다", maxZipTotal>>20)
		}
		// 맨 위 악보만 읽는다. MuseScore 4 는 파트보를 Excerpts 폴더에 따로 넣는다
		if strings.EqualFold(path.Ext(f.Name), ".mscx") && !strings.HasPrefix(f.Name, "Excerpts/") && hit == nil {
			hit = f
		}
	}
	if hit == nil {
		return nil, ErrFormat
	}
	r, err := hit.Open()
	if err != nil {
		return nil, ErrFormat
	}
	defer r.Close()
	out, err := io.ReadAll(io.LimitReader(r, maxDoc+1))
	if err != nil || len(out) > maxDoc {
		return nil, ErrFormat
	}
	return out, nil
}

// MSCVersion 은 파일을 만든 MuseScore 버전이다.
func MSCVersion(b []byte) string {
	s := string(b[:min(len(b), 4096)])
	if _, rest, ok := strings.Cut(s, "<programVersion>"); ok {
		v, _, _ := strings.Cut(rest, "<")
		return strings.TrimSpace(v)
	}
	if _, rest, ok := strings.Cut(s, `<museScore version="`); ok {
		v, _, _ := strings.Cut(rest, `"`)
		return v
	}
	return ""
}

var durs = map[string]Frac{"longa": {16, 1}, "breve": {8, 1}, "whole": {4, 1}, "half": {2, 1}, "quarter": {1, 1}, "eighth": {1, 2}, "16th": {1, 4}, "32nd": {1, 8}, "64th": {1, 16}, "128th": {1, 32}, "256th": {1, 64}}

func fraction(s string) (Frac, bool) {
	a, b, ok := strings.Cut(strings.TrimSpace(s), "/")
	n, e1 := strconv.ParseInt(a, 10, 64)
	d, e2 := strconv.ParseInt(b, 10, 64)
	if !ok || e1 != nil || e2 != nil || d <= 0 || d > 1<<20 || n > 1<<20 || n < -1<<20 {
		return Frac{}, false
	}
	return F(4*n, d), true // 원본은 온음표가 1 이다
}

func hidden(n *node) bool { return n.val("visible") == "0" }

// ParseMSCX 는 MuseScore 2~4 의 본문에서 음표, 가사 줄, 운지, 보이는지 여부를 읽는다.
func ParseMSCX(b []byte) (*Doc, error) {
	root, err := parse(b)
	if err != nil {
		return nil, err
	}
	if root.name != "museScore" {
		return nil, ErrFormat
	}
	sc := root.kid("Score")
	if sc == nil {
		sc = root // 1.x
	}
	d := &Doc{Source: "mscx", Version: root.val("programVersion")}
	if d.Version == "" {
		d.Version = root.attr["version"]
	}
	for _, m := range sc.all("metaTag") {
		v := strings.TrimSpace(m.text)
		switch m.attr["name"] {
		case "workTitle":
			d.Title = v
		case "composer":
			d.Composer = v
		case "lyricist", "poet":
			if v != "" {
				d.Lyricist = v
			}
		}
	}
	type where struct{ part, staff int }
	staffOf := map[string]where{}
	serial := 0
	for i, p := range sc.all("Part") {
		in := p.kid("Instrument")
		pt := Part{Name: first(in.val("longName"), p.val("trackName"), in.val("trackName"), fmt.Sprintf("파트 %d", i+1)), Instrument: first(in.val("instrumentId"), p.val("trackName")),
			Hidden: p.val("show") == "0", Shift: in.num(0, "transposeChromatic")}
		if c := in.kid("Channel"); c != nil {
			pt.Muted = c.val("mute") == "1"
			if pr := c.kid("program"); pr != nil {
				pt.Program, _ = strconv.Atoi(pr.attr["value"])
			}
		}
		for _, s := range p.all("Staff") {
			pt.Staves++
			serial++
			id := s.attr["id"]
			if id == "" { // MuseScore 4 는 파트 안의 보표에 번호를 적지 않는다
				id = strconv.Itoa(serial)
			}
			staffOf[id] = where{i, pt.Staves}
			if c := s.val("defaultClef"); c != "" && pt.Clef == "" {
				pt.Clef = c
			}
		}
		if pt.Clef == "" {
			pt.Clef = in.val("clef")
		}
		d.Parts = append(d.Parts, pt)
	}
	for si, st := range sc.all("Staff") {
		w, ok := staffOf[first(st.attr["id"], strconv.Itoa(si+1))]
		if !ok {
			continue
		}
		if si == 0 {
			for _, box := range st.all("VBox") {
				for _, t := range box.all("Text") {
					switch strings.ToLower(first(t.val("style"), t.val("subtype"))) {
					case "title":
						if d.Title == "" {
							d.Title = t.val("text")
						}
					case "composer":
						if d.Composer == "" {
							d.Composer = t.val("text")
						}
					case "lyricist", "poet":
						if d.Lyricist == "" {
							d.Lyricist = t.val("text")
						}
					}
				}
			}
		}
		beats, unit, fifths, mi := 4, 4, 0, 0
		for _, m := range st.all("Measure") {
			if m.has("multiMeasureRest") {
				continue // 쉼표를 모아 그리려고 덧붙인 마디. 진짜 마디는 따로 있다
			}
			voices := m.all("voice")
			flat := len(voices) == 0
			if flat { // 2.x 는 성부를 track 번호로 적는다
				byTrack := map[int]*node{}
				track := 0
				for _, k := range m.kids {
					track = k.num(track, "track")
					v := byTrack[track%4]
					if v == nil {
						v = &node{}
						byTrack[track%4] = v
					}
					v.kids = append(v.kids, k)
				}
				voices = []*node{{}, {}, {}, {}}
				for i, v := range byTrack {
					voices[i] = v
				}
			}
			var end Frac = F(0, 1)
			if w.part == 0 && w.staff == 1 {
				d.Measures = append(d.Measures, Measure{Label: strconv.Itoa(mi + 1)})
			}
			for vi, v := range voices {
				at := F(0, 1)
				scale := []Frac{F(1, 1)}
				grace := 0
				var after []*Event
				var waiting []Sym
				if flat && vi > 0 {
					at = F(0, 1)
				}
				for _, k := range v.kids {
					switch k.name {
					case "TimeSig":
						if n, u := k.num(0, "sigN"), k.num(0, "sigD"); n > 0 && u > 0 {
							beats, unit = n, u
						}
					case "KeySig":
						fifths = k.num(k.num(k.num(fifths, "accidental"), "lineIdx"), "concertKey")
					case "Clef":
						if c := first(k.val("concertClefType"), k.val("subtype")); c != "" && mi == 0 && w.staff == 1 && d.Parts[w.part].Clef == "" {
							d.Parts[w.part].Clef = c
						}
					case "Tempo":
						f, _ := strconv.ParseFloat(k.val("tempo"), 64)
						if f > 0 && mi < len(d.Measures) {
							d.Measures[mi].Tempos = append(d.Measures[mi].Tempos, Tempo{at, math.Round(f*60*100) / 100})
						}
					case "Harmony":
						d.Chords++
					case "Tuplet":
						if n, a := k.num(0, "normalNotes"), k.num(0, "actualNotes"); n > 0 && a > 0 {
							scale = append(scale, scale[len(scale)-1].Mul(F(int64(n), int64(a))))
						}
					case "endTuplet":
						if len(scale) > 1 {
							scale = scale[:len(scale)-1]
						}
					case "location":
						if f, ok := fraction(k.val("fractions")); ok {
							at = at.Add(f)
						}
					case "tick":
					case "StaffText", "Fingering", "ExpressionText":
						if t := strings.TrimSpace(k.kid("text").str()); t != "" {
							waiting = append(waiting, Sym{"text", t, hidden(k)})
						}
					case "Chord", "Rest":
						dt := k.val("durationType")
						dur, ok := durs[dt]
						if f, fok := fraction(k.val("duration")); dt == "measure" || !ok && fok {
							if dur = f; !fok {
								dur = F(int64(4*beats), int64(unit))
							}
						}
						for n, add := k.num(0, "dots"), dur; n > 0; n-- {
							add = add.Mul(F(1, 2))
							dur = dur.Add(add)
						}
						dur = dur.Mul(scale[len(scale)-1])
						isAfter := k.has("grace8after") || k.has("grace16after") || k.has("grace32after")
						isGrace := isAfter || k.has("acciaccatura") || k.has("appoggiatura") || k.has("grace4") || k.has("grace8") || k.has("grace16") || k.has("grace32") || k.has("grace8b")
						pos := Pos{Part: w.part, Staff: w.staff, Voice: vi + 1, Measure: mi, At: at}
						if isGrace {
							dur = F(0, 1)
							if !isAfter {
								grace++
								pos.Grace = grace
							}
						}
						var syms []Sym
						for _, l := range k.all("Lyrics") {
							if t := l.kid("text").str(); strings.TrimSpace(t) != "" {
								syms = append(syms, Sym{fmt.Sprintf("lyric:%d", l.num(0, "no")+1), strings.TrimSpace(t), hidden(l)})
							}
						}
						if !isGrace {
							syms = append(syms, waiting...)
							waiting = nil
						}
						slur := false
						for _, s := range k.all("Spanner") {
							slur = slur || s.attr["type"] == "Slur" && s.has("next")
						}
						if k.name == "Rest" {
							d.Events = append(d.Events, &Event{Pos: pos, Midi: -1, Dur: dur, Hidden: hidden(k), Syms: syms})
						}
						for ni, n := range k.all("Note") {
							e := &Event{Pos: pos, Midi: n.num(-1, "pitch"), Dur: dur, Slur: slur && ni == 0, Hidden: hidden(n)}
							for _, s := range n.all("Spanner") {
								if s.attr["type"] == "Tie" {
									e.TieStart = e.TieStart || s.has("next")
									e.TieStop = e.TieStop || s.has("prev")
								}
							}
							e.TieStart = e.TieStart || n.has("Tie")
							for _, f := range n.all("Fingering") {
								if t := strings.TrimSpace(f.kid("text").str()); t != "" {
									line := "finger"
									if strings.Contains(strings.ToLower(f.val("style")), "string") {
										line = "string"
									}
									e.Syms = append(e.Syms, Sym{line, t, hidden(f)})
								}
							}
							for _, f := range n.all("Text") { // 음표에 바로 붙인 글자
								if t := strings.TrimSpace(f.kid("text").str()); t != "" {
									e.Syms = append(e.Syms, Sym{"text", t, hidden(f)})
								}
							}
							if ni == 0 {
								e.Syms = append(e.Syms, syms...)
							}
							if isAfter {
								after = append(after, e)
							} else {
								d.Events = append(d.Events, e)
							}
						}
						for _, a := range k.all("Articulation") {
							s := strings.ToLower(a.val("subtype"))
							if n := len(d.Events); n > 0 && k.name == "Chord" {
								if strings.Contains(s, "downbow") {
									d.Events[n-1].Syms = append(d.Events[n-1].Syms, Sym{"bow", "down-bow", hidden(a)})
								} else if strings.Contains(s, "upbow") {
									d.Events[n-1].Syms = append(d.Events[n-1].Syms, Sym{"bow", "up-bow", hidden(a)})
								}
							}
						}
						if !isGrace {
							grace = 0
							at = at.Add(dur)
							for i, e := range after { // 뒤 꾸밈음은 본음이 끝난 자리에 둔다
								e.At, e.Grace = at, i+1
								d.Events = append(d.Events, e)
							}
							if len(after) > 0 {
								grace = len(after)
							}
							after = nil
						}
					}
				}
				if end.Less(at) {
					end = at
				}
			}
			if mi < len(d.Measures) {
				mm := &d.Measures[mi]
				if w.part == 0 && w.staff == 1 {
					mm.Beats, mm.Unit, mm.Fifths = beats, unit, fifths
				}
				if mm.Len.Less(end) || mm.Len.D == 0 {
					mm.Len = end
				}
				mm.Repeat = mm.Repeat || m.has("startRepeat") || m.has("endRepeat")
			}
			mi++
		}
	}
	for i := range d.Parts {
		d.Parts[i].Clef = clefName(d.Parts[i].Clef)
	}
	if len(d.Parts) == 0 || len(d.Measures) == 0 {
		return nil, ErrFormat
	}
	d.settle()
	return d, nil
}

func (n *node) str() string {
	if n == nil {
		return ""
	}
	return n.text
}

func first(list ...string) string {
	for _, s := range list {
		if s != "" {
			return s
		}
	}
	return ""
}

func clefName(s string) string {
	switch {
	case strings.HasPrefix(s, "F"):
		return "F"
	case strings.HasPrefix(s, "C"):
		return "C"
	case s == "" || strings.HasPrefix(s, "G"):
		return "G"
	}
	return s
}
