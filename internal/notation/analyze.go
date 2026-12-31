package notation

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"unicode"
)

// Analysis 는 판본 하나를 살펴본 결과다. 원본에 적힌 값과 계산으로 짐작한 값을 나눠 둔다.
type Analysis struct {
	Source   string     `json:"source"`
	Version  string     `json:"version"`
	Measures int        `json:"measures"`
	Seconds  float64    `json:"seconds"`
	Meters   []At       `json:"meters"`
	Keys     []At       `json:"keys"`
	Tempos   []At       `json:"tempos"`
	Tonic    *Guess     `json:"tonic"` // 짐작한 으뜸음. 조표만으로는 정하지 않는다
	Chords   int        `json:"chords"`
	Parts    []PartStat `json:"parts"`
	Lines    []LineStat `json:"lines"`
	Melody   int        `json:"melody"` // 연습할 파트로 고른 번호
	Accomp   []int      `json:"accomp"` // 기본으로 켜는 반주 파트
	Repeats  bool       `json:"repeats"`
	Print    string     `json:"print"` // 선율 지문. 조옮김한 사본도 같은 값이 나온다
}
type At struct {
	Measure int     `json:"measure"` // 0 부터
	Text    string  `json:"text"`
	Value   float64 `json:"value,omitempty"`
}
type Guess struct {
	Name       string  `json:"name"`
	Confidence float64 `json:"confidence"`
}
type PartStat struct {
	Name       string         `json:"name"`
	Instrument string         `json:"instrument"`
	Program    int            `json:"program"`
	Clef       string         `json:"clef"`
	Shift      int            `json:"shift"`
	Hidden     bool           `json:"hidden"`
	Muted      bool           `json:"muted"`
	Notes      int            `json:"notes"` // 붙임줄로 이어진 음까지 센 음표 머리 수
	Sung       int            `json:"sung"`  // 새로 소리 내는 음 수
	Low        int            `json:"low"`
	High       int            `json:"high"`
	Leaps      int            `json:"leaps"` // 5도 넘게 뛰는 곳
	LeapBars   []int          `json:"leap_bars"`
	Accident   int            `json:"accidentals"` // 조표 밖의 음
	Rhythm     map[string]int `json:"rhythm"`
	Fastest    float64        `json:"fastest"` // 가장 빠른 곳에서 1초에 내는 음 수
	Chordal    bool           `json:"chordal"`
	Duplicate  int            `json:"duplicate"` // 똑같은 다른 파트 번호. 없으면 -1
	Symbols    int            `json:"symbols"`
	Lyrics     int            `json:"lyrics"`
}

// LineStat 은 글자 줄 하나(파트와 자리별)의 통계다. Hint 는 짐작일 뿐이고 역할은 사람이 정한다.
type LineStat struct {
	Part    int          `json:"part"`
	Line    string       `json:"line"`
	Count   int          `json:"count"`
	Aligned float64      `json:"aligned"` // 새로 소리 내는 음 가운데 글자가 붙은 비율
	Classes []string     `json:"classes"`
	Hint    string       `json:"hint"`
	Shape   string       `json:"shape"` // 표기 유형. 같은 유형끼리만 묶는다
	Top     []TokenCount `json:"top"`
	Sample  int          `json:"sample"` // 대표 마디
}
type TokenCount struct {
	Raw string `json:"raw"`
	N   int    `json:"n"`
}

var noteNames = []string{"C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"}

// Name 은 60 을 C4 로 적는다.
func Name(midi int) string {
	if midi < 0 {
		return ""
	}
	return fmt.Sprintf("%s%d", noteNames[midi%12], midi/12-1)
}

func (d *Doc) Tempo(m int) float64 {
	bpm := 80.0
	for i := 0; i <= m && i < len(d.Measures); i++ {
		for _, t := range d.Measures[i].Tempos {
			bpm = t.BPM
		}
	}
	return bpm
}

