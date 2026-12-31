// Package fingering 은 확인한 사례만으로 운지 후보를 고른다. 확률을 말하지 않고, 몇 곡이 같은 자리에서 같은 기호를 썼는지만 센다.
package fingering

import (
	"fmt"
	"sort"

	"github.com/knhanul/haegum/internal/notation"
)

// 초기 운영값. 정답 확률이 아니다
const (
	EnoughSongs = 3
	EnoughShare = 0.8
)

const (
	Sufficient = "sufficient" // 근거 충분
	Review     = "review"     // 검토 필요
	Weak       = "weak"       // 근거 부족
	Held       = "held"       // 보류
)

// Spot 은 음 하나와 그 둘레다.
type Spot struct {
	NoteID  string  `json:"note_id"`
	Measure int     `json:"measure"`
	At      float64 `json:"at"`
	Midi    int     `json:"midi"`
	Prev    *int    `json:"-"` // 앞 음에서 온 반음 수
	Next    *int    `json:"-"`
	Beat    int     `json:"-"`
	Fifths  int     `json:"-"`
	PrevID  string  `json:"-"`
	Grace   bool    `json:"grace,omitempty"`
}

func (s Spot) Context() string {
	return fmt.Sprintf("%d/%s/%s", s.Midi, iv(s.Prev), iv(s.Next))
}
func iv(p *int) string {
	if p == nil {
		return "-"
	}
	return fmt.Sprint(*p)
}

// Spots 는 한 파트의 선율을 따라가며 둘레를 붙인다. 붙임줄로 이어진 음은 새로 잡는 음이 아니라서 뺀다.
func Spots(d *notation.Doc, part int) (out []Spot) {
	var last *notation.Event // 마지막 본음
	lastID := ""
	open := -1 // 다음 음을 기다리는 자리
	for _, e := range d.Line(part) {
		if e.Rest() {
			last, open, lastID = nil, -1, ""
			continue
		}
		if e.TieStop {
			continue
		}
		s := Spot{NoteID: e.ID, Measure: e.Measure, At: e.At.Float(), Midi: e.Midi, Beat: 2, PrevID: lastID, Grace: e.Grace > 0}
		if e.At.N == 0 {
			s.Beat = 0
		} else if e.At.D == 1 {
			s.Beat = 1
		}
		if e.Measure < len(d.Measures) {
			s.Fifths = d.Measures[e.Measure].Fifths
		}
		if last != nil {
			v := e.Midi - last.Midi
			s.Prev = &v
		}
		if e.Grace == 0 {
			if open >= 0 {
				v := e.Midi - out[open].Midi
				out[open].Next = &v
			}
			open = len(out)
			last, lastID = e, e.ID
		}
		out = append(out, s)
	}
	return out
}

// Case 는 사람이 확인한 사례다.
type Case struct {
	Spot
	Origin    string // 같은 곡의 사본과 편곡은 같은 값
	PieceID   string
	VersionID string
	Title     string
	PrevRaw   string
	Raw       string
	User      bool
}

type Source struct {
	PieceID   string `json:"piece_id"`
	VersionID string `json:"version_id"`
	NoteID    string `json:"note_id"`
	Title     string `json:"title"`
	Measure   int    `json:"measure"`
	User      bool   `json:"user"`
}

type Candidate struct {
	Raw      string   `json:"raw"`
	Songs    int      `json:"songs"`  // 이 기호를 쓴 곡 수(곡마다 한 표)
	OutOf    int      `json:"out_of"` // 같은 조건의 자리가 있는 곡 수
	Count    int      `json:"count"`  // 나온 횟수
	Level    string   `json:"level"`  // personal same similar chart chart_alt pitch
	Reasons  []string `json:"reasons"`
	Sources  []Source `json:"sources"`
	Rejected bool     `json:"rejected"`
}

type Result struct {
	Status     string      `json:"status"`
	Hold       string      `json:"hold"` // 보류한 까닭
	Candidates []Candidate `json:"candidates"`
}

// Chart 는 운지표의 한 칸이다.
type Chart struct{ Raw, Alt string }

