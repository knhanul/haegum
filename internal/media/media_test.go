package media

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/store"
)

func TestMountinfo(t *testing.T) {
	const src = "//nas.example/Share/Lectures"
	line := func(point, opts, fstype, source, root, super string) string {
		return "36 35 0:50 " + root + " " + point + " " + opts + " shared:1 - " + fstype + " " + source + " " + super + "\n"
	}
	base := "20 1 8:1 / / rw - ext4 /dev/sda1 rw\n"
	for name, c := range map[string]struct{ raw, want string }{
		"정상":              {base + line("/nas/lectures", "ro,nosuid", "cifs", src, "/", "rw"), StateOK},
		"super 만 읽기 전용":   {base + line("/nas/lectures", "rw", "cifs", src, "/", "ro,vers=2.1"), StateOK},
		"하위 경로가 root 칸에":  {base + line("/nas/lectures", "ro", "cifs", "//nas.example/Share", "/Lectures", "ro"), StateOK},
		"마운트 없음(빈 로컬 폴더)": {base, StateNotMounted},
		"상위 폴더만 마운트":      {base + line("/nas", "ro", "cifs", src, "/", "ro"), StateNotMounted},
		"다른 공유":           {base + line("/nas/lectures", "ro", "cifs", "//nas.example/Other", "/", "ro"), StateWrongShare},
		"로컬 디스크":          {base + line("/nas/lectures", "ro", "ext4", "/dev/sdb1", "/", "ro"), StateWrongShare},
		"쓰기 가능":           {base + line("/nas/lectures", "rw", "cifs", src, "/", "rw"), StateNotReadOnly},
		"나중 마운트가 덮음":      {base + line("/nas/lectures", "ro", "cifs", src, "/", "ro") + line("/nas/lectures", "ro", "tmpfs", "tmpfs", "/", "ro"), StateWrongShare},
		"공백이 든 이름은 따로 해석": {base + line(`/nas/my\040dir`, "ro", "cifs", src, "/", "ro"), StateNotMounted},
	} {
		err := checkMountinfo(c.raw, "/nas/lectures", src)
		got := StateOK
		var se *StorageError
		if errors.As(err, &se) {
			got = se.State
		}
		if got != c.want {
			t.Errorf("%s = %s, want %s", name, got, c.want)
		}
	}
}

func TestUnmountedFolderIsNotScanned(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "1강.mp4"), []byte("local"), 0o644)
	s := NewStorage(&config.Config{MediaRoot: dir, MediaSource: "//nas.example/Share", MaxReads: 4})
	if _, err := s.Scan(context.Background()); err == nil {
		t.Error("마운트되지 않은 폴더를 NAS 로 판단함")
	}
	if st := s.Check(context.Background()); st.State != StateNotMounted || st.LastOKAt != nil || st.LastTryAt == nil {
		t.Errorf("%+v", st)
	}
}

// 커널에서 멈춘 읽기를 흉내 낸다. 요청은 포기해도 자리는 실제로 끝날 때까지 남아 있어야 한다.
func TestGateHoldsSlotUntilWorkEnds(t *testing.T) {
	g := NewGate(1, 1)
	release, discarded := make(chan struct{}), make(chan int, 1)
	_, err := Do(context.Background(), g, 20*time.Millisecond, func() (int, error) { <-release; return 7, nil }, func(v int) { discarded <- v })
	if !errors.Is(err, ErrTimeout) || g.InUse() != 1 {
		t.Fatalf("err=%v inUse=%d", err, g.InUse())
	}
	if _, err := Do(context.Background(), g, 20*time.Millisecond, func() (int, error) { return 1, nil }, nil); !errors.Is(err, ErrBusy) {
		t.Errorf("자리가 없는데 %v", err)
	}
	close(release)
	if v := <-discarded; v != 7 {
		t.Error("늦게 끝난 결과를 정리하지 않음")
	}
	if v, err := Do(context.Background(), g, time.Second, func() (int, error) { return 2, nil }, nil); v != 2 || err != nil {
		t.Errorf("회복 뒤 %d %v", v, err)
	}
}

func TestGateLimitsConcurrencyAndQueue(t *testing.T) {
	g := NewGate(4, 8)
	var now, peak, busy atomic.Int32
	done := make(chan struct{})
	for range 40 {
		go func() {
			_, err := Do(context.Background(), g, 5*time.Second, func() (int, error) {
				n := now.Add(1)
				for p := peak.Load(); n > p && !peak.CompareAndSwap(p, n); p = peak.Load() {
				}
				time.Sleep(20 * time.Millisecond)
				now.Add(-1)
				return 0, nil
			}, nil)
			if errors.Is(err, ErrBusy) {
				busy.Add(1)
			}
			done <- struct{}{}
		}()
	}
	for range 40 {
		<-done
	}
	if peak.Load() != 4 || busy.Load() == 0 {
		t.Errorf("peak=%d busy=%d", peak.Load(), busy.Load())
	}
}

