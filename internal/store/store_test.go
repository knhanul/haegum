package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/knhanul/haegum/internal/library"
)

func seeded(t *testing.T) (*DB, string, string) {
	t.Helper()
	ctx := context.Background()
	d, err := Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	if err := d.Login(ctx, "https://id.example", "sub", "", false, "hash", "", "csrf", nil, 60_000); err != nil {
		t.Fatal(err)
	}
	s, err := d.Session(ctx, "hash")
	if err != nil {
		t.Fatal(err)
	}
	id, _ := d.StartScan(ctx)
	if err := d.FinishScan(ctx, id, []library.File{{Path: "중급/중급1강.mp4", Kind: "video", Size: 1, MtimeMS: 1}}); err != nil {
		t.Fatal(err)
	}
	if _, err := d.ApplyScan(ctx, id, nil); err != nil {
		t.Fatal(err)
	}
	l, _ := d.Lessons(ctx, s.UserID)
	return d, s.UserID, l[0].ID
}

func TestMergeRanges(t *testing.T) {
	got, total := MergeRanges([]Range{{50, 60}, {0, 10}, {5, 20}, {1000, 5000}, {1000, 1500}}, 2000)
	// 60 과 1000 사이는 떨어져 있고, 20 과 50 사이의 작은 틈은 저장 반올림으로 보고 메운다
	if fmt.Sprint(got) != "[[0 60] [1000 2000]]" || total != 1060 {
		t.Error(got, total)
	}
}

func TestConcurrentSavesKeepOneWinnerPerVersion(t *testing.T) {
	d, user, lesson := seeded(t)
	var wg sync.WaitGroup
	var mu sync.Mutex
	okCount, conflicts := 0, 0
	for i := range 8 {
		wg.Go(func() {
			pos := int64(i * 1000)
			_, err := d.SaveProgress(context.Background(), user, lesson, ProgressInput{RequestID: uuid.NewString(), PositionMS: &pos})
			mu.Lock()
			defer mu.Unlock()
			switch {
			case err == nil:
				okCount++
			case errors.Is(err, ErrConflict):
				conflicts++
			default:
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if okCount != 1 || conflicts != 7 {
		t.Errorf("ok=%d conflicts=%d", okCount, conflicts)
	}
}

func TestBackupRestore(t *testing.T) {
	ctx := context.Background()
	d, user, lesson := seeded(t)
	pos, text := int64(1234), "활 천천히"
	if _, err := d.SaveProgress(ctx, user, lesson, ProgressInput{RequestID: uuid.NewString(), PositionMS: &pos}); err != nil {
		t.Fatal(err)
	}
	if _, err := d.CreateNote(ctx, user, lesson, NoteInput{PositionMS: &pos, Content: &text}); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	// 서버가 DB 를 열어 둔 채로 백업한다
	file, err := Backup(ctx, d.Path, dir, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	d.ExecContext(ctx, `DELETE FROM notes`)
	d.Close()

	saved, sum, err := Restore(ctx, file, filepath.Dir(d.Path), time.Now())
	if err != nil || saved == "" || sum.Notes != 1 || sum.Progress != 1 || sum.Lessons != 1 {
		t.Fatalf("%q %+v %v", saved, sum, err)
	}
	r, err := Open(ctx, filepath.Dir(d.Path))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	if _, err := r.Session(ctx, "hash"); !errors.Is(err, ErrNotFound) {
		t.Error("복원 뒤에도 옛 세션이 살아 있음")
	}
	p, _ := r.ProgressOf(ctx, user, lesson)
	notes, _ := r.LessonNotes(ctx, user, lesson)
	if p.PositionMS != 1234 || len(notes) != 1 || notes[0].Content != text {
		t.Errorf("복원 결과 %+v %+v", p, notes)
	}

	raw, _ := os.ReadFile(file)
	bad := filepath.Join(dir, "bad.db")
	copy(raw[4096:], strings.Repeat("\x00garbage", 2000))
	os.WriteFile(bad, raw, 0o600)
	if _, _, err := Restore(ctx, bad, t.TempDir(), time.Now()); err == nil {
		t.Error("망가진 백업을 복원함")
	}
}

func TestRetention(t *testing.T) {
	now := time.Date(2026, 12, 26, 4, 0, 0, 0, kst)
	names := []string{"music-사본.db"}
	for i := range 200 {
		names = append(names, "/b/music-"+now.AddDate(0, 0, -i).Format(backupLayout)+".db")
	}
	names = append(names, "/b/music-20261226-010000.db") // 같은 날 앞선 백업
	keep := Retain(names)
	has := func(day string) bool {
		for n := range keep {
			if strings.Contains(n, day) {
				return true
			}
		}
		return false
	}
	// 일 7개(12/20~26), 주 4개(12/26, 12/20, 12/13, 12/06), 월 3개(12/26, 11/30, 10/31)
	if len(keep) != 11 || !has("20261226-040000") || has("20261226-010000") || !has("20261220") || has("20261219") || !has("20261213") || !has("20261206") || !has("20261130") || !has("20261031") || has("20260930") {
		t.Errorf("%d %v", len(keep), keep)
	}
}

func TestRefusesNewerDatabase(t *testing.T) {
	d, _, _ := seeded(t)
	d.Exec(`INSERT INTO schema_migrations VALUES ('9999_future.sql', 0)`)
	d.Close()
	if _, err := Open(context.Background(), filepath.Dir(d.Path)); err == nil {
		t.Error("모르는 마이그레이션이 있는 DB 를 열었음")
	}
}
