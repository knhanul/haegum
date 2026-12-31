package media

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/library"
)

// 저장소 상태 코드
const (
	StateOK          = "ok"
	StateUnset       = "not_configured"
	StateNotMounted  = "not_mounted"
	StateWrongShare  = "wrong_share"
	StateNotReadOnly = "not_readonly"
	StateNoResponse  = "no_response"
	StateReadError   = "read_error"
	StateEmpty       = "empty"
)

// StorageError 는 NAS 를 쓸 수 없는 이유다. 경로나 주소를 담지 않는다.
type StorageError struct{ State string }

func (e *StorageError) Error() string { return "storage: " + e.State }

// ErrFileMissing 은 NAS 는 정상인데 파일만 없는 경우다.
var ErrFileMissing = errors.New("file missing")

const (
	openTimeout = 10 * time.Second
	readTimeout = 20 * time.Second
	scanTimeout = 2 * time.Minute
)

type Storage struct {
	root, source string
	exclude      map[string]bool
	mountinfo    string // 테스트에서 바꾼다

	reads *Gate // 재생과 교재
	scan  *Gate // 스캔과 분석. 재생 자리를 빼앗지 않게 따로 둔다
	check *Gate // 상태 확인
	score *Gate // 악보 찾기와 읽기

	mu          sync.Mutex
	lastOK      time.Time
	lastTry     time.Time
	lastState   string
	lastPlaying time.Time
}

func NewStorage(c *config.Config) *Storage {
	s := &Storage{
		root: c.MediaRoot, source: strings.TrimRight(c.MediaSource, "/"), exclude: map[string]bool{}, mountinfo: "/proc/self/mountinfo",
		reads: NewGate(c.MaxReads, 8), scan: NewGate(1, 0), check: NewGate(1, 0), score: NewGate(1, 8),
	}
	for _, d := range c.MediaExclude {
		s.exclude[strings.ToLower(library.NFC(d))] = true
	}
	return s
}

// verifyMount 는 미디어 폴더가 기대한 SMB 공유이고 읽기 전용인지 커널 정보로 확인한다.
// NAS 에 접근하지 않으므로 NAS 가 멈춰도 바로 답한다. 마운트가 빠진 빈 폴더는 여기서 걸러진다.
func (s *Storage) verifyMount() error {
	if s.root == "" || s.source == "" {
		return &StorageError{StateUnset}
	}
	if s.source == config.LocalSource {
		return nil
	}
	raw, err := os.ReadFile(s.mountinfo)
	if err != nil {
		return &StorageError{StateReadError}
	}
	return checkMountinfo(string(raw), path.Clean(s.root), s.source)
}