func TestCancelledStreamStopsReading(t *testing.T) {
	dir := t.TempDir()
	const size = 200 << 20
	f, _ := os.Create(filepath.Join(dir, "big.mp4"))
	f.Truncate(size) // 실제로는 비어 있는 큰 파일
	info, _ := f.Stat()
	f.Close()
	st := NewStorage(&config.Config{MediaRoot: dir, MediaSource: config.LocalSource, MaxReads: 4})
	sm := NewStreamer(st)
	finished := make(chan struct{}, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := sm.Serve(w, r, File{ID: "x", Path: "big.mp4", ContentType: "video/mp4", Size: size, MtimeMS: info.ModTime().UnixMilli()}); err != nil {
			t.Error(err)
		}
		finished <- struct{}{}
	}))
	defer srv.Close()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL, nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Read(make([]byte, 1024))
	// 받는 쪽이 멈춰 있는 동안(일시정지) NAS 자리를 차지하지 않는다
	time.Sleep(200 * time.Millisecond)
	if n := st.reads.InUse(); n != 0 {
		t.Errorf("일시정지 중 사용 자리 %d", n)
	}
	cancel()
	res.Body.Close()
	select {
	case <-finished:
	case <-time.After(3 * time.Second):
		t.Fatal("취소했는데 전송이 끝나지 않음")
	}
	if len(sm.open) != 0 {
		t.Error("응답 자리가 남아 있음")
	}
}

func ffmpeg(t *testing.T, out string, args ...string) {
	t.Helper()
	bin, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg 가 없어 합성 영상을 만들 수 없음")
	}
	args = append(append([]string{"-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=320x180:r=60:d=2", "-f", "lavfi", "-i", "sine=d=2"}, args...), out)
	if b, err := exec.Command(bin, args...).CombinedOutput(); err != nil {
		t.Skipf("ffmpeg: %s", b)
	}
}

func TestProbe(t *testing.T) {
	dir := t.TempDir()
	ffmpeg(t, filepath.Join(dir, "ok.mp4"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac") // 색인이 뒤에 있는 기본 형식
	ffmpeg(t, filepath.Join(dir, "front.mp4"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart")
	ffmpeg(t, filepath.Join(dir, "444.mp4"), "-c:v", "libx264", "-pix_fmt", "yuv444p", "-c:a", "aac")
	ffmpeg(t, filepath.Join(dir, "mpeg4.mp4"), "-c:v", "mpeg4", "-c:a", "aac")
	ffmpeg(t, filepath.Join(dir, "frag.mp4"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "frag_keyframe+empty_moov")
	raw, _ := os.ReadFile(filepath.Join(dir, "ok.mp4"))
	os.WriteFile(filepath.Join(dir, "copying.mp4"), raw[:len(raw)/2], 0o644)
	os.WriteFile(filepath.Join(dir, "junk.mp4"), []byte(strings.Repeat("junk", 100)), 0o644)
	st := NewStorage(&config.Config{MediaRoot: dir, MediaSource: config.LocalSource, MaxReads: 4})
	ffprobe, _ := exec.LookPath("ffprobe")
	probe := func(name, bin string) store.ProbeResult {
		info, _ := os.Stat(filepath.Join(dir, name))
		p, err := st.Probe(context.Background(), &store.MediaRef{Path: name, Size: info.Size(), MtimeMS: info.ModTime().UnixMilli()}, bin)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		return p
	}
	for _, n := range []string{"ok.mp4", "front.mp4"} {
		p := probe(n, "")
		if p.Status != "ok" || p.DurationMS < 1950 || p.DurationMS > 2100 || p.Width != 320 || p.Height != 180 || p.FPS < 59 || p.FPS > 61 || p.VideoCodec != "avc1" || p.AudioCodec != "mp4a" || p.Bitrate == 0 {
			t.Errorf("%s = %+v", n, p)
		}
	}
	for n, want := range map[string]string{"444.mp4": "unsupported", "mpeg4.mp4": "unsupported", "copying.mp4": "failed", "junk.mp4": "failed", "frag.mp4": "failed"} {
		if p := probe(n, ""); p.Status != want || p.Note == "" {
			t.Errorf("%s = %+v, want %s", n, p, want)
		}
	}
	if ffprobe != "" {
		if p := probe("frag.mp4", ffprobe); p.Status != "ok" || p.DurationMS < 1950 {
			t.Errorf("ffprobe 보조 분석 = %+v", p)
		}
	}
}
