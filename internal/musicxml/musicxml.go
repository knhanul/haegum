// Package musicxml 은 올라온 MusicXML 을 안전하게 받아들인다.
// 외부 엔티티를 쓰는 문서와 과대 압축 파일을 거절하고, 음표와 마디에 식별자를 붙인다.
package musicxml

import (
	"archive/zip"
	"bytes"
	"cmp"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const (
	MaxXML     = 16 << 20
	maxEntries = 200
	maxDepth   = 64
)

var (
	ErrFormat   = errors.New("MusicXML 파일이 아니거나 손상되었습니다")
	ErrEntity   = errors.New("외부 자료를 불러오는 선언이 들어 있어 열지 않았습니다")
	ErrTimewise = errors.New("마디 순서(timewise) MusicXML 은 지원하지 않습니다. 파트 순서(partwise)로 내보내 주세요")
	ErrTooLarge = errors.New("악보 파일이 너무 큽니다")
)

func IsZip(b []byte) bool { return bytes.HasPrefix(b, []byte("PK\x03\x04")) }

// Extract 는 MXL 이면 압축을 풀어 대표 악보를, 아니면 그대로 돌려준다.
func Extract(b []byte) ([]byte, error) {
	if !IsZip(b) {
		if len(b) > MaxXML {
			return nil, ErrTooLarge
		}
		return b, nil
	}
	z, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil || len(z.File) > maxEntries {
		return nil, ErrFormat
	}
	read := func(name string) ([]byte, error) {
		for _, f := range z.File {
			if f.Name != name {
				continue
			}
			r, err := f.Open()
			if err != nil {
				return nil, ErrFormat
			}
			defer r.Close()
			// 머리말에 적힌 크기는 믿지 않고 실제로 읽은 양으로 막는다
			out, err := io.ReadAll(io.LimitReader(r, MaxXML+1))
			if err != nil {
				return nil, ErrFormat
			}
			if len(out) > MaxXML {
				return nil, ErrTooLarge
			}
			return out, nil
		}
		return nil, ErrFormat
	}
	root := ""
	if c, err := read("META-INF/container.xml"); err == nil {
		var doc struct {
			Files []struct {
				Path string `xml:"full-path,attr"`
			} `xml:"rootfiles>rootfile"`
		}
		if xml.Unmarshal(c, &doc) == nil && len(doc.Files) > 0 {
			root = doc.Files[0].Path
		}
	}
	if root == "" {
		for _, f := range z.File {
			ext := strings.ToLower(path.Ext(f.Name))
			if !strings.HasPrefix(f.Name, "META-INF/") && (ext == ".xml" || ext == ".musicxml") {
				root = f.Name
				break
			}
		}
	}
	if root == "" || strings.Contains(root, "..") || path.IsAbs(root) {
		return nil, ErrFormat
	}
	return read(root)
}

type edit struct {
	at  int
	ins string
	cut int
}

// Normalize 는 문서를 끝까지 읽어 검사하고, 문서 형식 선언을 빼고, id 가 없거나 겹치는 음표와 마디에 새 id 를 붙인다.
// 나머지 내용은 한 글자도 바꾸지 않는다.
func Normalize(src []byte) ([]byte, error) {
	src = bytes.TrimPrefix(src, []byte("\xef\xbb\xbf"))
	if len(src) > MaxXML {
		return nil, ErrTooLarge
	}
	dec := xml.NewDecoder(bytes.NewReader(src))
	dec.CharsetReader = func(label string, r io.Reader) (io.Reader, error) {
		if strings.EqualFold(label, "utf-8") || strings.EqualFold(label, "us-ascii") {
			return r, nil
		}
		return nil, ErrFormat
	}
	var edits []edit
	used := map[string]bool{}
	type want struct {
		at     int
		prefix string
	}
	var need []want
	depth, root, parts := 0, "", 0
	for {
		from := int(dec.InputOffset())
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, ErrFormat
		}
		switch t := tok.(type) {
		case xml.Directive:
			if bytes.Contains(bytes.ToUpper(t), []byte("ENTITY")) {
				return nil, ErrEntity
			}
			edits = append(edits, edit{at: from, cut: int(dec.InputOffset()) - from})
		case xml.StartElement:
			if depth++; depth > maxDepth {
				return nil, ErrFormat
			}
			name := t.Name.Local
			if root == "" {
				root = name
				if name == "score-timewise" {
					return nil, ErrTimewise
				}
				if name != "score-partwise" {
					return nil, ErrFormat
				}
			}
			if name == "part" && depth == 2 {
				parts++
			}
			if name != "note" && name != "measure" {
				continue
			}
			id := ""
			for _, a := range t.Attr {
				if a.Name.Local == "id" && a.Name.Space == "" {
					id = a.Value
				}
			}
			if id != "" && !used[id] {
				used[id] = true
				continue
			}
			at := from + 1 + len(name)
			if id != "" { // 겹치는 id 는 지우고 새로 붙인다
				tag := src[from:dec.InputOffset()]
				i := bytes.Index(tag, []byte(` id="`+id+`"`))
				if i < 0 {
					return nil, ErrFormat
				}
				edits = append(edits, edit{at: from + i, cut: len(id) + 6})
			}
			need = append(need, want{at, name[:1]})
		case xml.EndElement:
			depth--
		}
	}
	if root == "" || parts == 0 {
		return nil, ErrFormat
	}
	n := map[string]int{}
	for _, w := range need {
		for {
			n[w.prefix]++
			if id := fmt.Sprint(w.prefix, n[w.prefix]); !used[id] {
				used[id] = true
				edits = append(edits, edit{at: w.at, ins: ` id="` + id + `"`})
				break
			}
		}
	}
	return apply(src, edits), nil
}

