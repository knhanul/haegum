// nuni-music: 본인 전용 해금 강의 학습 서버와 운영 명령.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/knhanul/haegum/internal/api"
	"github.com/knhanul/haegum/internal/auth"
	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/media"
	"github.com/knhanul/haegum/internal/store"
	"github.com/knhanul/haegum/web"
)

const usage = `사용법: nuni-music <명령>
  serve                     서버 실행(기본)
  check-config              설정 검사. 비밀값은 출력하지 않음
  healthcheck               실행 중인 서버의 /healthz 확인
  backup  -dir <폴더>       온라인 백업, 무결성 확인, 일 7·주 4·월 3개 보존
  verify  -file <백업>      백업 무결성과 내용 개수 확인
  restore -file <백업>      백업 복원. 서버를 멈춘 뒤에 실행. 로그인 세션은 모두 지움`

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	cmd, args := "serve", []string{}
	if len(os.Args) > 1 {
		cmd, args = os.Args[1], os.Args[2:]
	}
	if err := run(cmd, args); err != nil {
		fmt.Fprintln(os.Stderr, "오류:", err)
		os.Exit(1)
	}
}

func run(cmd string, args []string) error {
	fset := flag.NewFlagSet(cmd, flag.ContinueOnError)
	dir := fset.String("dir", "", "백업 폴더")
	file := fset.String("file", "", "백업 파일")
	if err := fset.Parse(args); err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if cmd == "verify" {
		s, err := store.Verify(ctx, *file)
		if err == nil {
			fmt.Println("정상:", s)
		}
		return err
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	switch cmd {
	case "serve":
		return serve(ctx, cfg)
	case "check-config":
		if m := cfg.Missing(); len(m) > 0 {
			return fmt.Errorf("비어 있는 필수 설정: %v", m)
		}
		if st := media.NewStorage(cfg).Check(ctx); st.State != media.StateOK {
			return fmt.Errorf("설정은 올바르지만 NAS 상태가 %s 입니다", st.State)
		}
		fmt.Println("설정과 NAS 연결이 정상입니다")
		return nil
	case "healthcheck":
		_, port, _ := net.SplitHostPort(cfg.Addr)
		c := http.Client{Timeout: 4 * time.Second}
		res, err := c.Get("http://127.0.0.1:" + port + "/healthz")
		if err != nil {
			return err
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			return fmt.Errorf("healthz %d", res.StatusCode)
		}
		return nil
	case "backup":
		if *dir == "" {
			return errors.New("-dir 이 필요합니다")
		}
		out, err := store.Backup(ctx, filepath.Join(cfg.DataDir, store.DBFile), *dir, time.Now())
		if err == nil {
			fmt.Println("백업 완료:", out)
		}
		return err
	case "restore":
		saved, s, err := store.Restore(ctx, *file, cfg.DataDir, time.Now())
		if err != nil {
			return err
		}
		fmt.Println("복원 완료:", s)
		if saved != "" {
			fmt.Println("복원 전 DB:", saved)
		}
		return nil
	}
	return errors.New(usage)
}

func serve(ctx context.Context, cfg *config.Config) error {
	db, err := store.Open(ctx, cfg.DataDir)
	if err != nil {
		return err
	}
	defer db.Close()
	a, err := auth.New(cfg, db)
	if err != nil {
		return err
	}
	st := media.NewStorage(cfg)
	go media.RunProber(ctx, st, db, cfg.FFprobePath)
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-time.After(24 * time.Hour):
				if err := db.Prune(ctx); err != nil {
					slog.Error("prune failed", "error", err)
				}
			}
		}
	}()

	srv := &http.Server{
		Addr: cfg.Addr, Handler: api.New(ctx, cfg, db, a, st, web.Files()),
		ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 32 << 10,
	}
	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	slog.Info("listening", "addr", cfg.Addr, "origin", cfg.PublicOrigin)
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	// 재생 중인 긴 응답은 기다리지 않고 끊는다. 브라우저가 마지막 위치에서 다시 요청한다
	sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(sctx); err != nil {
		srv.Close()
	}
	return nil
}
