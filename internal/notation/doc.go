// Package notation 은 MuseScore 원본과 MusicXML 을 같은 모양으로 읽어 견주고 분석한다.
// 기호의 뜻은 정하지 않는다. 글자는 원문 그대로 두고, 자리만 정확히 남긴다.
package notation

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
)

var ErrFormat = errors.New("악보 파일이 손상됐거나 지원하지 않는 형식입니다")

// Frac 은 4분음표를 1 로 본 정확한 길이다.
type Frac struct{ N, D int64 }

func gcd(a, b int64) int64 {
	for b != 0 {
		a, b = b, a%b
	}
	if a < 0 {
		return -a
	}
	return a
}
func F(n, d int64) Frac {
	if d == 0 {
		return Frac{0, 1}
	}
	if d < 0 {
		n, d = -n, -d
	}
	if n == 0 {
		return Frac{0, 1}
	}
	g := gcd(n, d)
	return Frac{n / g, d / g}
}
func (a Frac) Add(b Frac) Frac  { return F(a.N*b.D+b.N*a.D, a.D*b.D) }
func (a Frac) Sub(b Frac) Frac  { return F(a.N*b.D-b.N*a.D, a.D*b.D) }
func (a Frac) Mul(b Frac) Frac  { return F(a.N*b.N, a.D*b.D) }
func (a Frac) Less(b Frac) bool { return a.N*b.D < b.N*a.D }
func (a Frac) Float() float64   { return float64(a.N) / float64(max(a.D, 1)) }
func (a Frac) String() string   { return fmt.Sprintf("%d/%d", a.N, a.D) }

// Pos 는 음표의 자리다. 붙임줄로 이어진 음, 꾸밈음, 쉼표가 저마다 자기 자리를 가져서 빠진 가사가 뒤 기호를 밀지 않는다.
type Pos struct {
	Part    int  `json:"part"`
	Staff   int  `json:"staff"`
	Voice   int  `json:"voice"`
	Measure int  `json:"measure"`
	At      Frac `json:"-"`
	Chord   int  `json:"chord"`
	Grace   int  `json:"grace"` // 0 이면 꾸밈음이 아니다
}

func (p Pos) Key() string {
	return fmt.Sprintf("%d/%d/%d/%d/%s/%d/%d", p.Part, p.Staff, p.Voice, p.Measure, p.At, p.Chord, p.Grace)
}

// Sym 은 음표에 붙은 글자 하나다. Line 은 lyric:1, finger, string, bow, text 처럼 어디에 적혀 있었는지다.
type Sym struct {
	Line   string
	Raw    string
	Hidden bool
}

type Event struct {
	Pos
	ID       string // 원본 안의 식별자. MusicXML 은 note id, MuseScore 는 자리로 만든다
	Midi     int    // 실제로 들리는 높이. 쉼표는 -1
	Dur      Frac
	TieStart bool
	TieStop  bool
	Slur     bool // 이음줄이 여기서 시작
	Hidden   bool
	Syms     []Sym
}

func (e *Event) Rest() bool { return e.Midi < 0 }

type Part struct {
	Name       string
	Instrument string
	Program    int
	Hidden     bool
	Muted      bool
	Staves     int
	Shift      int // 기보음에서 실음까지의 반음 수
	Clef       string
}

type Measure struct {
	Label   string
	Beats   int
	Unit    int
	Fifths  int
	Len     Frac
	Repeat  bool // 되돌이표가 있다
	Tempos  []Tempo
	Section bool
}
type Tempo struct {
	At  Frac
	BPM float64
}

type Doc struct {
	Source   string // mscx, musicxml
	Version  string // 저장한 프로그램 버전
	Title    string
	Composer string
	Lyricist string
	Parts    []Part
	Measures []Measure
	Events   []*Event
	Chords   int // 코드 기호 수
}

// node 는 섞인 글자를 순서대로 남기는 작은 나무다.
type node struct {
	name string
	attr map[string]string
	kids []*node
	text string // 자식까지 이어 붙인 글자
}

func (n *node) kid(name string) *node {
	if n == nil {
		return nil
	}
	for _, k := range n.kids {
		if k.name == name {
			return k
		}
	}
	return nil
}
func (n *node) all(name string) (out []*node) {
	if n != nil {
		for _, k := range n.kids {
			if k.name == name {
				out = append(out, k)
			}
		}
	}
	return
}
func (n *node) val(path ...string) string {
	for _, p := range path {
		if n = n.kid(p); n == nil {
			return ""
		}
	}
	return strings.TrimSpace(n.text)
}
func (n *node) has(name string) bool { return n.kid(name) != nil }
func (n *node) num(def int, path ...string) int {
	v := n.val(path...)
	if v == "" {
		return def
	}
	f := 0.0
	if _, err := fmt.Sscanf(v, "%g", &f); err != nil {
		return def
	}
	return int(f)
}

