// omr-worker 는 악보 인식 작업기다. 앱과 다른 이미지로 띄우고 작업이 있을 때만 인식 프로그램을 실행한다.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/knhanul/haegum/internal/omr"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "sandbox" {
		fail(omr.Sandbox(os.Args[2:]).Error()) // 성공하면 다른 프로그램으로 바뀌어 여기로 오지 않는다
	}
	omr.Hide()
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	host, _ := os.Hostname()
	limit, err := time.ParseDuration(env("OMR_TIMEOUT", "5m"))
	if err != nil || limit < 10*time.Second {
		fail("OMR_TIMEOUT 은 5m 같은 시간이어야 합니다")
	}
	w := &omr.Worker{
		Server: env("OMR_SERVER", ""), Token: env("OMR_WORKER_TOKEN", ""), Name: env("OMR_NAME", host),
		Bin:     env("OMR_BIN", "/opt/audiveris/bin/Audiveris"),
		Timeout: limit, Poll: 5 * time.Second, Client: &http.Client{Timeout: 5 * time.Minute},
		MScore: env("MSCORE_BIN", ""), MScoreLib: env("MSCORE_LIB", ""), EngineTimeout: 3 * time.Minute,
	}
	if w.Server == "" || w.Token == "" {
		fail("OMR_SERVER 와 OMR_WORKER_TOKEN 이 필요합니다")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := w.Run(ctx); err != nil {
		fail(err.Error())
	}
}

func fail(msg string) { fmt.Fprintln(os.Stderr, msg); os.Exit(1) }