func Analyze(d *Doc) *Analysis {
	a := &Analysis{Source: d.Source, Version: d.Version, Measures: len(d.Measures), Chords: d.Chords, Meters: []At{}, Keys: []At{}, Tempos: []At{}, Accomp: []int{}, Lines: []LineStat{}}
	bpm := 80.0
	pm, pk := "", 99
	for i, m := range d.Measures {
		if s := fmt.Sprintf("%d/%d", m.Beats, m.Unit); s != pm {
			a.Meters, pm = append(a.Meters, At{Measure: i, Text: s}), s
		}
		if m.Fifths != pk {
			a.Keys, pk = append(a.Keys, At{i, keyText(m.Fifths), float64(m.Fifths)}), m.Fifths
		}
		for _, t := range m.Tempos {
			if t.BPM != bpm || len(a.Tempos) == 0 {
				a.Tempos = append(a.Tempos, At{i, fmt.Sprintf("♩=%g", t.BPM), t.BPM})
			}
			bpm = t.BPM
		}
		a.Seconds += m.Len.Float() * 60 / bpm
		a.Repeats = a.Repeats || m.Repeat
	}
	sig := make([]string, len(d.Parts))
	for pi, p := range d.Parts {
		ps := PartStat{Name: p.Name, Instrument: p.Instrument, Program: p.Program, Clef: p.Clef, Shift: p.Shift, Hidden: p.Hidden, Muted: p.Muted, Low: -1, High: -1, LeapBars: []int{}, Rhythm: map[string]int{}, Duplicate: -1}
		var b strings.Builder
		for _, e := range d.Events {
			if e.Part != pi {
				continue
			}
			for _, s := range e.Syms {
				if strings.HasPrefix(s.Line, "lyric") {
					ps.Lyrics++
				} else {
					ps.Symbols++
				}
			}
			if e.Rest() {
				continue
			}
			ps.Notes++
			fmt.Fprintf(&b, "%d@%d:%s*%s ", e.Midi, e.Measure, e.At, e.Dur)
			if e.TieStop {
				continue
			}
			ps.Sung++
			ps.Chordal = ps.Chordal || e.Chord > 0
			if ps.Low < 0 || e.Midi < ps.Low {
				ps.Low = e.Midi
			}
			ps.High = max(ps.High, e.Midi)
			if e.Measure < len(d.Measures) && outOfKey(e.Midi, d.Measures[e.Measure].Fifths) {
				ps.Accident++
			}
			if e.Grace == 0 {
				ps.Rhythm[e.Dur.String()]++
			}
		}
		sig[pi] = b.String()
		var prev *Event
		for _, e := range d.Line(pi) {
			if e.Rest() || e.Grace > 0 {
				if e.Rest() {
					prev = nil
				}
				continue
			}
			if !e.TieStop {
				if prev != nil {
					if iv := e.Midi - prev.Midi; iv > 7 || iv < -7 {
						ps.Leaps++
						if n := len(ps.LeapBars); n == 0 || ps.LeapBars[n-1] != e.Measure {
							ps.LeapBars = append(ps.LeapBars, e.Measure)
						}
					}
				}
				if s := e.Dur.Float() * 60 / d.Tempo(e.Measure); s > 0 {
					ps.Fastest = math.Max(ps.Fastest, math.Round(10/s)/10)
				}
			}
			prev = e
		}
		for q := 0; q < pi; q++ {
			if ps.Notes > 0 && sig[q] == sig[pi] {
				ps.Duplicate = q
				break
			}
		}
		a.Parts = append(a.Parts, ps)
	}
	a.Melody = pickMelody(a.Parts)
	// 처음에는 보이는 반주 하나만 켠다. 숨긴 파트와 똑같은 파트는 끈다
	for i, p := range a.Parts {
		if i != a.Melody && p.Notes > 0 && !p.Hidden && !p.Muted && p.Duplicate < 0 {
			a.Accomp = append(a.Accomp, i)
			break
		}
	}
	a.Tonic = guessTonic(d, a.Melody)
	a.Lines = lineStats(d)
	a.Print = melodyPrint(d, a.Melody)
	return a
}