const maxDoc = 48 << 20

func parse(b []byte) (*node, error) {
	if len(b) > maxDoc {
		return nil, ErrFormat
	}
	dec := xml.NewDecoder(bytes.NewReader(bytes.TrimPrefix(b, []byte("\xef\xbb\xbf"))))
	dec.CharsetReader = func(l string, r io.Reader) (io.Reader, error) {
		if strings.EqualFold(l, "utf-8") {
			return r, nil
		}
		return nil, ErrFormat
	}
	root := &node{}
	stack := []*node{root}
	total := 0
	for {
		t, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, ErrFormat
		}
		top := stack[len(stack)-1]
		switch t := t.(type) {
		case xml.Directive:
			if bytes.Contains(bytes.ToUpper(t), []byte("ENTITY")) {
				return nil, errors.New("외부 자료를 불러오는 선언이 들어 있어 열지 않았습니다")
			}
		case xml.StartElement:
			if total++; total > 3_000_000 || len(stack) > 100 {
				return nil, ErrFormat
			}
			n := &node{name: t.Name.Local}
			for _, a := range t.Attr {
				if n.attr == nil {
					n.attr = map[string]string{}
				}
				n.attr[a.Name.Local] = a.Value
			}
			top.kids = append(top.kids, n)
			stack = append(stack, n)
		case xml.EndElement:
			stack = stack[:len(stack)-1]
			if up := stack[len(stack)-1]; len(top.text) < 4096 && len(up.text) < 4096 && textual[up.name] {
				if top.name == "sym" && top.text != "" {
					up.text += ":" + top.text + ":"
				} else {
					up.text += top.text
				}
			}
		case xml.CharData:
			if len(top.text) < 4096 {
				top.text += string(t)
			}
		}
	}
	if len(root.kids) == 0 {
		return nil, ErrFormat
	}
	return root.kids[0], nil
}

// 안쪽 서식 꼬리표의 글자까지 이어 읽는 요소
var textual = map[string]bool{"text": true, "b": true, "i": true, "u": true, "font": true, "sub": true, "sup": true}

// settle 은 화음 안의 순서를 높이로 정하고 식별자를 채운다.
func (d *Doc) settle() {
	type k struct {
		p Pos
	}
	groups := map[k][]*Event{}
	for _, e := range d.Events {
		q := e.Pos
		q.Chord = 0
		groups[k{q}] = append(groups[k{q}], e)
	}
	for _, g := range groups {
		if len(g) > 1 {
			sort.SliceStable(g, func(i, j int) bool { return g[i].Midi < g[j].Midi })
			// 화음에 붙은 글자는 가장 높은 음 하나에 모은다
			top := g[len(g)-1]
			for i, e := range g {
				e.Chord = i
				if e != top {
					var keep []Sym
					for _, s := range e.Syms {
						if strings.HasPrefix(s.Line, "lyric") || s.Line == "text" {
							top.Syms = append(top.Syms, s)
						} else {
							keep = append(keep, s)
						}
					}
					e.Syms = keep
				}
			}
		}
	}
	sort.SliceStable(d.Events, func(i, j int) bool { return before(d.Events[i], d.Events[j]) })
	for _, e := range d.Events {
		if e.ID == "" {
			e.ID = e.Key()
		}
	}
}

func before(a, b *Event) bool {
	switch {
	case a.Part != b.Part:
		return a.Part < b.Part
	case a.Staff != b.Staff:
		return a.Staff < b.Staff
	case a.Voice != b.Voice:
		return a.Voice < b.Voice
	case a.Measure != b.Measure:
		return a.Measure < b.Measure
	case a.At != b.At:
		return a.At.Less(b.At)
	case a.Grace != b.Grace: // 꾸밈음이 본음보다 먼저다
		if a.Grace == 0 || b.Grace == 0 {
			return b.Grace == 0
		}
		return a.Grace < b.Grace
	}
	return a.Chord < b.Chord
}

// Line 은 한 파트에서 이어지는 한 성부다. 화음은 가장 높은 음만 남긴다. 쉼표도 들어 있다.
func (d *Doc) Line(part int) (out []*Event) {
	count := map[[2]int]int{}
	for _, e := range d.Events {
		if e.Part == part && !e.Rest() {
			count[[2]int{e.Staff, e.Voice}]++
		}
	}
	best, n := [2]int{1, 1}, 0
	for k, v := range count {
		if v > n || v == n && (k[0] < best[0] || k[0] == best[0] && k[1] < best[1]) {
			best, n = k, v
		}
	}
	for _, e := range d.Events {
		if e.Part == part && e.Staff == best[0] && e.Voice == best[1] {
			if k := len(out); k > 0 && e.Chord > 0 && out[k-1].Measure == e.Measure && out[k-1].At == e.At && out[k-1].Grace == e.Grace {
				out[k-1] = e
				continue
			}
			out = append(out, e)
		}
	}
	return out
}
