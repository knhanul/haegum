package media

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"

	"github.com/knhanul/haegum/internal/library"
)

const (
	firstBlock  = 64 << 10
	blockSize   = 256 << 10
	maxStreams  = 12               // 동시에 열어 두는 응답 수(메모리 최대 약 3MB)
	idleTimeout = 10 * time.Minute // 브라우저가 이만큼 받지 않으면 연결을 정리한다
)

// ErrChanged 는 스캔한 뒤 원본의 크기나 수정 시각이 바뀌었다는 뜻이다.
var ErrChanged = errors.New("file changed since scan")

type File struct {
	ID, Path, ContentType string
	Size, MtimeMS         int64
	Derived               bool // 변환본. 스캔 기록과 견주지 않는다
}

type Streamer struct {
	st   *Storage
	open chan struct{}
}

func NewStreamer(st *Storage) *Streamer {
	return &Streamer{st: st, open: make(chan struct{}, maxStreams)}
}

// Serve 는 원본을 그대로 Range 로 보낸다. 헤더를 보내기 전의 문제는 오류로 돌려주고, 보내는 중의 문제는 연결을 끊는다.
// 권한 확인은 이 함수를 부르기 전에 끝나 있어야 한다.
func (s *Streamer) Serve(w http.ResponseWriter, r *http.Request, f File) error {
	select {
	case s.open <- struct{}{}:
		defer func() { <-s.open }()
	default:
		return ErrBusy
	}
	s.st.markPlaying()
	o, err := s.st.open(r.Context(), s.st.reads, f.Path)
	if err != nil {
		return err
	}
	// 읽기가 멈춰 있으면 Close 도 기다릴 수 있으므로 응답을 붙잡지 않는다
	defer func() { go o.f.Close() }()
	if !f.Derived && !library.SameVersion(o.info.Size(), o.info.ModTime().UnixMilli(), f.Size, f.MtimeMS) {
		return ErrChanged
	}
	h := w.Header()
	h.Set("Content-Type", f.ContentType)
	h.Set("Content-Disposition", "inline")
	h.Set("Cache-Control", "private, no-store")
	h.Set("Accept-Ranges", "bytes")
	h.Set("Etag", fmt.Sprintf(`"%s-%x-%x"`, f.ID, o.info.Size(), o.info.ModTime().UnixMilli()))
	body := &reader{ctx: r.Context(), st: s.st, f: o.f, size: o.info.Size(), block: firstBlock}
	http.ServeContent(&writer{ResponseWriter: w, rc: http.NewResponseController(w)}, r, "", o.info.ModTime(), body)
	return nil
}

// reader 는 한 번에 최대 256KB 만 메모리에 둔다. NAS 를 실제로 읽는 동안에만 자리를 차지하므로
// 일시정지한 재생이 자리를 막지 않는다.
type reader struct {
	ctx   context.Context
	st    *Storage
	f     *os.File
	size  int64
	off   int64
	buf   []byte
	start int64
	block int64
	err   error
}

func (r *reader) Seek(off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekCurrent:
		off += r.off
	case io.SeekEnd:
		off += r.size
	}
	if off < 0 {
		return 0, errors.New("negative seek")
	}
	r.off = off
	return off, nil
}

func (r *reader) Read(p []byte) (int, error) {
	if r.err != nil {
		return 0, r.err
	}
	if r.off >= r.size {
		return 0, io.EOF
	}
	if r.off < r.start || r.off >= r.start+int64(len(r.buf)) {
		n, off := min(r.block, r.size-r.off), r.off
		r.block = blockSize
		// 포기한 읽기가 나중에 버퍼를 덮어쓰지 않게 매번 새 버퍼를 쓴다
		buf, err := Do(r.ctx, r.st.reads, readTimeout, func() ([]byte, error) {
			b := make([]byte, n)
			m, err := r.f.ReadAt(b, off)
			if m > 0 {
				err = nil
			}
			return b[:m], err
		}, nil)
		if err != nil {
			if err == io.EOF { // 전송 중에 파일이 짧아졌다
				err = io.ErrUnexpectedEOF
			}
			r.err = err
			return 0, err
		}
		r.buf, r.start = buf, off
		r.st.markPlaying()
	}
	n := copy(p, r.buf[r.off-r.start:])
	r.off += int64(n)
	return n, nil
}

type writer struct {
	http.ResponseWriter
	rc *http.ResponseController
}

func (w *writer) Write(p []byte) (int, error) {
	w.rc.SetWriteDeadline(time.Now().Add(idleTimeout))
	return w.ResponseWriter.Write(p)
}