// Draftable 은 초안으로 넣어도 되는 자리다. 사람이 정한 사례나 운지표에서 나온 후보가 맨 앞이고 갈리지 않았을 때만이다.
// 높이만 같은 사례는 앞뒤가 달라 초안에 쓰지 않는다.
func (r Result) Draftable() bool {
	return len(r.Candidates) > 0 && !r.Candidates[0].Rejected && r.Status != Held && r.Candidates[0].Level != "pitch"
}

type Dict struct {
	byMidi map[int][]*Case
	Same   map[string]string // 바꿔 써도 되는 기호 → 대표 기호
	Chart  map[int]Chart     // 사용자가 적은 운지표. 사례가 없는 음의 기본 운지로 쓴다
	Low    int               // 두 줄로 낼 수 있는 가장 낮은 음. 모르면 0
}

func NewDict(cases []*Case) *Dict {
	d := &Dict{byMidi: map[int][]*Case{}}
	for _, c := range cases {
		d.byMidi[c.Midi] = append(d.byMidi[c.Midi], c)
	}
	return d
}

func eq(a, b *int) bool { return a == nil && b == nil || a != nil && b != nil && *a == *b }
func dir(p *int) int {
	switch {
	case p == nil:
		return 9
	case *p > 0:
		return 1
	case *p < 0:
		return -1
	}
	return 0
}

type tally struct {
	total int
	list  []Candidate
	tie   bool // 곡 안에서 갈린 표가 있다
}

// vote 는 곡마다 한 표로 센다. 한 곡 안에서 갈리면 그 곡의 표는 어느 쪽에도 주지 않는다.
func vote(cases []*Case, level string) tally {
	song := map[string]map[string]int{}
	count := map[string]int{}
	src := map[string][]Source{}
	seen := map[string]map[string]bool{}
	for _, c := range cases {
		if song[c.Origin] == nil {
			song[c.Origin] = map[string]int{}
		}
		song[c.Origin][c.Raw]++
		count[c.Raw]++
		if seen[c.Raw] == nil {
			seen[c.Raw] = map[string]bool{}
		}
		if !seen[c.Raw][c.Origin] && len(src[c.Raw]) < 8 { // 곡마다 한 곳씩 보여 준다
			seen[c.Raw][c.Origin] = true
			src[c.Raw] = append(src[c.Raw], Source{c.PieceID, c.VersionID, c.NoteID, c.Title, c.Measure, c.User})
		}
	}
	t := tally{total: len(song)}
	songs := map[string]int{}
	for _, m := range song {
		best, n, tie := "", 0, false
		for r, k := range m {
			if k > n {
				best, n, tie = r, k, false
			} else if k == n {
				tie = true
			}
		}
		if tie {
			t.tie = true
			continue
		}
		songs[best]++
	}
	for r, n := range count {
		t.list = append(t.list, Candidate{Raw: r, Songs: songs[r], OutOf: t.total, Count: n, Level: level, Sources: src[r]})
	}
	sort.Slice(t.list, func(i, j int) bool {
		a, b := t.list[i], t.list[j]
		if a.Songs != b.Songs {
			return a.Songs > b.Songs
		}
		if a.Count != b.Count {
			return a.Count > b.Count
		}
		return a.Raw < b.Raw
	})
	return t
}

