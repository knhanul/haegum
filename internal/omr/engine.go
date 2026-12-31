package omr

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// 악보 변환(MuseScore). 원본을 MusicXML 로 읽고, 고친 악보를 MSCZ, PDF, MIDI, 그림, 소리로 만든다.

type engineJob struct {
	ID     string   `json:"id"`
	Kind   string   `json:"kind"`
	Ext    string   `json:"ext"`
	Format string   `json:"format"`
	Name   string   `json:"name"`
	Inputs []string `json:"inputs"`
}

var versionLine = regexp.MustCompile(`\d+\.\d+(\.\d+)?`)

// engineVersion 은 변환기의 버전을 한 번 물어본다. 결과를 다시 쓸지 정하는 열쇠에 들어간다.
func (w *Worker) engineVersion(ctx context.Context) (string, error) {
	dir, err := os.MkdirTemp("", "ms-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	out, err := w.mscore(ctx, dir, "--version")
	if v := versionLine.FindString(out); v != "" {
		return "MuseScore " + v, nil
	}
	if err == nil {
		err = errors.New("버전을 읽지 못했습니다")
	}
	return "", fmt.Errorf("%w: %s", err, tailOf(out, 300))
}

func tailOf(s string, n int) string {
	if len(s) > n {
		s = s[len(s)-n:]
	}
	return strings.ToValidUTF8(strings.TrimSpace(s), "")
}

func (w *Worker) mscore(ctx context.Context, dir string, args ...string) (out string, err error) {
	ctx, cancel := context.WithTimeout(ctx, w.EngineTimeout)
	defer cancel()
	for range 3 {
		out, err = w.mscoreOnce(ctx, dir, args...)
		if ctx.Err() != nil || !strings.Contains(out, "Could not connect to") {
			return out, err
		}
		w.screen.down() // 화면이 사라졌다. 악보 탓이 아니므로 새로 띄워 다시 한다
	}
	return out, err
}

func (w *Worker) mscoreOnce(ctx context.Context, dir string, args ...string) (string, error) {
	display, err := w.screen.up()
	if err != nil {
		return "", err
	}
	cmd := exec.CommandContext(ctx, w.MScore, args...)
	boxed(cmd, dir, "DISPLAY="+display, "LD_LIBRARY_PATH="+w.MScoreLib, "QT_QPA_PLATFORM=xcb", "QTWEBENGINE_DISABLE_SANDBOX=1")
	cmd.WaitDelay = 5 * time.Second
	var buf limited
	cmd.Stdout, cmd.Stderr = &buf, &buf
	err = cmd.Run()
	if ctx.Err() == context.DeadlineExceeded {
		return buf.String(), fmt.Errorf("%d초 안에 끝나지 않아 멈췄습니다", int(w.EngineTimeout.Seconds()))
	}
	if cmd.ProcessState == nil {
		return buf.String(), err
	}
	if ru, ok := cmd.ProcessState.SysUsage().(*syscall.Rusage); ok {
		slog.Info("engine run", "max_rss_mb", ru.Maxrss>>10, "ms", cmd.ProcessState.UserTime().Milliseconds())
	}
	return buf.String(), err
}

func (w *Worker) engine(ctx context.Context, j *engineJob) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	go func() {
		misses := 0
		for {
			var r struct {
				Continue bool `json:"continue"`
			}
			_, err := w.call(ctx, "POST", "/engine/"+j.ID+"/beat", jsonBody(map[string]string{"message": "변환 중"}), &r)
			if misses++; err == nil {
				misses = 0
			}
			if err == nil && !r.Continue || misses > 6 {
				cancel(errStopped)
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(10 * time.Second):
			}
		}
	}()
	dir, err := os.MkdirTemp("", "ms-")
	if err != nil {
		return
	}
	defer os.RemoveAll(dir)
	start := time.Now()
	out, reopen, log, err := w.convert(ctx, dir, j)
	if ctx.Err() != nil {
		return
	}
	log = strings.ReplaceAll(log, dir, "")
	if err == nil {
		err = w.deliver(ctx, j, out, reopen, tailOf(log, 4000))
		if err != nil {
			slog.Error("engine upload failed", "job", j.ID, "error", err)
			return // 기한이 지나면 서버가 다시 줄을 세운다
		}
		slog.Info("engine job finished", "job", j.ID, "kind", j.Kind, "format", j.Format, "ms", time.Since(start).Milliseconds())
		return
	}
	slog.Error("engine job failed", "job", j.ID, "error", err)
	w.call(ctx, "POST", "/engine/"+j.ID+"/fail", jsonBody(map[string]string{"message": err.Error(), "log": tailOf(log, 4000)}), nil)
}