// pickMelody 는 연습할 파트를 고른다. 이름보다 단선율인지와 가사·기호가 있는지를 본다.
func pickMelody(parts []PartStat) int {
	best, score := 0, -1.0
	for i, p := range parts {
		if p.Notes == 0 {
			continue
		}
		s := 0.0
		if !p.Hidden {
			s += 4
		}
		if !p.Chordal {
			s += 3
		}
		if p.Lyrics+p.Symbols > 0 {
			s += 3
		}
		n := strings.ToLower(p.Name + " " + p.Instrument)
		for _, w := range []string{"해금", "haegum", "voice", "vocal", "노래", "melody", "선율", "멜로디", "violin", "flute"} {
			if strings.Contains(n, w) {
				s += 2
				break
			}
		}
		s -= float64(i) * 0.1
		if s > score {
			best, score = i, s
		}
	}
	return best
}

func keyText(f int) string {
	switch {
	case f > 0:
		return fmt.Sprintf("♯%d", f)
	case f < 0:
		return fmt.Sprintf("♭%d", -f)
	}
	return "조표 없음"
}

func outOfKey(midi, fifths int) bool {
	t := ((midi-7*fifths)%12 + 12*12) % 12
	return t == 1 || t == 3 || t == 6 || t == 8 || t == 10
}

var majorP = []float64{6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88}
var minorP = []float64{6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17}

func guessTonic(d *Doc, part int) *Guess {
	var h [12]float64
	var last *Event
	total := 0.0
	for _, e := range d.Line(part) {
		if !e.Rest() {
			h[e.Midi%12] += e.Dur.Float()
			total += e.Dur.Float()
			last = e
		}
	}
	if total < 8 || last == nil {
		return nil
	}
	h[last.Midi%12] += total * 0.05 // 끝 음은 으뜸음일 때가 많다
	corr := func(p []float64, t int) float64 {
		mh, mp := 0.0, 0.0
		for i := range 12 {
			mh += h[i] / 12
			mp += p[i] / 12
		}
		a, b, c := 0.0, 0.0, 0.0
		for i := range 12 {
			x, y := h[(i+t)%12]-mh, p[i]-mp
			a, b, c = a+x*y, b+x*x, c+y*y
		}
		if b == 0 {
			return 0
		}
		return a / math.Sqrt(b*c)
	}
	name, best, second := "", -1.0, -1.0
	for t := range 12 {
		for k, p := range [][]float64{majorP, minorP} {
			if v := corr(p, t); v > best {
				second, best = best, v
				name = noteNames[t] + []string{" 장조", " 단조"}[k]
			} else if v > second {
				second = v
			}
		}
	}
	return &Guess{name, math.Round(math.Max(0, best-math.Max(0, second))*100) / 100}
}

// melodyPrint 는 음정과 길이의 흐름만 남긴 지문이다. 같은 곡의 사본과 조옮김판을 찾아 근거를 두 번 세지 않게 한다.
func melodyPrint(d *Doc, part int) string {
	var prev *Event
	h1, h2 := uint64(14695981039346656037), uint64(1099511628211)
	n := 0
	for _, e := range d.Line(part) {
		if e.Rest() || e.Grace > 0 || e.TieStop {
			continue
		}
		if prev != nil {
			for _, v := range []int64{int64(e.Midi - prev.Midi), e.Dur.N, e.Dur.D} {
				h1 = (h1 ^ uint64(v+4096)) * 1099511628211
				h2 = (h2 + uint64(v+4096)) * 6364136223846793005
			}
			n++
		}
		prev = e
	}
	if n < 8 {
		return ""
	}
	return fmt.Sprintf("%d-%016x%08x", n, h1, uint32(h2>>16))
}

// ---- 글자 줄의 성격 ----

var solfege = map[string]bool{"도": true, "레": true, "미": true, "파": true, "솔": true, "라": true, "시": true, "do": true, "re": true, "mi": true, "fa": true, "sol": true, "la": true, "si": true, "ti": true,
	"황": true, "대": true, "태": true, "협": true, "고": true, "중": true, "유": true, "임": true, "이": true, "남": true, "무": true, "응": true}