func apply(src []byte, edits []edit) []byte {
	// 편집은 위치 순서로 모이지 않으므로 정렬한다. 같은 자리에서는 넣기가 먼저다
	slices.SortFunc(edits, func(a, b edit) int { return cmp.Or(cmp.Compare(a.at, b.at), cmp.Compare(a.cut, b.cut)) })
	out := make([]byte, 0, len(src)+len(edits)*10)
	pos := 0
	for _, e := range edits {
		out = append(out, src[pos:e.at]...)
		out = append(out, e.ins...)
		pos = e.at + e.cut
	}
	return append(out, src[pos:]...)
}

var (
	zeroDiv  = regexp.MustCompile(`<divisions>\s*0\s*</divisions>`)
	anyDiv   = regexp.MustCompile(`<divisions>\s*(\d+)\s*</divisions>`)
	duration = regexp.MustCompile(`<duration>\s*(\d+)\s*</duration>`)
	oneNote  = regexp.MustCompile(`(?s)<note[ >].*?</note>`)
	noteType = regexp.MustCompile(`<type>(breve|whole|half|quarter|eighth|16th|32nd)</type>`)
)

// RepairDivisions 는 온음표나 2분음표만 있는 쪽에서 인식기가 divisions 를 0 으로 적는 것을 고친다.
// 음표의 종류와 길이를 견주어 한 박이 정수가 되도록 길이를 모두 같은 배수로 늘린다.
func RepairDivisions(src []byte) []byte {
	if !zeroDiv.Match(src) {
		return src
	}
	quarters := map[string]float64{"breve": 8, "whole": 4, "half": 2, "quarter": 1, "eighth": 0.5, "16th": 0.25, "32nd": 0.125}
	for _, n := range oneNote.FindAll(src, -1) {
		d, t := duration.FindSubmatch(n), noteType.FindSubmatch(n)
		if d == nil || t == nil || bytes.Contains(n, []byte("<dot")) || bytes.Contains(n, []byte("<time-modification")) {
			continue
		}
		dur, _ := strconv.Atoi(string(d[1]))
		div := float64(dur) / quarters[string(t[1])]
		if dur < 1 {
			continue
		}
		for k := 1; k <= 8; k *= 2 {
			if v := div * float64(k); v == math.Trunc(v) {
				scale := func(re *regexp.Regexp, tag string) func([]byte) []byte {
					return func(m []byte) []byte {
						n, _ := strconv.Atoi(string(re.FindSubmatch(m)[1]))
						if n *= k; n == 0 && tag == "divisions" {
							n = int(v)
						}
						return fmt.Appendf(nil, "<%s>%d</%s>", tag, n, tag)
					}
				}
				src = anyDiv.ReplaceAllFunc(src, scale(anyDiv, "divisions"))
				return duration.ReplaceAllFunc(src, scale(duration, "duration"))
			}
		}
	}
	return zeroDiv.ReplaceAll(src, []byte("<divisions>1</divisions>"))
}

// Merge 는 쪽마다 따로 인식한 결과를 파트별로 이어 붙인다. 파트 수가 다르면 앞에서부터 맞는 파트만 잇는다.
func Merge(pages [][]byte) ([]byte, error) {
	if len(pages) == 0 {
		return nil, ErrFormat
	}
	if len(pages) == 1 {
		return pages[0], nil
	}
	first, err := partRanges(pages[0])
	if err != nil {
		return nil, err
	}
	extra := make([][]byte, len(first))
	for _, p := range pages[1:] {
		r, err := partRanges(p)
		if err != nil {
			return nil, err
		}
		for i := range min(len(r), len(first)) {
			extra[i] = append(extra[i], p[r[i][0]:r[i][1]]...)
		}
	}
	var out []byte
	pos := 0
	for i, r := range first {
		out = append(out, pages[0][pos:r[1]]...)
		out = append(out, extra[i]...)
		pos = r[1]
	}
	return append(out, pages[0][pos:]...), nil
}

// partRanges 는 각 part 요소의 안쪽 내용이 있는 바이트 범위다.
func partRanges(b []byte) (out [][2]int, err error) {
	dec := xml.NewDecoder(bytes.NewReader(b))
	depth := 0
	for {
		from := int(dec.InputOffset())
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, ErrFormat
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if depth++; depth == 2 && t.Name.Local == "part" {
				out = append(out, [2]int{int(dec.InputOffset()), 0})
			}
		case xml.EndElement:
			if depth == 2 && t.Name.Local == "part" {
				out[len(out)-1][1] = from
			}
			depth--
		}
	}
	if len(out) == 0 {
		return nil, ErrFormat
	}
	return out, nil
}
