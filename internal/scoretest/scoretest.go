// Package scoretest 는 직접 만든 시험용 MuseScore 악보를 짓는다. 실제 곡의 선율이나 노랫말을 쓰지 않는다.
// 운영 실행 파일은 이 패키지를 가져오지 않는다.
package scoretest

import (
	"archive/zip"
	"bytes"
	"fmt"
	"html"
	"math/rand"
	"strings"
)

type Note struct {
	Pitch int      // -1 쉼표
	Len   int      // 16분음표 수
	Tie   bool     // 다음 음과 붙임줄
	Grace int      // 0 이 아니면 이 높이의 앞꾸밈음을 단다
	Text  []string // 가사 줄별 글자. 빈 글자는 적지 않는다
	Fing  string
	Bow   string
}
type Part struct {
	Name    string
	Program int
	Hidden  bool
	Clef    string
	Bars    [][]Note
	Chord   []int // 음마다 함께 쌓을 음정
}
type Score struct {
	Title, Composer string
	Beats           int
	Tempo           float64
	Fifths          int
	Parts           []Part
	TempoAt         map[int]float64
}

var types = map[int]string{16: "whole", 8: "half", 4: "quarter", 2: "eighth", 1: "16th"}

func duration(n int) (string, int) {
	if t := types[n]; t != "" {
		return t, 0
	}
	if n%3 == 0 && types[n/3*2] != "" {
		return types[n/3*2], 1
	}
	panic(fmt.Sprint("길이를 적을 수 없음: ", n))
}

// MSCX 는 MuseScore 3.6 형식의 본문을 만든다.
func (s Score) MSCX() []byte {
	var b strings.Builder
	w := func(f string, a ...any) { fmt.Fprintf(&b, f+"\n", a...) }
	e := html.EscapeString
	beats := s.Beats
	if beats == 0 {
		beats = 4
	}
	w(`<?xml version="1.0" encoding="UTF-8"?>`)
	w(`<museScore version="3.02"><programVersion>3.6.2</programVersion><programRevision>3224f34</programRevision><Score><LayerTag id="0" tag="default"></LayerTag><currentLayer>0</currentLayer><Division>480</Division><Style><Spatium>1.76</Spatium></Style><showInvisible>1</showInvisible><showUnprintable>1</showUnprintable><showFrames>1</showFrames><showMargins>0</showMargins>`)
	w(`<metaTag name="composer">%s</metaTag><metaTag name="workTitle">%s</metaTag>`, e(s.Composer), e(s.Title))
	for i, p := range s.Parts {
		show := ""
		if p.Hidden {
			show = "<show>0</show>"
		}
		clef := p.Clef
		if clef == "" {
			clef = "G"
		}
		w(`<Part><Staff id="%d"><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>%s<trackName>%s</trackName><Instrument><longName>%s</longName><shortName></shortName><trackName>%s</trackName><Channel><program value="%d"/></Channel></Instrument></Part>`, i+1, show, e(p.Name), e(p.Name), e(p.Name), p.Program)
	}
	for i, p := range s.Parts {
		w(`<Staff id="%d">`, i+1)
		if i == 0 {
			w(`<VBox><height>10</height><Text><style>Title</style><text>%s</text></Text></VBox>`, e(s.Title))
		}
		tied := false
		for m, bar := range p.Bars {
			w(`<Measure><voice>`)
			if m == 0 {
				if p.Clef != "" && p.Clef != "G" {
					w(`<Clef><concertClefType>%s</concertClefType><transposingClefType>%s</transposingClefType></Clef>`, p.Clef, p.Clef)
				}
				w(`<KeySig><accidental>%d</accidental></KeySig><TimeSig><sigN>%d</sigN><sigD>4</sigD></TimeSig>`, s.Fifths, beats)
			}
			if i == 0 {
				bpm := s.TempoAt[m]
				if m == 0 {
					bpm = s.Tempo
				}
				if bpm > 0 {
					w(`<Tempo><tempo>%g</tempo><followText>1</followText><text><sym>metNoteQuarterUp</sym> = %g</text></Tempo>`, bpm/60, bpm)
				}
			}
			for ni, n := range bar {
				t, dots := duration(n.Len)
				dot := ""
				if dots > 0 {
					dot = "<dots>1</dots>"
				}
				if n.Pitch < 0 {
					w(`<Rest>%s<durationType>%s</durationType></Rest>`, dot, t)
					continue
				}
				if n.Grace > 0 {
					w(`<Chord><durationType>eighth</durationType><acciaccatura/><Note><pitch>%d</pitch><tpc>%d</tpc></Note></Chord>`, n.Grace, tpc(n.Grace, s.Fifths))
				}
				ly := ""
				for li, txt := range n.Text {
					if txt == "" {
						continue
					}
					no := ""
					if li > 0 {
						no = fmt.Sprintf("<no>%d</no>", li)
					}
					ly += fmt.Sprintf(`<Lyrics>%s<text>%s</text></Lyrics>`, no, e(txt))
				}
				art := ""
				if n.Bow != "" {
					art = fmt.Sprintf(`<Articulation><subtype>%s</subtype></Articulation>`, n.Bow)
				}
				tie := ""
				if tied {
					tie += `<Spanner type="Tie"><prev><location><fractions>-1/4</fractions></location></prev></Spanner>`
				}
				if n.Tie {
					tie += `<Spanner type="Tie"><Tie></Tie><next><location>` + tieTo(p.Bars, m, ni, beats) + `</location></next></Spanner>`
				}
				if tied { // 앞 음까지의 거리
					tie = strings.Replace(tie, "<fractions>-1/4</fractions>", tieFrom(p.Bars, m, ni, beats), 1)
				}
				fing := ""
				if n.Fing != "" {
					fing = fmt.Sprintf(`<Fingering><text>%s</text></Fingering>`, e(n.Fing))
				}
				w(`<Chord>%s<durationType>%s</durationType>%s%s<Note>%s%s<pitch>%d</pitch><tpc>%d</tpc></Note>`, dot, t, ly, art, fing, tie, n.Pitch, tpc(n.Pitch, s.Fifths))
				for _, up := range p.Chord {
					w(`<Note><pitch>%d</pitch><tpc>%d</tpc></Note>`, n.Pitch+up, tpc(n.Pitch+up, s.Fifths))
				}
				w(`</Chord>`)
				tied = n.Tie
			}
			w(`</voice></Measure>`)
		}
		w(`</Staff>`)
	}
	w(`</Score></museScore>`)
	return []byte(b.String())
}

