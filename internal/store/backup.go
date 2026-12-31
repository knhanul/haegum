package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	backupPrefix = "music-"
	backupLayout = "20060102-150405"
)

var kst = time.FixedZone("KST", 9*3600)

// Backup 은 실행 중인 DB 의 일관된 스냅샷을 만들고 무결성을 확인한 뒤 오래된 백업을 정리한다.
func Backup(ctx context.Context, dbPath, dir string, now time.Time) (string, error) {
	if _, err := os.Stat(dbPath); err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	d, err := openFile(dbPath)
	if err != nil {
		return "", err
	}
	defer d.Close()
	out := filepath.Join(dir, backupPrefix+now.In(kst).Format(backupLayout)+".db")
	tmp := out + ".tmp"
	os.Remove(tmp)
	defer os.Remove(tmp)
	if _, err := d.ExecContext(ctx, `VACUUM INTO ?`, tmp); err != nil {
		return "", err
	}
	if _, err := Verify(ctx, tmp); err != nil {
		return "", fmt.Errorf("백업 검증 실패: %w", err)
	}
	if err := os.Chmod(tmp, 0o600); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, out); err != nil {
		return "", err
	}
	return out, rotate(dir)
}

func rotate(dir string) error {
	names, err := filepath.Glob(filepath.Join(dir, backupPrefix+"*.db"))
	if err != nil {
		return err
	}
	keep := Retain(names)
	for _, n := range names {
		if !keep[n] && backupTime(n) != nil {
			if err := os.Remove(n); err != nil {
				return err
			}
		}
	}
	return nil
}

func backupTime(name string) *time.Time {
	s := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(name), backupPrefix), ".db")
	t, err := time.ParseInLocation(backupLayout, s, kst)
	if err != nil {
		return nil
	}
	return &t
}

// Retain 은 날짜별 최신 7개, 주별 최신 4개, 월별 최신 3개를 남긴다.
func Retain(names []string) map[string]bool {
	names = append([]string(nil), names...)
	sort.Sort(sort.Reverse(sort.StringSlice(names)))
	keep := map[string]bool{}
	pick := func(limit int, bucket func(time.Time) string) {
		seen := map[string]bool{}
		for _, n := range names {
			t := backupTime(n)
			if t == nil {
				continue
			}
			if b := bucket(*t); !seen[b] && len(seen) < limit {
				seen[b] = true
				keep[n] = true
			}
		}
	}
	pick(7, func(t time.Time) string { return t.Format("20060102") })
	pick(4, func(t time.Time) string { y, w := t.ISOWeek(); return fmt.Sprint(y, "-", w) })
	pick(3, func(t time.Time) string { return t.Format("200601") })
	return keep
}

type Summary struct {
	Courses, Lessons, Documents, Progress, Notes         int
	Pieces, Versions, Annotations, Practices, Recordings int
	Meanings, Fingerings, Setlists, Inks                 int
}

func (s Summary) String() string {
	return fmt.Sprintf("과정 %d, 강의 %d, 교재 연결 %d, 진도 %d, 메모 %d, 곡 %d, 변환본 %d, 악보 표시 %d, 연습 기록 %d, 녹음 %d, 기호 뜻 %d, 정한 운지 %d, 공연 순서 %d, 필기 %d", s.Courses, s.Lessons, s.Documents, s.Progress, s.Notes,
		s.Pieces, s.Versions, s.Annotations, s.Practices, s.Recordings, s.Meanings, s.Fingerings, s.Setlists, s.Inks)
}

// Verify 는 백업 파일을 읽기 전용으로 열어 무결성과 외래 키를 확인하고 내용 개수를 센다.
func Verify(ctx context.Context, path string) (s Summary, err error) {
	if _, err := os.Stat(path); err != nil {
		return s, err
	}
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro&immutable=1")
	if err != nil {
		return s, err
	}
	defer db.Close()
	var ok string
	if err := db.QueryRowContext(ctx, `PRAGMA integrity_check`).Scan(&ok); err != nil {
		return s, err
	}
	if ok != "ok" {
		return s, errors.New("integrity_check 실패")
	}
	bad, err := queryAll(ctx, db, func(r *sql.Rows) (int, error) { return 1, nil }, `PRAGMA foreign_key_check`)
	if err != nil {
		return s, err
	}
	if len(bad) > 0 {
		return s, fmt.Errorf("외래 키 오류 %d건", len(bad))
	}
	err = db.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM courses), (SELECT count(*) FROM lessons), (SELECT count(*) FROM lesson_documents), (SELECT count(*) FROM progress), (SELECT count(*) FROM notes)`).
		Scan(&s.Courses, &s.Lessons, &s.Documents, &s.Progress, &s.Notes)
	if err != nil {
		return s, err
	}
	var v2 int // 2.0 이전 백업에는 곡 표가 없다
	if err = db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'pieces'`).Scan(&v2); err != nil || v2 == 0 {
		return s, err
	}
	err = db.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM pieces), (SELECT count(*) FROM score_versions), (SELECT count(*) FROM score_annotations), (SELECT count(*) FROM practice_sessions), (SELECT count(*) FROM recordings)`).
		Scan(&s.Pieces, &s.Versions, &s.Annotations, &s.Practices, &s.Recordings)
	if err != nil {
		return s, err
	}
	var v3 int // 3.0 이전 백업에는 운지 표가 없다
	if err = db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'fingerings'`).Scan(&v3); err != nil || v3 == 0 {
		return s, err
	}
	err = db.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM symbol_meanings), (SELECT count(*) FROM fingerings), (SELECT count(*) FROM setlists), (SELECT count(*) FROM inks)`).
		Scan(&s.Meanings, &s.Fingerings, &s.Setlists, &s.Inks)
	return s, err
}

// Restore 는 백업을 dataDir 에 되돌린다. 서버를 멈춘 뒤에 써야 한다. 지금 DB 는 옆에 남기고 모든 로그인 세션을 지운다.
func Restore(ctx context.Context, backup, dataDir string, now time.Time) (saved string, s Summary, err error) {
	if s, err = Verify(ctx, backup); err != nil {
		return "", s, fmt.Errorf("백업 확인 실패: %w", err)
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return "", s, err
	}
	body, err := os.ReadFile(backup)
	if err != nil {
		return "", s, err
	}
	target := filepath.Join(dataDir, DBFile)
	tmp := target + ".restore"
	defer os.Remove(tmp)
	if err := os.WriteFile(tmp, body, 0o600); err != nil {
		return "", s, err
	}
	db, err := sql.Open("sqlite", "file:"+tmp)
	if err != nil {
		return "", s, err
	}
	_, err = db.ExecContext(ctx, `DELETE FROM sessions`)
	if e := db.Close(); err == nil {
		err = e
	}
	if err != nil {
		return "", s, err
	}
	if _, err := os.Stat(target); err == nil {
		saved = target + ".before-restore-" + now.In(kst).Format(backupLayout)
		for _, ext := range []string{"", "-wal", "-shm"} {
			if err := os.Rename(target+ext, saved+ext); err != nil && !(ext != "" && os.IsNotExist(err)) {
				return "", s, err
			}
		}
	}
	return saved, s, os.Rename(tmp, target)
}