func (w *Worker) convert(ctx context.Context, dir string, j *engineJob) (out, reopen, log string, err error) {
	fetch := func(n int, ext string) (string, error) {
		p := filepath.Join(dir, fmt.Sprintf("in%03d.%s", n, ext))
		f, err := os.Create(p)
		if err != nil {
			return "", err
		}
		_, err = w.call(ctx, "GET", fmt.Sprintf("/engine/%s/input/%d", j.ID, n), nil, f)
		if e := f.Close(); err == nil {
			err = e
		}
		if err != nil {
			return "", errors.New("악보 파일을 받지 못했습니다")
		}
		return p, nil
	}
	run := func(in, ext string) (string, error) {
		o := strings.TrimSuffix(in, filepath.Ext(in)) + "-out." + ext
		args := []string{"-o", o, in}
		if ext == "png" {
			args = append([]string{"-r", "200"}, args...)
		}
		text, err := w.mscore(ctx, dir, args...)
		log += text + "\n"
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		pages, _ := filepath.Glob(strings.TrimSuffix(o, "."+ext) + "-*." + ext)
		if i, e := os.Stat(o); e == nil && i.Size() > 0 {
			return o, nil
		}
		if len(pages) == 1 {
			return pages[0], nil
		}
		if len(pages) > 1 {
			return zipPages(filepath.Join(dir, "pages.zip"), pages)
		}
		switch low := strings.ToLower(text); {
		case strings.Contains(low, "newer version") || strings.Contains(low, "too new"):
			return "", errors.New("이 변환기보다 새 MuseScore 에서 저장한 파일입니다. MuseScore 에서 MusicXML 로 내보내 등록해 주세요")
		case strings.Contains(text, "corrupted") || strings.Contains(low, "bad format"):
			return "", errors.New("파일이 손상되었거나 악보 형식이 아닙니다")
		case err != nil && strings.Contains(err.Error(), "멈췄습니다"):
			return "", err
		}
		return "", errors.New("변환기가 이 악보를 처리하지 못했습니다")
	}
	switch j.Kind {
	case "import":
		in, err := fetch(0, j.Ext)
		if err != nil {
			return "", "", log, err
		}
		out, err = run(in, "musicxml")
		return out, "", log, err
	case "songbook":
		if len(j.Inputs) == 0 {
			return "", "", log, errors.New("묶을 악보가 없습니다")
		}
		var list []string
		for i, title := range j.Inputs {
			in, err := fetch(i, "musicxml")
			if err == nil {
				in, err = run(in, "pdf")
			}
			if err != nil {
				return "", "", log, fmt.Errorf("%s: %w", title, err)
			}
			list = append(list, in)
		}
		out = filepath.Join(dir, "book.pdf")
		cmd := exec.CommandContext(ctx, "pdfunite", append(list, out)...)
		cmd.Env = cleanEnv()
		b, err := cmd.CombinedOutput()
		log += string(b)
		if err != nil {
			err = errors.New("PDF 를 한 권으로 묶지 못했습니다")
		}
		return out, "", log, err
	}
	in, err := fetch(0, j.Ext)
	if err != nil {
		return "", "", log, err
	}
	if out, err = run(in, j.Format); err != nil || j.Format != "mscz" {
		return out, "", log, err
	}
	// 만든 MSCZ 를 처음부터 다시 열어 본다. 서버가 원래 악보와 음과 글자를 견준다
	reopen, err = run(out, "musicxml")
	return out, reopen, log, err
}

// 여러 쪽 그림은 쪽 순서대로 묶는다.
func zipPages(to string, pages []string) (string, error) {
	num := regexp.MustCompile(`-(\d+)\.\w+$`)
	n := func(p string) int {
		if m := num.FindStringSubmatch(p); m != nil {
			v, _ := strconv.Atoi(m[1])
			return v
		}
		return 0
	}
	sort.Slice(pages, func(a, b int) bool { return n(pages[a]) < n(pages[b]) })
	f, err := os.Create(to)
	if err != nil {
		return "", err
	}
	defer f.Close()
	z := zip.NewWriter(f)
	for i, p := range pages {
		b, err := os.ReadFile(p)
		if err != nil {
			return "", err
		}
		e, err := z.Create(fmt.Sprintf("%02d%s", i+1, filepath.Ext(p)))
		if err != nil {
			return "", err
		}
		e.Write(b)
	}
	return to, z.Close()
}

func (w *Worker) deliver(ctx context.Context, j *engineJob, out, reopen, log string) error {
	pr, pw := io.Pipe()
	m := multipart.NewWriter(pw)
	go func() {
		err := func() error {
			if err := m.WriteField("log", log); err != nil {
				return err
			}
			for k, p := range map[string]string{"out": out, "reopen": reopen} {
				if p == "" {
					continue
				}
				f, err := os.Open(p)
				if err != nil {
					return err
				}
				part, err := m.CreateFormFile(k, filepath.Base(p))
				if err == nil {
					_, err = io.Copy(part, f)
				}
				f.Close()
				if err != nil {
					return err
				}
			}
			return m.Close()
		}()
		pw.CloseWithError(err)
	}()
	req, err := http.NewRequestWithContext(ctx, "PUT", strings.TrimRight(w.Server, "/")+"/api/v1/worker/engine/"+j.ID+"/result", pr)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+w.Token)
	req.Header.Set("X-Worker", w.Name)
	req.Header.Set("Content-Type", m.FormDataContentType())
	res, err := w.Client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 500))
		return fmt.Errorf("result: %d %s", res.StatusCode, bytes.TrimSpace(b))
	}
	return nil
}