func start(bar []Note, i int) (n int) {
	for _, x := range bar[:i] {
		n += x.Len
	}
	return n
}
func loc(measures, sixteenths int) string {
	s := ""
	if measures != 0 {
		s += fmt.Sprintf("<measures>%d</measures>", measures)
	}
	if sixteenths != 0 {
		s += fmt.Sprintf("<fractions>%d/16</fractions>", sixteenths)
	}
	return s
}
func tieTo(bars [][]Note, m, i, beats int) string {
	if i+1 < len(bars[m]) {
		return loc(0, bars[m][i].Len)
	}
	return loc(1, -start(bars[m], i))
}
func tieFrom(bars [][]Note, m, i, beats int) string {
	if i > 0 {
		return loc(0, -bars[m][i-1].Len)
	}
	return loc(-1, start(bars[m-1], len(bars[m-1])-1))
}

// tpc 는 음이름 번호다. 조표 안의 이름을 고른다.
func tpc(midi, fifths int) int {
	for t := 13 + fifths; t < 13+fifths+12; t++ { // 13=F
		if ((t-14)*7%12+120)%12 == midi%12 {
			return t
		}
	}
	return 14
}

func Zip(files map[string][]byte) []byte {
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	for n, b := range files {
		f, _ := z.Create(n)
		f.Write(b)
	}
	z.Close()
	return out.Bytes()
}

func (s Score) MSCZ() []byte {
	return Zip(map[string][]byte{"META-INF/container.xml": []byte(`<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="score.mscx"/></rootfiles></container>`), "score.mscx": s.MSCX()})
}

// 라장조에서 B3~A5 의 음. 시험용 기호는 높이마다 하나로 정해 두고, 일부 높이는 앞 음에 따라 달라지게 한다.
var ladder = []int{59, 61, 62, 64, 66, 67, 69, 71, 73, 74, 76, 78, 79, 81}
var marks = map[int]string{59: "1", 61: "2", 62: "3", 64: "4", 66: "①", 67: "②", 69: "③", 71: "④", 73: "1↑", 74: "2↑", 76: "3↑", 78: "↓1", 79: "↓2", 81: "4↑"}

const syllables = "가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노도로모보소오조초코토포호"

// Mark 는 시험용 표기 규칙이다. 올라오다 만난 A4 는 다른 손가락으로 잡는다고 정했다.
func Mark(prev, midi int) string {
	if midi == 69 && prev > 69 {
		return "0"
	}
	return marks[midi]
}

type Options struct {
	Bars    int
	Marks   bool // 첫 가사 줄에 연주 기호
	Swap    bool // 노랫말을 첫 줄, 기호를 둘째 줄에
	Hidden  int  // 숨긴 피아노 파트 수
	Lyrics  bool
	Fing    bool // 기호를 운지 전용 요소로 적는다
	NoPiano bool
}