// Class 는 글자의 생김새다. 뜻이 아니라 모양만 나눈다.
func Class(raw string) string {
	has := map[string]bool{}
	hangul := 0
	for _, r := range raw {
		switch {
		case r >= '0' && r <= '9':
			has["숫자"] = true
		case r >= 0x2460 && r <= 0x24ff || r >= 0x2776 && r <= 0x2793:
			has["원숫자"] = true
		case r >= 0x2190 && r <= 0x21ff || r >= 0x27f0 && r <= 0x27ff || r >= 0x2900 && r <= 0x297f || r >= 0x2b00 && r <= 0x2b11:
			has["화살표"] = true
		case r == 'ㅡ' || r == '-' || r == '_' || r == '~' || r == '―' || r == '—' || r == '–' || r == 'ー' || r == '〜':
			has["긴줄"] = true
		case unicode.Is(unicode.Hangul, r) && r >= 0xac00:
			hangul++
		case unicode.IsLetter(r):
			has["글자"] = true
		case unicode.IsSpace(r) || unicode.IsPunct(r):
		default:
			has["기호"] = true
		}
	}
	if hangul > 0 {
		has["한글"] = true
	}
	var list []string
	for k := range has {
		list = append(list, k)
	}
	sort.Strings(list)
	if len(list) == 0 {
		return "부호"
	}
	return strings.Join(list, "+")
}

func lineStats(d *Doc) []LineStat {
	type key struct {
		part int
		line string
	}
	type acc struct {
		tok     map[string]int
		cls     map[string]int
		bars    map[int]int
		n, sol  int
		aligned int
	}
	m := map[key]*acc{}
	var order []key
	sung := map[int]int{}
	for _, e := range d.Events {
		if !e.Rest() && !e.TieStop && e.Chord == 0 {
			sung[e.Part]++
		}
		for _, s := range e.Syms {
			k := key{e.Part, s.Line}
			a := m[k]
			if a == nil {
				a = &acc{tok: map[string]int{}, cls: map[string]int{}, bars: map[int]int{}}
				m[k] = a
				order = append(order, k)
			}
			a.n++
			a.tok[s.Raw]++
			a.cls[Class(s.Raw)]++
			a.bars[e.Measure]++
			if solfege[strings.ToLower(strings.Trim(s.Raw, "-·. "))] {
				a.sol++
			}
			if !e.Rest() {
				a.aligned++
			}
		}
	}
	sort.Slice(order, func(i, j int) bool {
		return order[i].part < order[j].part || order[i].part == order[j].part && order[i].line < order[j].line
	})
	out := []LineStat{}
	for _, k := range order {
		a := m[k]
		ls := LineStat{Part: k.part, Line: k.line, Count: a.n, Aligned: math.Round(100*float64(a.aligned)/math.Max(1, float64(sung[k.part]))) / 100}
		for c, n := range a.cls {
			if float64(n) >= 0.04*float64(a.n) || n >= 6 {
				ls.Classes = append(ls.Classes, c)
			}
		}
		sort.Strings(ls.Classes)
		for t, n := range a.tok {
			ls.Top = append(ls.Top, TokenCount{t, n})
		}
		sort.Slice(ls.Top, func(i, j int) bool {
			return ls.Top[i].N > ls.Top[j].N || ls.Top[i].N == ls.Top[j].N && ls.Top[i].Raw < ls.Top[j].Raw
		})
		distinct := len(ls.Top)
		if distinct > 24 {
			ls.Top = ls.Top[:24]
		}
		for b, n := range a.bars {
			if n > a.bars[ls.Sample] || n == a.bars[ls.Sample] && b < ls.Sample {
				ls.Sample = b
			}
		}
		word := a.cls["한글"] + a.cls["글자"]
		switch {
		case k.line == "finger" || k.line == "string":
			ls.Hint = "fingering"
		case k.line == "bow":
			ls.Hint = "bow"
		case float64(a.sol) > 0.9*float64(a.n) && distinct <= 14 && a.n >= 6:
			ls.Hint = "solfege"
		case strings.HasPrefix(k.line, "lyric") && float64(word) > 0.6*float64(a.n):
			ls.Hint = "lyric"
		case strings.HasPrefix(k.line, "lyric"):
			ls.Hint = "symbol" // 연주 기호로 보이는 줄. 운지인지 활인지는 묻는다
		default:
			ls.Hint = ""
		}
		// 유형은 적힌 자리와 글자 모양으로 만든다. 줄 번호는 넣지 않는다: 곡마다 줄 순서가 다를 수 있다
		kind, _, _ := strings.Cut(k.line, ":")
		shape := ls.Classes
		if ls.Hint == "lyric" {
			shape = []string{"노랫말"}
		} else if ls.Hint == "solfege" {
			shape = []string{"계이름"}
		}
		ls.Shape = kind + "|" + strings.Join(shape, ",")
		out = append(out, ls)
	}
	return out
}

