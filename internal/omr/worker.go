// Package omr 은 악보 인식기(Audiveris)를 돌리는 작업기다. 웹 서버와 다른 프로세스로 띄우고 HTTPS 로만 이야기한다.
// 같은 서버의 컨테이너로도, 집 컴퓨터에서도 같은 방식으로 돈다. DB 와 NAS 에는 닿지 않는다.
package omr

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

type Worker struct {
	Server  string // https://haegum.nuni.co.kr 또는 http://haegum:3180
	Token   string
	Name    string
	Bin     string        // Audiveris 실행 파일
	Timeout time.Duration // 한 쪽에 쓰는 시간
	Poll    time.Duration
	Client  *http.Client

	MScore        string // MuseScore 실행 파일. 비우면 변환 일은 받지 않는다
	MScoreLib     string
	EngineTimeout time.Duration
	screen        screen
}

var errStopped = errors.New("stopped")

func (w *Worker) call(ctx context.Context, method, path string, body io.Reader, out any) (int, error) {
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(w.Server, "/")+"/api/v1/worker"+path, body)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+w.Token)
	req.Header.Set("X-Worker", w.Name)
	res, err := w.Client.Do(req)
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		return res.StatusCode, fmt.Errorf("%s %s: %d", method, path, res.StatusCode)
	}
	switch v := out.(type) {
	case nil:
	case io.Writer:
		_, err = io.Copy(v, res.Body)
	default:
		if res.StatusCode != 204 {
			err = json.NewDecoder(res.Body).Decode(v)
		}
	}
	return res.StatusCode, err
}

func jsonBody(v any) io.Reader { b, _ := json.Marshal(v); return bytes.NewReader(b) }

// Run 은 멈추라고 할 때까지 작업을 하나씩 처리한다.
func (w *Worker) Run(ctx context.Context) error {
	if _, err := exec.LookPath(w.Bin); err != nil {
		return fmt.Errorf("인식 프로그램을 찾을 수 없습니다: %w", err)
	}
	defer w.screen.down()
	engine, again := "", time.Now()
	probe := func() {
		if w.MScore == "" || engine != "" || time.Now().Before(again) {
			return
		}
		again = time.Now().Add(time.Minute) // 못 찾으면 1분마다 다시 본다. 악보 인식은 그동안에도 한다
		v, err := w.engineVersion(ctx)
		if err != nil && ctx.Err() == nil {
			slog.Error("score engine unavailable", "error", err)
		}
		engine = v
	}
	probe()
	slog.Info("omr worker started", "server", w.Server, "name", w.Name, "engine", engine)
	failing := false
	for ctx.Err() == nil {
		probe()
		if engine != "" {
			var j engineJob
			if code, err := w.call(ctx, "POST", "/engine/claim", jsonBody(map[string]string{"engine": engine}), &j); err == nil && code == 200 {
				w.engine(ctx, &j)
				continue
			}
		}
		var c struct {
			JobID string `json:"job_id"`
			Pages []int  `json:"pages"`
		}
		code, err := w.call(ctx, "POST", "/claim", jsonBody(struct{}{}), &c)
		if err != nil && ctx.Err() == nil && !failing {
			slog.Error("claim failed", "error", err) // 같은 오류를 계속 적지 않는다
		}
		failing = err != nil
		if err == nil && code == 200 {
			w.job(ctx, c.JobID, c.Pages)
			continue
		}
		select {
		case <-ctx.Done():
		case <-time.After(w.Poll):
		}
	}
	return nil
}

func (w *Worker) job(ctx context.Context, id string, pages []int) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	start := time.Now()
	status := make(chan string, 1)
	go func() { // 살아 있다는 소식을 보내고, 취소되면 돌던 인식을 멈춘다
		msg, misses := "준비 중", 0
		for {
			var r struct {
				Continue bool `json:"continue"`
			}
			_, err := w.call(ctx, "POST", "/jobs/"+id+"/beat", jsonBody(map[string]string{"message": msg}), &r)
			if err != nil {
				misses++
			} else {
				misses = 0
			}
			if err == nil && !r.Continue || misses > 6 {
				cancel(errStopped)
				return
			}
			select {
			case <-ctx.Done():
				return
			case msg = <-status:
			case <-time.After(10 * time.Second):
			}
		}
	}()
	var log strings.Builder
	for i, p := range pages {
		select {
		case status <- fmt.Sprintf("%d/%d쪽 읽는 중", i+1, len(pages)):
		default:
		}
		xml, out, err := w.page(ctx, id, p)
		fmt.Fprintf(&log, "[%d쪽] %s\n", p, summary(out))
		if ctx.Err() != nil {
			slog.Info("job stopped", "job", id)
			return
		}
		path := fmt.Sprintf("/jobs/%s/pages/%d", id, p)
		if err != nil {
			fmt.Fprintf(&log, "%v\n", err)
			path += "?error=" + url.QueryEscape(err.Error())
			xml = nil
		}
		if _, err := w.call(ctx, "PUT", path, bytes.NewReader(xml), nil); err != nil {
			slog.Error("upload failed", "job", id, "error", err)
			return // 기한이 지나면 서버가 다시 줄을 세운다
		}
	}
	if _, err := w.call(ctx, "POST", "/jobs/"+id+"/finish", jsonBody(map[string]string{"log": log.String()}), nil); err != nil {
		slog.Error("finish failed", "job", id, "error", err)
		return
	}
	slog.Info("job finished", "job", id, "pages", len(pages), "ms", time.Since(start).Milliseconds())
}