// Make 는 seed 마다 다른 선율을 만든다. 숨긴 피아노 세 벌은 보이는 피아노와 똑같이 둔다.
func Make(seed int64, title string, o Options) Score {
	r := rand.New(rand.NewSource(seed))
	if o.Bars == 0 {
		o.Bars = 16
	}
	pats := [][]int{{4, 4, 4, 4}, {6, 2, 4, 4}, {2, 2, 4, 2, 2, 4}, {8, 4, 4}, {4, 2, 2, 8}, {3, 1, 4, 8}, {4, 4, 8}}
	at, prev := 5+r.Intn(4), -1
	var bars, piano [][]Note
	syl := []rune(syllables)
	n := 0
	for b := 0; b < o.Bars; b++ {
		var bar []Note
		sum := 0
		for i, l := range pats[r.Intn(len(pats))] {
			at = min(len(ladder)-1, max(0, at+[]int{-2, -1, -1, 1, 1, 2, 0, 3, -3}[r.Intn(9)]))
			if b == 1 && i == 0 { // 음역의 양 끝을 꼭 지난다
				at = 0
			} else if b == 2 && i == 0 {
				at = len(ladder) - 1
			}
			x := Note{Pitch: ladder[at], Len: l}
			if b%8 == 7 && i == 2 {
				x.Pitch = -1
			}
			sum += l
			if x.Pitch >= 0 {
				m, w := "", ""
				if o.Marks || o.Fing {
					m = Mark(prev, x.Pitch)
				}
				if o.Lyrics && r.Intn(15) > 0 { // 노랫말은 가끔 비어 있다
					w = string(syl[(n+int(seed))%len(syl)])
				}
				if o.Fing {
					x.Fing, m = m, ""
				}
				if o.Swap {
					x.Text = []string{w, m}
				} else {
					x.Text = []string{m, w}
				}
				prev = x.Pitch
				n++
			}
			bar = append(bar, x)
		}
		bars = append(bars, bar)
		root := []int{50, 55, 57, 50}[b%4]
		piano = append(piano, []Note{{Pitch: root, Len: 8}, {Pitch: root + 7, Len: 8}})
	}
	// 붙임줄: 둘째 음에는 기호를 적지 않는다
	for b := 4; b+1 < len(bars); b += 6 {
		l, f := &bars[b][len(bars[b])-1], &bars[b+1][0]
		if l.Pitch >= 0 {
			l.Tie, f.Pitch, f.Text, f.Fing = true, l.Pitch, nil, ""
		}
	}
	if len(bars) > 5 {
		if x := &bars[3][0]; x.Pitch > 0 {
			for i, p := range ladder {
				if p == x.Pitch {
					x.Grace = ladder[(i+len(ladder)-1)%len(ladder)]
				}
			}
		}
	}
	s := Score{Title: title, Composer: "시험용", Tempo: 70, Fifths: 2, Parts: []Part{{Name: "Voice", Program: 52, Bars: bars}}}
	if !o.NoPiano {
		s.Parts = append(s.Parts, Part{Name: "Piano", Bars: piano, Chord: []int{4, 7}, Clef: "F"})
		for i := 0; i < o.Hidden; i++ {
			s.Parts = append(s.Parts, Part{Name: "Piano", Bars: piano, Chord: []int{4, 7}, Clef: "F", Hidden: true})
		}
	}
	return s
}

// Sample 은 의뢰서에 적힌 표본의 구조(87마디, 음 314개, B3~A5, 피아노 네 벌 중 셋 숨김, 기호 314, 노랫말 293)를 흉내 낸 시험용 악보다.
func Sample() Score {
	s := Make(52, "시험용 87마디", Options{Bars: 87, Marks: true, Lyrics: true, Hidden: 3})
	count := func() (n int) {
		for _, b := range s.Parts[0].Bars {
			for _, x := range b {
				if x.Pitch >= 0 {
					n++
				}
			}
		}
		return
	}
	bars := s.Parts[0].Bars
	bars[3][0].Grace = 0
	for b := 10; count() > 314; b = 10 + (b-9)%70 { // 음 하나를 앞 음에 합쳐 수를 맞춘다
		for i := 1; i < len(bars[b]); i++ {
			x, y := bars[b][i-1], bars[b][i]
			if x.Pitch >= 0 && y.Pitch >= 0 && !x.Tie && !y.Tie && y.Text != nil && x.Text != nil && x.Grace+y.Grace == 0 && (types[x.Len+y.Len] != "") {
				bars[b][i-1].Len += y.Len
				bars[b] = append(append([]Note{}, bars[b][:i]...), bars[b][i+1:]...)
				break
			}
		}
	}
	for b := 10; count() < 314; b++ {
		for i, x := range bars[b] {
			if x.Len == 4 && x.Pitch >= 0 && !x.Tie && x.Text != nil && x.Grace == 0 {
				y := x
				x.Len, y.Len = 2, 2
				bars[b] = append(append(append([]Note{}, bars[b][:i]...), x, y), bars[b][i+1:]...)
				break
			}
		}
	}
	// 기호는 모든 음에, 노랫말은 293개에만 적는다
	words, k, prev := 0, 0, -1
	syl := []rune(syllables)
	for _, b := range bars {
		for i := range b {
			if b[i].Pitch < 0 {
				continue
			}
			m, w := Mark(prev, b[i].Pitch), ""
			if m == "" {
				m = "ㅡ"
			}
			if k%15 != 7 && words < 293 {
				w = string(syl[k%len(syl)])
				words++
			}
			b[i].Text = []string{m, w}
			prev = b[i].Pitch
			k++
		}
	}
	return s
}