// ---- 원본과 변환본 견주기 ----

type Diff struct {
	Measure int    `json:"measure"`
	Part    int    `json:"part"`
	Kind    string `json:"kind"` // missing(변환본에 없음) extra(원본에 없음) pitch length lyric symbol
	Before  string `json:"before"`
	After   string `json:"after"`
}
type Report struct {
	OK          bool           `json:"ok"`
	Measures    [2]int         `json:"measures"`
	Notes       [2]int         `json:"notes"`
	Texts       [2]int         `json:"texts"`
	Matched     int            `json:"matched"`
	Counts      map[string]int `json:"counts"`
	Diffs       []Diff         `json:"diffs"` // 앞의 200개
	Bars        []int          `json:"bars"`  // 차이가 있는 마디
	HiddenParts []string       `json:"hidden_parts"`
	Duplicates  []string       `json:"duplicates"`
	Moved       []string       `json:"moved"` // 내용은 같고 가사 줄 번호만 달라진 것
}

// lyricLines 는 파트마다 실제로 글자가 있는 가사 줄을 위에서부터 적는다.
func lyricLines(d *Doc) map[int][]string {
	seen, out := map[string]bool{}, map[int][]string{}
	for _, e := range d.Events {
		for _, s := range e.Syms {
			if k := fmt.Sprint(e.Part, s.Line); strings.HasPrefix(s.Line, "lyric") && !seen[k] {
				seen[k] = true
				out[e.Part] = append(out[e.Part], s.Line)
			}
		}
	}
	for _, l := range out {
		sort.Slice(l, func(i, j int) bool { return len(l[i]) < len(l[j]) || len(l[i]) == len(l[j]) && l[i] < l[j] })
	}
	return out
}