func (w *Worker) page(ctx context.Context, id string, page int) (xml []byte, out string, err error) {
	dir, err := os.MkdirTemp("", "omr-")
	if err != nil {
		return nil, "", errors.New("작업 공간을 만들지 못했습니다")
	}
	defer os.RemoveAll(dir)
	img := filepath.Join(dir, "page.png")
	f, err := os.Create(img)
	if err != nil {
		return nil, "", err
	}
	_, err = w.call(ctx, "GET", fmt.Sprintf("/jobs/%s/pages/%d", id, page), nil, f)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return nil, "", errors.New("쪽 그림을 받지 못했습니다")
	}
	tctx, cancel := context.WithTimeout(ctx, w.Timeout)
	defer cancel()
	cmd := exec.CommandContext(tctx, w.Bin, "-batch", "-transcribe", "-export", "-output", filepath.Join(dir, "out"), img)
	// 실행기가 띄운 자바까지 한 묶음으로 끝낸다
	boxed(cmd, dir, "_JAVA_OPTIONS="+os.Getenv("_JAVA_OPTIONS")+" -Djava.io.tmpdir="+dir)
	cmd.WaitDelay = 5 * time.Second
	var buf limited
	cmd.Stdout, cmd.Stderr = &buf, &buf
	err = cmd.Run()
	out = buf.String()
	if tctx.Err() == context.DeadlineExceeded {
		return nil, out, fmt.Errorf("%d분 안에 끝나지 않아 멈췄습니다", int(w.Timeout.Minutes()))
	}
	if ru, ok := cmd.ProcessState.SysUsage().(*syscall.Rusage); ok {
		slog.Info("page done", "job", id, "page", page, "max_rss_mb", ru.Maxrss>>10, "cpu_s", int(cmd.ProcessState.UserTime().Seconds()))
	}
	found, _ := filepath.Glob(filepath.Join(dir, "out", "*.mxl"))
	if len(found) == 0 {
		// 오선이 없는 쪽(정간보, 글)은 "invalid" 로 표시하고 오류로 끝난다. 다시 해도 같으므로 이유를 바로 알린다
		if err != nil && !strings.Contains(out, "flagged as invalid") {
			return nil, out, errors.New("인식 프로그램이 오류로 끝났습니다")
		}
		return nil, out, errors.New("이 쪽에서 오선 악보를 찾지 못했습니다")
	}
	xml, err = os.ReadFile(found[0])
	return xml, out, err
}

// limited 는 마지막 64KB 만 남긴다.
type limited struct{ b []byte }

func (l *limited) Write(p []byte) (int, error) {
	l.b = append(l.b, p...)
	if len(l.b) > 64<<10 {
		l.b = l.b[len(l.b)-64<<10:]
	}
	return len(p), nil
}
func (l *limited) String() string { return string(l.b) }

// summary 는 경고와 오류 줄만 남긴다. 임시 경로는 지운다.
func summary(out string) string {
	var keep []string
	for _, l := range strings.Split(out, "\n") {
		if (strings.HasPrefix(l, "WARN") || strings.HasPrefix(l, "ERROR") || strings.Contains(l, "exported to")) && len(keep) < 12 {
			if i := strings.Index(l, "|"); i > 0 {
				l = strings.Fields(l)[0] + " " + strings.TrimSpace(l[i+1:])
			}
			keep = append(keep, strings.ReplaceAll(l, os.TempDir(), ""))
		}
	}
	if len(keep) == 0 {
		return "경고 없음"
	}
	return strings.Join(keep, "\n")
}
