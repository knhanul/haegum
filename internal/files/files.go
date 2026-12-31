// Package files 는 개인 악보와 녹음 파일을 쓰기 가능한 폴더에 보관한다. 강의 NAS 와는 다른 곳이다.
package files

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"syscall"

	"github.com/knhanul/haegum/internal/config"
)

var (
	ErrTooLarge = errors.New("file too large")
	ErrFull     = errors.New("storage full")
	ErrOffline  = errors.New("file storage offline")
	ErrMissing  = errors.New("file missing")
)

// keepFree 만큼은 항상 비워 DB 와 백업이 멈추지 않게 한다.
const keepFree = 2 << 30

const marker = ".haegum-files"

type Store struct {
	dir    string
	source string // 비어 있지 않으면 이 마운트일 때만 쓴다
	Quota  int64
	Check  func(dir, source string) error // 마운트 확인. 시험에서 바꾼다
}

func New(c *config.Config, check func(dir, source string) error) (*Store, error) {
	s := &Store{dir: c.FilesDir, source: c.FilesSource, Quota: c.FilesQuota, Check: check}
	if s.source != "" {
		return s, nil // 원격 폴더는 표식을 직접 만들어 둔 뒤에만 쓴다
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(filepath.Join(s.dir, marker), os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	return s, f.Close()
}

func (s *Store) Dir() string { return s.dir }

// Ready 는 마운트가 빠져 빈 폴더만 남은 상태에서 쓰지 않게 막는다.
func (s *Store) Ready() error {
	if s.source != "" {
		if err := s.Check(s.dir, s.source); err != nil {
			return ErrOffline
		}
	}
	if _, err := os.Stat(filepath.Join(s.dir, marker)); err != nil {
		return ErrOffline
	}
	return nil
}

func (s *Store) Path(id string) string { return filepath.Join(s.dir, id[:2], id) }

func (s *Store) free() (int64, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(s.dir, &st); err != nil {
		return 0, err
	}
	return int64(st.Bavail) * int64(st.Bsize), nil
}

// Save 는 임시 이름으로 끝까지 쓴 뒤 이름을 바꾼다. used 는 지금까지 쓴 양이다.
func (s *Store) Save(ctx context.Context, id string, r io.Reader, max, used int64) (size int64, sum string, err error) {
	if err := s.Ready(); err != nil {
		return 0, "", err
	}
	free, err := s.free()
	if err != nil {
		return 0, "", err
	}
	room := min(free-keepFree, s.Quota-used)
	if room <= 0 {
		return 0, "", ErrFull
	}
	if err := os.MkdirAll(filepath.Dir(s.Path(id)), 0o700); err != nil {
		return 0, "", err
	}
	tmp := s.Path(id) + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return 0, "", err
	}
	defer os.Remove(tmp)
	h := sha256.New()
	w := bufio.NewWriterSize(f, 256<<10)
	size, err = io.Copy(io.MultiWriter(w, h), io.LimitReader(r, min(max, room)+1))
	if err == nil {
		err = w.Flush()
	}
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	switch {
	case errors.Is(err, syscall.ENOSPC), errors.Is(err, syscall.EDQUOT):
		return 0, "", ErrFull
	case err != nil:
		return 0, "", err
	case size > max:
		return 0, "", ErrTooLarge
	case size > room:
		return 0, "", ErrFull
	case ctx.Err() != nil:
		return 0, "", ctx.Err()
	}
	return size, hex.EncodeToString(h.Sum(nil)), os.Rename(tmp, s.Path(id))
}

func (s *Store) Open(id string) (*os.File, error) {
	if err := s.Ready(); err != nil {
		return nil, err
	}
	f, err := os.Open(s.Path(id))
	if os.IsNotExist(err) {
		return nil, ErrMissing
	}
	return f, err
}

func (s *Store) Remove(id string) error {
	if err := s.Ready(); err != nil {
		return err
	}
	err := os.Remove(s.Path(id))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

// List 는 저장된 파일 이름과 크기다. 쓰다 만 임시 파일도 함께 준다.
func (s *Store) List() (map[string]int64, error) {
	if err := s.Ready(); err != nil {
		return nil, err
	}
	return listDir(s.dir)
}

func listDir(dir string) (map[string]int64, error) {
	out := map[string]int64{}
	subs, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, d := range subs {
		if !d.IsDir() || len(d.Name()) != 2 {
			continue
		}
		list, err := os.ReadDir(filepath.Join(dir, d.Name()))
		if err != nil {
			return nil, err
		}
		for _, f := range list {
			if i, err := f.Info(); err == nil && !f.IsDir() {
				out[f.Name()] = i.Size()
			}
		}
	}
	return out, nil
}

func hashFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// Adopt 는 방금 받은 파일을 옛 파일의 자리로 옮긴다.
func (s *Store) Adopt(from, to string) error {
	if err := os.MkdirAll(filepath.Dir(s.Path(to)), 0o700); err != nil {
		return err
	}
	return os.Rename(s.Path(from), s.Path(to))
}

// Sum 은 파일 이름표로 쓰는 내용 지문이다.
func Sum(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// Temp 는 큰 올리기를 잠시 받을 파일이다. 만들자마자 이름을 지워 꺼져도 남지 않는다.
func (s *Store) Temp() (*os.File, error) {
	if err := s.Room(); err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(s.dir, ".upload-*")
	if err != nil {
		return nil, err
	}
	return f, os.Remove(f.Name())
}

// Room 은 새 파일을 쓸 여유가 있는지 본다.
func (s *Store) Room() error {
	if err := s.Ready(); err != nil {
		return err
	}
	free, err := s.free()
	if err != nil {
		return err
	}
	if free <= keepFree {
		return ErrFull
	}
	return nil
}