// Compare 는 원본(a)의 사건과 변환본(b)의 사건을 자리로 맞춘다. 배열 순서로 맞추지 않으므로 하나가 빠져도 뒤가 밀리지 않는다.
// ids 는 원본 자리에서 변환본 음표 id 로 가는 지도다.
func Compare(a, b *Doc) (*Report, map[string]string) {
	r := &Report{Measures: [2]int{len(a.Measures), len(b.Measures)}, Counts: map[string]int{}, Diffs: []Diff{}, Bars: []int{}, HiddenParts: []string{}, Duplicates: []string{}, Moved: []string{}}
	ids := map[string]string{}
	bars := map[int]bool{}
	add := func(e *Event, kind, before, after string) {
		r.Counts[kind]++
		bars[e.Measure] = true
		if len(r.Diffs) < 200 {
			r.Diffs = append(r.Diffs, Diff{e.Measure, e.Part, kind, before, after})
		}
	}
	// 성부 번호는 프로그램마다 다르게 붙일 수 있어 자리로 못 찾으면 같은 시각의 같은 높이를 찾는다
	loose := func(e *Event) string {
		return fmt.Sprintf("%d/%d/%s/%d/%d/%d", e.Part, e.Measure, e.At, e.Midi, e.Staff, min(e.Grace, 1))
	}
	exact, near := map[string]*Event{}, map[string][]*Event{}
	for _, e := range b.Events {
		if !e.Rest() {
			r.Notes[1]++
		}
		r.Texts[1] += countTexts(e)
		exact[e.Key()] = e
		near[loose(e)] = append(near[loose(e)], e)
	}
	// 비어 있던 첫 줄이 사라지면 프로그램이 남은 줄의 번호를 당긴다. 줄 수가 같으면 순서대로 견준다
	rename := map[string]string{}
	before, after := lyricLines(a), lyricLines(b)
	for p, l := range before {
		m := after[p]
		if len(m) != len(l) {
			continue
		}
		for i := range l {
			if l[i] != m[i] {
				rename[fmt.Sprint(p, m[i])] = l[i]
				r.Moved = append(r.Moved, fmt.Sprintf("%d번 파트 %s → %s", p+1, l[i], m[i]))
			}
		}
	}
	sort.Strings(r.Moved)
	texts := func(a, b *Event, add func(*Event, string, string, string)) { compareTexts(a, b, rename, add) }
	used := map[*Event]bool{}
	for _, e := range a.Events {
		r.Texts[0] += countTexts(e)
		if e.Rest() {
			if f := exact[e.Key()]; f != nil && f.Rest() {
				used[f] = true
				ids[e.ID] = f.ID
				texts(e, f, add)
			}
			continue
		}
		r.Notes[0]++
		f := exact[e.Key()]
		if f == nil || used[f] || f.Midi != e.Midi {
			for _, c := range near[loose(e)] {
				if !used[c] {
					f = c
					break
				}
			}
		}
		if f == nil || used[f] || f.Rest() {
			add(e, "missing", Name(e.Midi), "")
			continue
		}
		used[f] = true
		r.Matched++
		ids[e.ID] = f.ID
		if f.Midi != e.Midi {
			add(e, "pitch", Name(e.Midi), Name(f.Midi))
		}
		if f.Dur != e.Dur && e.Grace == 0 {
			add(e, "length", e.Dur.String(), f.Dur.String())
		}
		texts(e, f, add)
	}
	for _, f := range b.Events {
		if !f.Rest() && !used[f] {
			add(f, "extra", "", Name(f.Midi))
		}
	}
	if len(a.Measures) != len(b.Measures) {
		r.Counts["measures"] = 1
	}
	for i := range bars {
		r.Bars = append(r.Bars, i)
	}
	sort.Ints(r.Bars)
	for i, p := range Analyze(a).Parts {
		label := fmt.Sprintf("%d. %s", i+1, p.Name)
		if p.Hidden {
			r.HiddenParts = append(r.HiddenParts, label)
		}
		if p.Duplicate >= 0 {
			r.Duplicates = append(r.Duplicates, fmt.Sprintf("%s = %d번 파트", label, p.Duplicate+1))
		}
	}
	r.OK = len(r.Counts) == 0
	return r, ids
}

func countTexts(e *Event) (n int) {
	for _, s := range e.Syms {
		if strings.HasPrefix(s.Line, "lyric") || s.Line == "finger" {
			n++
		}
	}
	return n
}

func compareTexts(a, b *Event, rename map[string]string, add func(*Event, string, string, string)) {
	pick := func(e *Event, rename map[string]string) map[string]string {
		m := map[string]string{}
		for _, s := range e.Syms {
			if strings.HasPrefix(s.Line, "lyric") || s.Line == "finger" {
				k := s.Line
				if v := rename[fmt.Sprint(e.Part, k)]; v != "" {
					k = v
				}
				if m[k] != "" {
					m[k] += " "
				}
				m[k] += s.Raw
			}
		}
		return m
	}
	x, y := pick(a, nil), pick(b, rename)
	for k, v := range x {
		if y[k] != v {
			kind := "lyric"
			if k == "finger" {
				kind = "symbol"
			}
			add(a, kind, v, y[k])
		}
	}
	for k, v := range y {
		if _, ok := x[k]; !ok {
			add(a, "lyric", "", v)
		}
	}
}
