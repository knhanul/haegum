// nuni-music: 개인용 해금 강의 학습 서버와 운영 명령.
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
	"github.com/knhanul/haegum/internal/setup"
	"github.com/knhanul/haegum/internal/store"
	"github.com/knhanul/haegum/web"
)

const usage = `사용법: nuni-music <명령>
  serve                     서버 실행(기본)
  check-config              설정 검사. 비밀값은 출력하지 않음
  healthcheck               실행 중인 서버의 /healthz 확인
  backup  -dir <폴더>       온라인 백업, 무결성 확인, 일 7·주 4·월 3개 보존
  setup-library [-performance <이름>]... [-apply]
                            새 파일 등록과 교재 쪽 연결. -apply 가 없으면 사본에서 해 보고 결과만 보여 줌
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
	apply := fset.Bool("apply", false, "실제로 반영")
	var performances []string
	fset.Func("performance", "강의가 아니라 연주로 등록할 영상 이름의 낱말들. 여러 번 쓸 수 있음", func(s string) error {
		performances = append(performances, s)
		return nil
	})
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
	case "setup-library":
		return setupLibrary(ctx, cfg, performances, *apply)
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

// setupLibrary 는 먼저 DB 사본에서 끝까지 해 보고, 그 결과에 문제가 없을 때만 실제 DB 에 반영한다.
func setupLibrary(ctx context.Context, cfg *config.Config, performances []string, apply bool) error {
	db, err := store.Attach(ctx, filepath.Join(cfg.DataDir, store.DBFile))
	if err != nil {
		return err
	}
	defer db.Close()
	files, err := media.NewStorage(cfg).Scan(ctx)
	if err != nil {
		return err
	}
	tmp, err := os.MkdirTemp("", "setup-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	trial := filepath.Join(tmp, store.DBFile)
	if err := db.CopyTo(ctx, trial); err != nil {
		return err
	}
	dry, err := store.Attach(ctx, trial)
	if err != nil {
		return err
	}
	defer dry.Close()
	fmt.Println("== 미리보기(사본에서 실행) ==")
	if err := setup.Run(ctx, dry, files, performances, os.Stdout); err != nil {
		return fmt.Errorf("실제 DB 는 바꾸지 않았습니다: %w", err)
	}
	if !apply {
		fmt.Println("실제 DB 는 바꾸지 않았습니다. 반영하려면 -apply 를 붙이세요")
		return nil
	}
	fmt.Println("== 실제 반영 ==")
	return setup.Run(ctx, db, files, performances, os.Stdout)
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
