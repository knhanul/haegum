package files

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/knhanul/haegum/internal/store"
)

// 백업 폴더 구성: music-<시각>.db 옆에 같은 이름의 .files.json 목록을 두고, 파일 내용은 files/ 에 한 번만 복사한다.

type entry struct {
	ID     string `json:"id"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

func manifestPath(db string) string { return strings.TrimSuffix(db, ".db") + ".files.json" }

// Backup 은 방금 만든 DB 백업에 적힌 파일을 모두 모으고 목록을 남긴다. 목록에 없는 옛 파일은 정리한다.
func (s *Store) Backup(ctx context.Context, dbBackup string) (n int, err error) {
	rows, err := store.FileIndex(ctx, dbBackup)
	if err != nil {
		return 0, err
	}
	dir := filepath.Dir(dbBackup)
	pool := filepath.Join(dir, "files")
	list := make([]entry, 0, len(rows))
	var missing []string
	for _, r := range rows {
		e := entry{r.ID, r.SHA256, r.Size}
		to := filepath.Join(pool, r.ID[:2], r.ID)
		if st, err := os.Stat(to); err != nil || st.Size() != r.Size {
			if err := copyVerified(s, r.ID, to, e); err != nil {
				if errors.Is(err, ErrMissing) {
					missing = append(missing, r.ID)
					continue
				}
				return n, err
			}
		}
		list = append(list, e)
		n++
	}
	b, _ := json.Marshal(list)
	if err := os.WriteFile(manifestPath(dbBackup)+".tmp", b, 0o600); err != nil {
		return n, err
	}
	if err := os.Rename(manifestPath(dbBackup)+".tmp", manifestPath(dbBackup)); err != nil {
		return n, err
	}
	if err := prunePool(dir, pool); err != nil {
		return n, err
	}
	if len(missing) > 0 {
		return n, fmt.Errorf("개인 파일 %d개를 찾지 못해 백업에 넣지 못했습니다: %s", len(missing), strings.Join(missing, ", "))
	}
	return n, nil
}

func copyVerified(s *Store, id, to string, e entry) error {
	src, err := s.Open(id)
	if err != nil {
		return err
	}
	defer src.Close()
	if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
		return err
	}
	dst, err := os.OpenFile(to+".tmp", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer os.Remove(to + ".tmp")
	_, err = io.Copy(dst, src)
	if err == nil {
		err = dst.Sync()
	}
	if c := dst.Close(); err == nil {
		err = c
	}
	if err != nil {
		return err
	}
	if sum, err := hashFile(to + ".tmp"); err != nil || sum != e.SHA256 {
		return fmt.Errorf("파일 %s 의 내용이 기록과 다릅니다", id)
	}
	return os.Rename(to+".tmp", to)
}

func prunePool(dir, pool string) error {
	names, err := filepath.Glob(filepath.Join(dir, "*.files.json"))
	if err != nil {
		return err
	}
	keep := map[string]bool{}
	for _, n := range names {
		if _, err := os.Stat(strings.TrimSuffix(n, ".files.json") + ".db"); os.IsNotExist(err) {
			os.Remove(n) // DB 백업이 보존 기간을 지나 지워졌다
			continue
		}
		list, err := readManifest(n)
		if err != nil {
			return err // 목록을 읽지 못하면 아무것도 지우지 않는다
		}
		for _, e := range list {
			keep[e.ID] = true
		}
	}
	have, err := listDir(pool)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	for id := range have {
		if !keep[id] {
			if err := os.Remove(filepath.Join(pool, id[:2], id)); err != nil {
				return err
			}
		}
	}
	return nil
}

func readManifest(p string) (list []entry, err error) {
	b, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	return list, json.Unmarshal(b, &list)
}

// VerifyBackup 은 목록의 파일이 모두 있고 내용이 같은지 본다. 목록이 없는 옛 백업은 0개로 본다.
func VerifyBackup(dbBackup string) (int, error) {
	list, err := readManifest(manifestPath(dbBackup))
	if os.IsNotExist(err) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	for _, e := range list {
		sum, err := hashFile(filepath.Join(filepath.Dir(dbBackup), "files", e.ID[:2], e.ID))
		if err != nil {
			return 0, err
		}
		if sum != e.SHA256 {
			return 0, fmt.Errorf("백업 파일 %s 이 손상되었습니다", e.ID)
		}
	}
	return len(list), nil
}

// Restore 는 백업의 파일 가운데 지금 없는 것만 되돌린다. 백업 뒤에 생긴 파일은 지우지 않는다.
func (s *Store) Restore(dbBackup string) (n int, err error) {
	if _, err := VerifyBackup(dbBackup); err != nil {
		return 0, err
	}
	list, err := readManifest(manifestPath(dbBackup))
	if os.IsNotExist(err) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	if err := s.Ready(); err != nil {
		return 0, err
	}
	pool := &Store{dir: filepath.Join(filepath.Dir(dbBackup), "files")}
	for _, e := range list {
		if sum, err := hashFile(s.Path(e.ID)); err == nil && sum == e.SHA256 {
			continue
		}
		b, err := os.Open(pool.Path(e.ID))
		if err != nil {
			return n, err
		}
		os.MkdirAll(filepath.Dir(s.Path(e.ID)), 0o700)
		out, err := os.OpenFile(s.Path(e.ID)+".tmp", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
		if err == nil {
			_, err = io.Copy(out, b)
			if c := out.Close(); err == nil {
				err = c
			}
		}
		b.Close()
		if err != nil {
			return n, err
		}
		if err := os.Rename(s.Path(e.ID)+".tmp", s.Path(e.ID)); err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}

// Audit 는 DB 와 실제 폴더를 대조한다.
type Audit struct {
	OK      int
	Missing []string // DB 에는 있으나 파일이 없음
	Changed []string // 내용이 기록과 다름
	Orphans []string // DB 에 없는 파일
}

func (s *Store) Audit(rows []store.FileRow) (a Audit, err error) {
	have, err := s.List()
	if err != nil {
		return a, err
	}
	for _, r := range rows {
		if _, ok := have[r.ID]; !ok {
			a.Missing = append(a.Missing, r.ID)
			continue
		}
		delete(have, r.ID)
		if sum, err := hashFile(s.Path(r.ID)); err != nil || sum != r.SHA256 {
			a.Changed = append(a.Changed, r.ID)
			continue
		}
		a.OK++
	}
	for id := range have {
		a.Orphans = append(a.Orphans, id)
	}
	return a, nil
}

// MoveTo 는 새 폴더로 모두 복사하고 내용을 확인한다. 원래 폴더는 지우지 않는다.
func (s *Store) MoveTo(dir string, rows []store.FileRow) (n int, err error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return 0, err
	}
	to := &Store{dir: dir}
	for _, r := range rows {
		if sum, err := hashFile(to.Path(r.ID)); err == nil && sum == r.SHA256 {
			n++
			continue
		}
		if err := copyVerified(s, r.ID, to.Path(r.ID), entry{r.ID, r.SHA256, r.Size}); err != nil {
			return n, err
		}
		n++
	}
	return n, os.WriteFile(filepath.Join(dir, marker), nil, 0o600)
}