// Recommend 는 개인 확정 → 같은 진행 → 비슷한 진행 → 같은 높이 순서로 후보를 모은다.
// skip 은 평가할 때 빼는 곡, prevRaw 는 직전 운지, rejected 는 이 자리에서 거절한 기호다.
func (d *Dict) Recommend(s Spot, prevRaw, skip string, rejected map[string]bool) Result {
	if d.Low > 0 && s.Midi < d.Low {
		return Result{Status: Held, Hold: "조율한 두 줄로 낼 수 없는 낮은 음입니다", Candidates: []Candidate{}}
	}
	var personal, same, similar, pitch []*Case
	for _, c := range d.byMidi[s.Midi] {
		if skip != "" && c.Origin == skip {
			continue
		}
		pitch = append(pitch, c)
		switch {
		case eq(c.Prev, s.Prev) && eq(c.Next, s.Next):
			same = append(same, c)
			if c.User {
				personal = append(personal, c)
			}
			similar = append(similar, c)
		case eq(c.Prev, s.Prev) && dir(c.Next) == dir(s.Next):
			similar = append(similar, c)
		}
	}
	chart, listed := d.Chart[s.Midi]
	if len(pitch) == 0 && !listed {
		return Result{Status: Held, Hold: "확인한 악보에 같은 높이의 사례가 없습니다", Candidates: []Candidate{}}
	}
	mine := vote(personal, "personal")
	ctx := vote(same, "same")
	if ctx.total < EnoughSongs { // 같은 진행의 곡이 모자라면 앞 음정이 같고 나아가는 쪽이 같은 자리까지 넓힌다
		if wide := vote(similar, "similar"); wide.total > ctx.total {
			ctx = wide
		}
	}
	one := vote(pitch, "pitch")
	preferPrev(&ctx, similar, prevRaw)

	res := Result{Candidates: []Candidate{}}
	have := map[string]bool{}
	var back []Candidate
	sheet := tally{}
	if listed {
		sheet.list = append(sheet.list, Candidate{Raw: chart.Raw, Level: "chart", Sources: []Source{}})
		if chart.Alt != "" {
			sheet.list = append(sheet.list, Candidate{Raw: chart.Alt, Level: "chart_alt", Sources: []Source{}})
		}
	}
	for _, t := range []tally{mine, ctx, sheet, one} {
		for _, c := range t.list {
			if have[c.Raw] || len(res.Candidates)+len(back) >= 3 {
				continue
			}
			have[c.Raw] = true
			c.Reasons = reasons(s, c, prevRaw)
			if rejected[c.Raw] {
				c.Rejected = true
				back = append(back, c)
				continue
			}
			res.Candidates = append(res.Candidates, c)
		}
	}
	res.Candidates = append(res.Candidates, back...)
	top := res.Candidates[0]
	canon := func(r string) string {
		if v := d.Same[r]; v != "" {
			return v
		}
		return r
	}
	switch {
	case top.Rejected:
		res.Status, res.Hold = Held, "남은 후보를 모두 거절했습니다"
	case top.Level == "chart" || top.Level == "chart_alt":
		res.Status = Review
	case len(mine.list) > 1 && mine.list[0].Songs == mine.list[1].Songs && canon(mine.list[0].Raw) != canon(mine.list[1].Raw):
		res.Status, res.Hold = Held, "직접 확정한 운지가 서로 다릅니다"
	case len(mine.list) == 0 && len(ctx.list) > 1 && ctx.list[0].Songs == ctx.list[1].Songs && canon(ctx.list[0].Raw) != canon(ctx.list[1].Raw):
		res.Status, res.Hold = Held, "같은 진행에서 쓴 운지가 반반으로 갈립니다"
	case ctx.total >= EnoughSongs && len(ctx.list) > 0 && support(ctx, canon(top.Raw), canon) >= EnoughShare:
		res.Status = Sufficient
	case len(mine.list) > 0 || len(ctx.list) > 0 && ctx.list[0].Songs > 0:
		res.Status = Review
	case one.total >= EnoughSongs && support(one, canon(top.Raw), canon) >= EnoughShare:
		res.Status = Review
	default:
		res.Status = Weak
	}
	return res
}

func support(t tally, raw string, canon func(string) string) float64 {
	n := 0
	for _, c := range t.list {
		if canon(c.Raw) == raw {
			n += c.Songs
		}
	}
	return float64(n) / float64(max(t.total, 1))
}

// preferPrev 는 표가 같을 때만 직전 운지까지 같은 쪽을 앞에 둔다.
func preferPrev(t *tally, cases []*Case, prevRaw string) {
	if prevRaw == "" || len(t.list) < 2 || t.list[0].Songs != t.list[1].Songs {
		return
	}
	n := map[string]map[string]bool{}
	for _, c := range cases {
		if c.PrevRaw == prevRaw {
			if n[c.Raw] == nil {
				n[c.Raw] = map[string]bool{}
			}
			n[c.Raw][c.Origin] = true
		}
	}
	sort.SliceStable(t.list, func(i, j int) bool {
		a, b := t.list[i], t.list[j]
		return a.Songs > b.Songs || a.Songs == b.Songs && len(n[a.Raw]) > len(n[b.Raw])
	})
}