func checkMountinfo(raw, root, source string) error {
	unescape := strings.NewReplacer(`\040`, " ", `\011`, "\t", `\012`, "\n", `\134`, `\`)
	state := StateNotMounted
	for _, line := range strings.Split(raw, "\n") {
		left, right, ok := strings.Cut(line, " - ")
		f, r := strings.Fields(left), strings.Fields(right)
		if !ok || len(f) < 6 || len(r) < 3 || unescape.Replace(f[4]) != root {
			continue
		}
		// 같은 자리에 여러 번 마운트되면 마지막 것이 보인다
		src, sub := strings.TrimRight(unescape.Replace(r[1]), "/"), strings.TrimRight(unescape.Replace(f[3]), "/")
		switch {
		case !strings.HasPrefix(r[0], "cifs") && !strings.HasPrefix(r[0], "smb"):
			state = StateWrongShare
		case src != source && src+sub != source:
			state = StateWrongShare
		case !hasOption(f[5], "ro") && !hasOption(r[2], "ro"):
			state = StateNotReadOnly
		default:
			state = StateOK
		}
	}
	if state != StateOK {
		return &StorageError{state}
	}
	return nil
}

func hasOption(list, want string) bool {
	for _, o := range strings.Split(list, ",") {
		if o == want {
			return true
		}
	}
	return false
}

type opened struct {
	f    *os.File
	info fs.FileInfo
}

func (s *Storage) open(ctx context.Context, g *Gate, rel string) (opened, error) {
	if !fs.ValidPath(rel) {
		return opened{}, ErrFileMissing
	}
	if err := s.verifyMount(); err != nil {
		return opened{}, err
	}
	o, err := Do(ctx, g, openTimeout, func() (opened, error) {
		// os.Root 는 상위 경로 이동과 루트 밖을 가리키는 심볼릭 링크를 막는다
		root, err := os.OpenRoot(s.root)
		if err != nil {
			return opened{}, &StorageError{StateReadError}
		}
		defer root.Close()
		info, err := root.Lstat(rel)
		if errors.Is(err, fs.ErrNotExist) || (err == nil && !info.Mode().IsRegular()) {
			return opened{}, ErrFileMissing
		}
		if err != nil {
			return opened{}, &StorageError{StateReadError}
		}
		f, err := root.Open(rel)
		if err != nil {
			return opened{}, &StorageError{StateReadError}
		}
		if info, err = f.Stat(); err != nil {
			f.Close()
			return opened{}, &StorageError{StateReadError}
		}
		return opened{f, info}, nil
	}, func(o opened) { o.f.Close() })
	return o, storageErr(err)
}

func storageErr(err error) error {
	if errors.Is(err, ErrTimeout) {
		return &StorageError{StateNoResponse}
	}
	return err
}

// Scan 은 MP4 와 PDF 를 찾는다. 읽지 못한 폴더가 하나라도 있거나 결과가 비면 실패로 끝낸다.
// 일부만 보고 나머지를 "없어짐" 으로 판단하지 않기 위해서다.
func (s *Storage) Scan(ctx context.Context) ([]library.File, error) {
	if err := s.verifyMount(); err != nil {
		return nil, s.record(err)
	}
	files, err := Do(ctx, s.scan, scanTimeout, func() ([]library.File, error) {
		root, err := os.OpenRoot(s.root)
		if err != nil {
			return nil, &StorageError{StateReadError}
		}
		defer root.Close()
		out := []library.File{}
		err = fs.WalkDir(root.FS(), ".", func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if ctx.Err() != nil {
				return ctx.Err()
			}
			name := d.Name()
			if p != "." && (strings.HasPrefix(name, ".") || d.Type()&fs.ModeSymlink != 0 || (d.IsDir() && s.exclude[strings.ToLower(library.NFC(name))])) {
				if d.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			if !d.Type().IsRegular() {
				return nil
			}
			kind := map[string]string{".mp4": "video", ".pdf": "document"}[strings.ToLower(path.Ext(name))]
			if kind == "" {
				return nil
			}
			info, err := d.Info()
			if err != nil {
				return err
			}
			out = append(out, library.File{Path: p, Kind: kind, Size: info.Size(), MtimeMS: info.ModTime().UnixMilli()})
			return nil
		})
		if err != nil {
			return nil, &StorageError{StateReadError}
		}
		if len(out) == 0 {
			return nil, &StorageError{StateEmpty}
		}
		// 도중에 마운트가 빠졌다면 결과를 믿지 않는다
		if err := s.verifyMount(); err != nil {
			return nil, err
		}
		return out, nil
	}, nil)
	return files, s.record(storageErr(err))
}

type Status struct {
	State       string `json:"state"`
	LastOKAt    *int64 `json:"last_ok_at"`
	LastTryAt   *int64 `json:"last_attempt_at"`
	ReadsInUse  int    `json:"reads_in_use"`
	ReadsMax    int    `json:"reads_max"`
	ScanRunning bool   `json:"scan_running"`
}

// Check 는 마운트와 폴더 읽기를 확인한다. 앱의 생존 확인(/healthz)과는 따로다.
func (s *Storage) Check(ctx context.Context) Status {
	err := s.verifyMount()
	if err == nil {
		_, err = Do(ctx, s.check, 5*time.Second, func() (bool, error) {
			d, err := os.Open(s.root)
			if err != nil {
				return false, &StorageError{StateReadError}
			}
			defer d.Close()
			switch _, err := d.ReadDir(1); {
			case err == io.EOF:
				return false, &StorageError{StateEmpty}
			case err != nil:
				return false, &StorageError{StateReadError}
			}
			return true, nil
		}, nil)
		// 앞선 확인이 아직 멈춰 있으면 자리가 없다
		if errors.Is(err, ErrBusy) {
			err = ErrTimeout
		}
	}
	s.record(storageErr(err))
	s.mu.Lock()
	defer s.mu.Unlock()
	ms := func(t time.Time) *int64 {
		if t.IsZero() {
			return nil
		}
		v := t.UnixMilli()
		return &v
	}
	return Status{State: s.lastState, LastOKAt: ms(s.lastOK), LastTryAt: ms(s.lastTry), ReadsInUse: s.reads.InUse(), ReadsMax: cap(s.reads.slots), ScanRunning: s.scan.InUse() > 0}
}

func (s *Storage) record(err error) error {
	if errors.Is(err, context.Canceled) || errors.Is(err, ErrBusy) {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lastTry = time.Now()
	var se *StorageError
	switch {
	case err == nil:
		s.lastOK, s.lastState = s.lastTry, StateOK
	case errors.As(err, &se):
		s.lastState = se.State
	default:
		s.lastState = StateReadError
	}
	return err
}

// Playing 은 최근에 재생이나 교재 읽기가 있었는지다. 분석 작업이 양보할 때 쓴다.
func (s *Storage) Playing() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return time.Since(s.lastPlaying) < 15*time.Second
}

func (s *Storage) markPlaying() {
	s.mu.Lock()
	s.lastPlaying = time.Now()
	s.mu.Unlock()
}

// CheckWritable 은 개인 파일 폴더가 기대한 공유이고 쓰기로 연결됐는지 본다. 읽기 전용이거나 마운트가 빠졌으면 오류다.
func CheckWritable(dir, source string) error {
	raw, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		return &StorageError{StateReadError}
	}
	err = checkMountinfo(string(raw), path.Clean(dir), strings.TrimRight(source, "/"))
	var se *StorageError
	if errors.As(err, &se) && se.State == StateNotReadOnly {
		return nil
	}
	if err == nil {
		return &StorageError{StateReadError}
	}
	return err
}
