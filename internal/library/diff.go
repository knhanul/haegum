package library

import (
	"fmt"
	"path"
	"sort"
	"strings"
)

// File 은 스캔에서 찾은 파일, Known 은 DB 에 등록된 파일이다. Path 는 원본 그대로의 상대 경로.
type File struct {
	Path    string `json:"path"`
	Kind    string `json:"kind"`
	Size    int64  `json:"size"`
	MtimeMS int64  `json:"mtime"`
}
type Known struct {
	File
	ID      string
	Missing bool
	Lesson  string // 연결된 강의 제목(표시용)
}

type Candidate struct {
	MediaID string `json:"media_id"`
	Name    string `json:"name"`
	Reason  string `json:"reason"`
}

const (
	New      = "new"
	Changed  = "changed"
	Missing  = "missing"
	Returned = "returned" // 없어졌다가 같은 자리에 돌아온 파일
)

// Item 은 미리보기 한 줄이다. Path 는 서버에만 두고 API 응답에서는 뺀다.
type Item struct {
	ID          string      `json:"id"`
	Change      string      `json:"change"`
	File        File        `json:"file"`
	Name        string      `json:"name"`
	Folder      string      `json:"folder"`
	MediaID     string      `json:"media_id,omitempty"`
	Suggestion  *Suggestion `json:"suggestion,omitempty"`
	Reasons     []string    `json:"reasons,omitempty"`
	DuplicateOf string      `json:"duplicate_of,omitempty"`
	Relink      []Candidate `json:"relink,omitempty"`
	// Default 는 사용자가 고르지 않았을 때의 처리다: add, update, missing, skip
	Default string `json:"default_action"`
}

type Counts struct {
	Found     int `json:"found"`
	Videos    int `json:"videos"`
	Documents int `json:"documents"`
	New       int `json:"new"`
	Changed   int `json:"changed"`
	Missing   int `json:"missing"`
	Duplicate int `json:"duplicate"`
	Review    int `json:"review"`
	Unchanged int `json:"unchanged"`
}

const mtimeSlackMS = 2000 // SMB 와 파일시스템의 시각 정밀도 차이

// SameVersion 은 크기와 수정 시각이 등록한 때와 같은지 본다.
func SameVersion(size, mtime, wantSize, wantMtime int64) bool {
	d := mtime - wantMtime
	return size == wantSize && d <= mtimeSlackMS && d >= -mtimeSlackMS
}

func Diff(found []File, known []Known) ([]Item, Counts) {
	c := Counts{Found: len(found)}
	byPath := map[string]Known{}
	for _, k := range known {
		byPath[k.Path] = k
	}
	present := map[string]bool{}
	for _, f := range found {
		present[f.Path] = true
	}
	base := func(p string) string { return strings.ToLower(NFC(path.Base(p))) }

	sort.Slice(found, func(i, j int) bool { return NaturalKey(found[i].Path) < NaturalKey(found[j].Path) })
	items := []Item{}
	add := func(it Item) {
		it.ID = fmt.Sprintf("%s-%04d", it.Change, len(items)+1)
		it.Name, it.Folder = Stem(it.File.Path), Folder(it.File.Path)
		items = append(items, it)
	}
	for _, f := range found {
		if f.Kind == "video" {
			c.Videos++
		} else {
			c.Documents++
		}
		if k, ok := byPath[f.Path]; ok {
			switch {
			case !SameVersion(f.Size, f.MtimeMS, k.Size, k.MtimeMS):
				c.Changed++
				add(Item{Change: Changed, File: f, MediaID: k.ID, Default: "update"})
			case k.Missing:
				c.Changed++
				add(Item{Change: Returned, File: f, MediaID: k.ID, Default: "update"})
			default:
				c.Unchanged++
			}
			continue
		}
		c.New++
		it := Item{Change: New, File: f, Default: "add"}
		if f.Kind == "video" {
			s, reasons := Suggest(f.Path)
			it.Suggestion, it.Reasons = &s, reasons
		}
		if f.Size == 0 {
			it.Reasons = append(it.Reasons, "빈 파일(복사 중일 수 있음)")
		}
		// 같은 이름과 크기의 파일이 다른 자리에도 있으면 중복 후보
		for _, o := range found {
			if o.Path != f.Path && o.Kind == f.Kind && o.Size == f.Size && base(o.Path) == base(f.Path) {
				it.DuplicateOf = Stem(o.Path)
				if dir := Folder(o.Path); dir != "" {
					it.DuplicateOf = dir + " › " + it.DuplicateOf
				}
				c.Duplicate++
				break
			}
		}
		// 이동·이름 변경 후보는 알려만 주고 자동으로 합치지 않는다
		for _, k := range known {
			if k.Kind != f.Kind || present[k.Path] {
				continue
			}
			sameName, sameSize := base(k.Path) == base(f.Path), k.Size == f.Size
			reason := ""
			switch {
			case sameName && sameSize:
				reason = "이름과 크기가 같음"
			case sameName:
				reason = "이름이 같음"
			case sameSize:
				reason = "크기만 같음"
			default:
				continue
			}
			name := Stem(k.Path)
			if k.Lesson != "" {
				name = k.Lesson
			}
			it.Relink = append(it.Relink, Candidate{k.ID, name, reason})
		}
		if len(it.Reasons) > 0 {
			c.Review++
		}
		if len(it.Reasons) > 0 || it.DuplicateOf != "" || len(it.Relink) > 0 {
			it.Default = "skip"
		}
		add(it)
	}
	for _, k := range known {
		if !present[k.Path] && !k.Missing {
			c.Missing++
			add(Item{Change: Missing, File: k.File, MediaID: k.ID, Default: "missing"})
		}
	}
	return items, c
}