func reasons(s Spot, c Candidate, prevRaw string) (out []string) {
	from := func() string {
		switch {
		case s.Prev == nil:
			return "쉼표 뒤 첫 음"
		case *s.Prev == 0:
			return "앞 음과 같은 높이로 이어지는 자리"
		case *s.Prev > 0:
			return fmt.Sprintf("앞 음에서 %s 올라오는 진행", semis(*s.Prev))
		}
		return fmt.Sprintf("앞 음에서 %s 내려오는 진행", semis(-*s.Prev))
	}
	to := func(exact bool) string {
		switch {
		case s.Next == nil:
			return "뒤에 쉼표가 옵니다"
		case *s.Next == 0:
			return "다음 음도 같은 높이입니다"
		}
		word, n := "올라갑니다", *s.Next
		if n < 0 {
			word, n = "내려갑니다", -n
		}
		if exact {
			return fmt.Sprintf("다음 음으로 %s %s", semis(n), word)
		}
		return "다음 음으로 " + word
	}
	switch c.Level {
	case "personal":
		out = append(out, "내가 확정한 운지: "+from(), to(true))
	case "same":
		out = append(out, "똑같은 진행: "+from(), to(true))
	case "similar":
		out = append(out, "비슷한 진행: "+from(), to(false))
	case "chart":
		out = append(out, "운지표에 적은 기본 운지입니다")
	case "chart_alt":
		out = append(out, "운지표에 적은 다른 자리의 운지입니다")
	default:
		out = append(out, "높이만 같은 자리입니다. 앞뒤 진행은 다릅니다")
	}
	return out
}

func semis(n int) string {
	names := map[int]string{1: "반음", 2: "온음", 3: "단3도", 4: "장3도", 5: "완전4도", 7: "완전5도", 12: "한 옥타브"}
	if v := names[n]; v != "" {
		return v
	}
	return fmt.Sprintf("반음 %d개", n)
}

// ---- 평가 ----

type Eval struct {
	Songs     int  `json:"songs"`
	Notes     int  `json:"notes"`
	Offered   int  `json:"offered"` // 후보를 낸 음
	Top1      int  `json:"top1"`    // 첫 후보가 맞은 음
	Top3      int  `json:"top3"`
	Held      int  `json:"held"`
	Enough    int  `json:"enough"` // 근거 충분으로 표시한 음
	EnoughHit int  `json:"enough_hit"`
	Base      int  `json:"base"`      // 높이별로 가장 흔한 기호만 쓴 방식이 같은 음에서 맞은 수
	Overwrite int  `json:"overwrite"` // 원본이나 잠근 운지를 덮어쓴 수. 0 이어야 한다
	Verified  bool `json:"verified"`  // 표본이 모자라면 미검증
}

// Evaluate 는 한 곡의 기호를 가리고 나머지 곡으로 맞혀 본다. 같은 곡의 편곡과 사본도 함께 뺀다.
func (d *Dict) Evaluate() (e Eval) {
	bySong := map[string][]*Case{}
	for _, l := range d.byMidi {
		for _, c := range l {
			bySong[c.Origin] = append(bySong[c.Origin], c)
		}
	}
	e.Songs = len(bySong)
	canon := func(r string) string {
		if v := d.Same[r]; v != "" {
			return v
		}
		return r
	}
	for origin, list := range bySong {
		mode := map[int]string{}
		for _, c := range list {
			e.Notes++
			r := d.Recommend(c.Spot, c.PrevRaw, origin, nil)
			if len(r.Candidates) == 0 || r.Status == Held {
				e.Held++
				continue
			}
			e.Offered++
			for i, k := range r.Candidates {
				if canon(k.Raw) == canon(c.Raw) {
					e.Top3++
					if i == 0 {
						e.Top1++
					}
					break
				}
			}
			if r.Status == Sufficient {
				e.Enough++
				if canon(r.Candidates[0].Raw) == canon(c.Raw) {
					e.EnoughHit++
				}
			}
			m, ok := mode[c.Midi]
			if !ok {
				var rest []*Case
				for _, x := range d.byMidi[c.Midi] {
					if x.Origin != origin {
						rest = append(rest, x)
					}
				}
				if t := vote(rest, "pitch"); len(t.list) > 0 {
					m = t.list[0].Raw
				}
				mode[c.Midi] = m
			}
			if canon(m) == canon(c.Raw) {
				e.Base++
			}
		}
	}
	e.Verified = e.Songs >= 10 && e.Notes >= 500
	return e
}
