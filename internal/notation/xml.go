package notation

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

var steps = map[string]int{"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}

// ParseXML 은 id 를 붙인(musicxml.Normalize) MusicXML 을 읽는다.
func ParseXML(b []byte) (*Doc, error) {
	root, err := parse(b)
	if err != nil {
		return nil, err
	}
	if root.name != "score-partwise" {
		return nil, ErrFormat
	}
	d := &Doc{Source: "musicxml", Title: first(root.val("work", "work-title"), root.val("movement-title"))}
	id := root.kid("identification")
	for _, c := range id.all("creator") {
		switch c.attr["type"] {
		case "composer":
			d.Composer = strings.TrimSpace(c.text)
		case "lyricist", "poet":
			d.Lyricist = strings.TrimSpace(c.text)
		}
	}
	d.Version = id.val("encoding", "software")
	names := map[string]Part{}
	for _, p := range root.kid("part-list").all("score-part") {
		pt := Part{Name: strings.TrimSpace(p.val("part-name")), Instrument: p.val("score-instrument", "instrument-sound"), Program: p.kid("midi-instrument").num(1, "midi-program") - 1}
		if n := p.kid("part-name"); n != nil && n.attr["print-object"] == "no" && pt.Name == "" {
			pt.Hidden = true
		}
		names[p.attr["id"]] = pt
	}
	for pi, p := range root.all("part") {
		pt := names[p.attr["id"]]
		if pt.Name == "" {
			pt.Name = fmt.Sprintf("파트 %d", pi+1)
		}
		pt.Staves = 1
		div, beats, unit, fifths := int64(1), 4, 4, 0
		voices := map[string]int{}
		var words []Sym
		for mi, m := range p.all("measure") {
			if mi >= len(d.Measures) {
				d.Measures = append(d.Measures, Measure{Label: first(m.attr["number"], strconv.Itoa(mi+1)), Len: F(0, 1)})
			}
			mm := &d.Measures[mi]
			at, last := F(0, 1), F(0, 1)
			grace := 0
			for _, e := range m.kids {
				switch e.name {
				case "attributes":
					if v := e.num(0, "divisions"); v > 0 {
						div = int64(v)
					}
					if k := e.kid("key"); k != nil {
						fifths = k.num(fifths, "fifths")
					}
					if t := e.kid("time"); t != nil && t.has("beats") {
						n := 0
						for _, s := range strings.Split(t.val("beats"), "+") {
							v, _ := strconv.Atoi(strings.TrimSpace(s))
							n += v
						}
						if u := t.num(0, "beat-type"); n > 0 && u > 0 {
							beats, unit = n, u
						}
					}
					if v := e.num(0, "staves"); v > pt.Staves {
						pt.Staves = v
					}
					if t := e.kid("transpose"); t != nil {
						pt.Shift = t.num(0, "chromatic") + 12*t.num(0, "octave-change")
					}
					if c := e.kid("clef"); c != nil && pt.Clef == "" {
						pt.Clef = clefName(c.val("sign"))
					}
				case "harmony":
					d.Chords++
				case "sound", "direction":
					s := e
					if e.name == "direction" {
						s = e.kid("sound")
						for _, dt := range e.all("direction-type") {
							for _, w := range dt.all("words") {
								if t := strings.TrimSpace(w.text); t != "" {
									words = append(words, Sym{"text", t, w.attr["print-object"] == "no"})
								}
							}
						}
					}
					if s != nil && s.attr["tempo"] != "" {
						if f, err := strconv.ParseFloat(s.attr["tempo"], 64); err == nil && f > 0 && pi == 0 {
							mm.Tempos = append(mm.Tempos, Tempo{at, math.Round(f*100) / 100})
						}
					}
				case "barline":
					mm.Repeat = mm.Repeat || e.has("repeat")
				case "backup":
					at = at.Sub(F(int64(e.num(0, "duration")), div))
				case "forward":
					at = at.Add(F(int64(e.num(0, "duration")), div))
				case "note":
					v := first(e.val("voice"), "1")
					staff := e.num(1, "staff")
					key := fmt.Sprintf("%d/%s", staff, v)
					if voices[key] == 0 {
						// MuseScore 는 둘째 보표의 성부를 5 부터 센다. 원본과 맞추려고 보표 안의 순번으로 바꾼다
						n, err := strconv.Atoi(v)
						if err != nil || n < 1 {
							n = 1
						}
						voices[key] = (n-1)%4 + 1
					}
					isGrace, chord := e.has("grace"), e.has("chord")
					start, dur := at, F(int64(e.num(0, "duration")), div)
					if chord {
						start = last
					} else if isGrace {
						grace++
					}
					if isGrace {
						dur = F(0, 1)
						if chord {
							start = at
						}
					}
					ev := &Event{Pos: Pos{Part: pi, Staff: staff, Voice: voices[key], Measure: mi, At: start}, ID: e.attr["id"], Midi: -1, Dur: dur, Hidden: e.attr["print-object"] == "no"}
					if isGrace {
						ev.Grace = grace
					}
					if p := e.kid("pitch"); p != nil {
						ev.Midi = 12*(p.num(4, "octave")+1) + steps[p.val("step")] + p.num(0, "alter") + pt.Shift
					}
					for _, t := range e.all("tie") {
						ev.TieStart = ev.TieStart || t.attr["type"] == "start"
						ev.TieStop = ev.TieStop || t.attr["type"] == "stop"
					}
					for _, l := range e.all("lyric") {
						t := ""
						for _, k := range l.kids {
							if k.name == "text" || k.name == "elision" {
								t += k.text
							}
						}
						if t = strings.TrimSpace(t); t != "" {
							n, err := strconv.Atoi(l.attr["number"])
							if err != nil || n < 1 {
								n = 1
							}
							ev.Syms = append(ev.Syms, Sym{fmt.Sprintf("lyric:%d", n), t, l.attr["print-object"] == "no"})
						}
					}
					for _, n := range e.all("notations") {
						for _, s := range n.all("slur") {
							ev.Slur = ev.Slur || s.attr["type"] == "start"
						}
						for _, t := range n.all("technical") {
							for _, k := range t.kids {
								switch k.name {
								case "fingering":
									if t := strings.TrimSpace(k.text); t != "" {
										ev.Syms = append(ev.Syms, Sym{"finger", t, false})
									}
								case "string":
									ev.Syms = append(ev.Syms, Sym{"string", strings.TrimSpace(k.text), false})
								case "up-bow", "down-bow":
									ev.Syms = append(ev.Syms, Sym{"bow", k.name, false})
								}
							}
						}
					}
					if !isGrace && len(words) > 0 {
						ev.Syms = append(ev.Syms, words...)
						words = nil
					}
					d.Events = append(d.Events, ev)
					if !chord && !isGrace {
						last = at
						at = at.Add(dur)
						grace = 0
					}
				}
				if mm.Len.Less(at) {
					mm.Len = at
				}
			}
			words = nil
			if pi == 0 {
				mm.Beats, mm.Unit, mm.Fifths = beats, unit, fifths
			}
		}
		if pt.Clef == "" {
			pt.Clef = "G"
		}
		d.Parts = append(d.Parts, pt)
	}
	if len(d.Parts) == 0 || len(d.Measures) == 0 {
		return nil, ErrFormat
	}
	d.settle()
	return d, nil
}
