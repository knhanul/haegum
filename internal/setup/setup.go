// Package setup 은 화면에서 하는 첫 등록(스캔 반영, 교재 쪽 연결)을 서버 안의 명령으로 끝낸다.
// 화면과 같은 저장소 함수를 쓰며, 이미 등록하거나 연결한 것은 건드리지 않는다.
package setup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"slices"
	"strings"

	"github.com/knhanul/haegum/data"
	"github.com/knhanul/haegum/internal/library"
	"github.com/knhanul/haegum/internal/store"
)

// Run 은 새 파일을 등록하고 교재 쪽표를 연결한 뒤 한 일을 out 에 적는다.
// performances 는 강의가 아니라 연주로 등록할 영상으로, 적은 낱말이 이름에 모두 들어 있는 파일 하나를 뜻한다.
func Run(ctx context.Context, db *store.DB, files []library.File, performances []string, out io.Writer) error {
	if err := register(ctx, db, files, performances, out); err != nil {
		return err
	}
	names, err := fs.Glob(data.Textbooks, "*.json")
	if err != nil {
		return err
	}
	var errs []error
	for _, name := range names {
		raw, err := data.Textbooks.ReadFile(name)
		if err != nil {
			return err
		}
		errs = append(errs, link(ctx, db, string(raw), out))
	}
	return errors.Join(append(errs, db.SyncPieces(ctx))...)
}

func register(ctx context.Context, db *store.DB, files []library.File, performances []string, out io.Writer) error {
	performance := map[string]bool{}
	for _, want := range performances {
		p, err := findVideo(files, want)
		if err != nil {
			return err
		}
		performance[p] = true
	}
	items, _, err := db.CompareFiles(ctx, files)
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(items, func(it library.Item) bool { return blocked(it) == "" }) {
		fmt.Fprintln(out, "등록: 새로 등록할 파일이 없습니다")
		return report(items, out)
	}

	id, err := db.StartScan(ctx)
	if errors.Is(err, store.ErrConflict) {
		return errors.New("화면에서 스캔하는 중입니다. 끝난 뒤 다시 실행하세요")
	}
	if err != nil {
		return err
	}
	if err := db.FinishScan(ctx, id, files); err != nil {
		return errors.Join(err, db.FailScan(context.WithoutCancel(ctx), id, "관리 명령이 스캔을 마치지 못함"))
	}
	run, err := db.Scan(ctx, id)
	if err != nil {
		return err
	}
	decisions := make([]store.Decision, len(run.Items))
	for i, it := range run.Items {
		dec := store.Decision{ItemID: it.ID, Action: "skip"}
		if blocked(it) == "" {
			dec.Action = "add"
			kind := "PDF"
			if s := it.Suggestion; s != nil {
				if performance[it.File.Path] {
					s.Type = "performance"
				}
				dec.Suggestion = s
				kind = map[string]string{"lecture": "강의", "performance": "연주"}[s.Type] + " · " + s.CourseTitle
			}
			fmt.Fprintf(out, "  + [%s] %s\n", kind, it.Name)
		}
		decisions[i] = dec
	}
	res, err := db.ApplyScan(ctx, id, decisions)
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "등록: %d개, 건너뜀 %d개\n", res.Added, res.Skipped)
	return report(run.Items, out)
}

// blocked 는 이 명령이 등록하지 않고 화면의 판단에 맡길 이유다. 비어 있으면 등록한다.
func blocked(it library.Item) string {
	if it.Change != library.New {
		return map[string]string{library.Changed: "내용이 바뀐 파일", library.Missing: "없어진 파일", library.Returned: "돌아온 파일"}[it.Change]
	}
	if it.DuplicateOf != "" {
		return "같은 파일로 보임: " + it.DuplicateOf
	}
	if len(it.Relink) > 0 {
		return "이미 등록한 자료가 옮겨진 것으로 보임"
	}
	for _, r := range it.Reasons {
		if r != library.ReasonType { // 강의와 연주 구분은 performances 로 정한다
			return r
		}
	}
	return ""
}

func report(items []library.Item, out io.Writer) error {
	for _, it := range items {
		if why := blocked(it); why != "" {
			fmt.Fprintf(out, "  ! 건너뜀 %s (%s)\n", it.Name, why)
		}
	}
	return nil
}

func findVideo(files []library.File, want string) (string, error) {
	words := strings.Fields(library.NFC(want))
	var found, names []string
	for _, f := range files {
		stem := library.Stem(f.Path)
		if f.Kind == "video" && len(words) > 0 && !slices.ContainsFunc(words, func(w string) bool { return !strings.Contains(stem, w) }) {
			found, names = append(found, f.Path), append(names, stem)
		}
	}
	if len(found) != 1 {
		return "", fmt.Errorf("연주로 정할 영상 %q 이 %d개입니다. 하나만 찾도록 낱말을 바꾸세요: %s", want, len(found), strings.Join(names, " | "))
	}
	return found[0], nil
}

// link 는 쪽표 하나를 그 과정의 교재에 연결한다. 이 교재가 이미 연결된 강의는 사용자가 정한 것으로 보고 넘어간다.
func link(ctx context.Context, db *store.DB, content string, out io.Writer) error {
	var book struct{ Title, Course, Document string }
	if err := json.Unmarshal([]byte(content), &book); err != nil {
		return err
	}
	fail := func(format string, a ...any) error { return fmt.Errorf(book.Title+": "+format, a...) }
	all, err := store.ParseMapping("json", content)
	if err != nil {
		return fail("%w", err)
	}
	target, err := db.MappingTarget(ctx, book.Course, book.Document)
	if err != nil {
		return fail("%w", err)
	}
	rows := slices.DeleteFunc(all, func(m store.MappingRow) bool { return target.Linked[m.LessonNo] })
	kept := len(target.Linked)
	if len(rows) == 0 {
		fmt.Fprintf(out, "%s: 새로 연결할 강의가 없습니다. 이미 연결된 강의 %d개\n", book.Title, kept)
		return nil
	}
	res, applied, err := db.ImportMapping(ctx, target.CourseID, target.DocumentID, rows, true)
	if err != nil {
		return fail("%w", err)
	}
	for _, r := range res {
		if r.State == "error" {
			fmt.Fprintf(out, "  ! %d강: %s\n", r.LessonNo, r.Error)
		} else {
			fmt.Fprintf(out, "  + %s → %d~%d쪽\n", r.LessonTitle, r.StartPage, r.EndPage)
		}
	}
	if !applied {
		return fail("오류가 있어 한 줄도 연결하지 않았습니다")
	}
	fmt.Fprintf(out, "%s: %d개 연결, 이미 연결된 강의 %d개는 그대로 둠\n", book.Title, len(res), kept)
	return nil
}
