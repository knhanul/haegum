// Package library 는 파일 이름을 강의 정보로 해석하고, 스캔 결과를 DB 와 비교한다.
package library

import (
	"path"
	"regexp"
	"strconv"
	"strings"

	"golang.org/x/text/unicode/norm"
)

// NFC 는 표시·비교용 문자열을 정규화한다. 파일을 여는 경로에는 쓰지 않는다(원본 바이트를 보존).
func NFC(s string) string { return norm.NFC.String(s) }

var digits = regexp.MustCompile(`\d+`)

// NaturalKey 는 숫자를 자리수를 맞춘 문자열로 바꿔 "2강 < 10강" 이 되게 한다.
func NaturalKey(s string) string {
	return digits.ReplaceAllStringFunc(strings.ToLower(NFC(s)), func(n string) string {
		n = strings.TrimLeft(n, "0")
		return strings.Repeat("0", max(0, 10-len(n))) + n
	})
}

// SortOrder 는 강의 번호와 파트로 만든 기본 순서다. 번호가 없으면 뒤로 간다.
func SortOrder(lessonNo, partNo *int) int {
	if lessonNo == nil {
		return 10_000_000
	}
	n := *lessonNo * 1000
	if partNo != nil {
		n += min(*partNo, 999)
	}
	return n
}

// ReasonType 은 이름에 "연주" 가 있어 강의와 연주를 가려야 한다는 뜻이다.
const ReasonType = "강의인지 연주인지 확인 필요"

var levels = []string{"입문", "기초", "초급", "중급", "고급"}

// CourseLevel 은 과정 이름에서 단계와 기본 순서를 찾는다.
func CourseLevel(title string) (string, int) {
	for i, l := range levels {
		if strings.Contains(title, l) {
			return l, (i + 1) * 10
		}
	}
	return "", 100
}

type Suggestion struct {
	CourseTitle string `json:"course_title"`
	Type        string `json:"lesson_type"`
	LessonNo    *int   `json:"lesson_no"`
	PartNo      *int   `json:"part_no"`
	WeekNo      *int   `json:"week_no"`
	Title       string `json:"title"`
	SongTitle   string `json:"song_title"`
}

var (
	lessonRe  = regexp.MustCompile(`(\d+)\s*강`)
	partRe    = regexp.MustCompile(`(?i)(\d+)\s*파트|(?:part|파트)\s*\.?\s*(\d+)`)
	weekRe    = regexp.MustCompile(`(\d+)\s*주차`)
	bracketRe = regexp.MustCompile(`^\s*[\[【]([^\]】]+)[\]】]\s*`)
	spaceRe   = regexp.MustCompile(`[\s_]+`)
)

func number(re *regexp.Regexp, s string) *int {
	for i, g := range re.FindStringSubmatch(s) {
		if i == 0 || g == "" {
			continue
		}
		if n, err := strconv.Atoi(g); err == nil && n > 0 && n < 10_000 {
			return &n
		}
	}
	return nil
}

// Stem 은 확장자를 뗀 표시용 이름이다.
func Stem(rel string) string {
	b := path.Base(rel)
	return strings.TrimSpace(spaceRe.ReplaceAllString(NFC(strings.TrimSuffix(b, path.Ext(b))), " "))
}

// Folder 는 표시용 상위 폴더 이름이다. 루트에 있으면 빈 문자열.
func Folder(rel string) string {
	d := path.Dir(rel)
	if d == "." {
		return ""
	}
	return strings.ReplaceAll(NFC(d), "/", " › ")
}

// Suggest 는 폴더와 파일 이름으로 강의 정보를 제안한다. reasons 가 있으면 사람이 확인해야 한다.
func Suggest(rel string) (s Suggestion, reasons []string) {
	stem := Stem(rel)
	s.Title = stem
	if m := bracketRe.FindStringSubmatch(stem); m != nil {
		s.SongTitle = strings.TrimSpace(m[1])
	}
	s.LessonNo, s.PartNo, s.WeekNo = number(lessonRe, stem), number(partRe, stem), number(weekRe, stem)

	dirs := []string{}
	if d := path.Dir(rel); d != "." {
		dirs = strings.Split(NFC(d), "/")
	}
	// 과정: 파일에 가까운 폴더부터 단계 이름을 찾고, 없으면 파일 이름, 그래도 없으면 맨 위 폴더
	for i := len(dirs) - 1; i >= 0 && s.CourseTitle == ""; i-- {
		s.CourseTitle, _ = CourseLevel(dirs[i])
	}
	if s.CourseTitle == "" {
		s.CourseTitle, _ = CourseLevel(stem)
	}
	if s.CourseTitle == "" && len(dirs) > 0 {
		s.CourseTitle = strings.TrimSpace(dirs[0])
	}
	if s.CourseTitle == "" {
		s.CourseTitle = "기타"
		reasons = append(reasons, "과정을 알 수 없음")
	}

	s.Type = "lecture"
	inPerf := false
	for _, d := range dirs {
		inPerf = inPerf || strings.Contains(d, "연주")
	}
	nameHasPerf := strings.Contains(stem, "연주")
	switch {
	case inPerf:
		s.Type = "performance"
	case s.LessonNo != nil:
		if nameHasPerf {
			reasons = append(reasons, ReasonType)
		}
	case nameHasPerf:
		s.Type = "performance"
		reasons = append(reasons, ReasonType)
	default:
		reasons = append(reasons, "강의 번호를 찾지 못함")
	}
	return s, reasons
}
