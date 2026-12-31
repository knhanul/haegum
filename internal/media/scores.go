package media

import (
	"context"
	"io"
	"io/fs"
	"path"
	"sort"
	"strings"

	"os"

	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/library"
)

// 악보 폴더 읽기. 강의 스캔과 자리를 나눠 재생을 방해하지 않고, 원본에는 쓰지 않는다.

const (
	maxScoreFiles = 5000
	maxScoreBytes = 100 << 20
)

type ScoreFile struct {
	Path    string `json:"path"`
	Size    int64  `json:"size_bytes"`
	MtimeMS int64  `json:"mtime_ms"`
}

// NewScores 는 악보를 찾을 저장소다. 따로 적지 않으면 강의 NAS 를 쓴다.
func NewScores(c *config.Config, lessons *Storage) *Storage {
	if c.ScoresRoot == "" {
		return lessons
	}
	d := *c
	d.MediaRoot, d.MediaSource = c.ScoresRoot, c.ScoresSource
	return NewStorage(&d)
}

func (s *Storage) skip(p string, d fs.DirEntry) bool {
	n := d.Name()
	return p != "." && (strings.HasPrefix(n, ".") || strings.HasPrefix(n, "@") || d.Type()&fs.ModeSymlink != 0 || d.IsDir() && s.exclude[strings.ToLower(library.NFC(n))])
}

func cleanDir(dir string) (string, error) {
	dir = strings.Trim(strings.ReplaceAll(dir, `\`, "/"), "/")
	if dir == "" {
		dir = "."
	}
	if !fs.ValidPath(dir) {
		return "", ErrFileMissing
	}
	return dir, nil
}

// Folders 는 폴더를 고를 때 보여 줄 하위 폴더와 그 안의 악보 수다.
func (s *Storage) Folders(ctx context.Context, dir string, accept func(string) bool) (names []string, scores int, err error) {
	if dir, err = cleanDir(dir); err != nil {
		return nil, 0, err
	}
	if err := s.verifyMount(); err != nil {
		return nil, 0, err
	}
	list, err := Do(ctx, s.score, readTimeout, func() ([]fs.DirEntry, error) {
		root, err := os.OpenRoot(s.root)
		if err != nil {
			return nil, &StorageError{StateReadError}
		}
		defer root.Close()
		l, err := fs.ReadDir(root.FS(), dir)
		if err != nil {
			return nil, ErrFileMissing
		}
		return l, nil
	}, nil)
	if err != nil {
		return nil, 0, storageErr(err)
	}
	names = []string{}
	for _, d := range list {
		switch {
		case s.skip(d.Name(), d):
		case d.IsDir():
			names = append(names, d.Name())
		case d.Type().IsRegular() && accept(d.Name()):
			scores++
		}
	}
	sort.Strings(names)
	return names, scores, nil
}

// ScanScores 는 폴더 아래의 악보를 모두 찾는다. 하나라도 읽지 못하면 실패로 끝내 "없어짐" 으로 잘못 보지 않는다.
func (s *Storage) ScanScores(ctx context.Context, dir string, accept func(string) bool) ([]ScoreFile, error) {
	dir, err := cleanDir(dir)
	if err != nil {
		return nil, err
	}
	if err := s.verifyMount(); err != nil {
		return nil, err
	}
	out, err := Do(ctx, s.score, scanTimeout, func() ([]ScoreFile, error) {
		root, err := os.OpenRoot(s.root)
		if err != nil {
			return nil, &StorageError{StateReadError}
		}
		defer root.Close()
		if _, err := root.Stat(dir); err != nil {
			return nil, ErrFileMissing
		}
		out := []ScoreFile{}
		err = fs.WalkDir(root.FS(), dir, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if p != dir && s.skip(p, d) {
				if d.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			if !d.Type().IsRegular() || !accept(path.Base(p)) {
				return nil
			}
			if len(out) >= maxScoreFiles {
				return fs.SkipAll
			}
			i, err := d.Info()
			if err != nil {
				return err
			}
			out = append(out, ScoreFile{p, i.Size(), i.ModTime().UnixMilli()})
			return nil
		})
		if err != nil {
			return nil, &StorageError{StateReadError}
		}
		return out, s.verifyMount() // 도중에 빠졌다면 결과를 믿지 않는다
	}, nil)
	return out, storageErr(err)
}

// ReadScore 는 악보 파일 하나를 읽는다.
func (s *Storage) ReadScore(ctx context.Context, rel string) ([]byte, error) {
	o, err := s.open(ctx, s.score, rel)
	if err != nil {
		return nil, err
	}
	b, err := Do(ctx, s.score, readTimeout, func() ([]byte, error) {
		defer o.f.Close()
		b, err := io.ReadAll(io.LimitReader(o.f, maxScoreBytes+1))
		if err != nil {
			return nil, &StorageError{StateReadError}
		}
		if len(b) > maxScoreBytes {
			return nil, ErrFileMissing
		}
		return b, nil
	}, nil)
	return b, storageErr(err)
}
