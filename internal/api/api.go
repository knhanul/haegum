// Package api 는 HTTP 라우팅과 응답 형식을 맡는다.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"runtime/debug"
	"strings"
	"time"

	"github.com/knhanul/haegum/internal/auth"
	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/files"
	"github.com/knhanul/haegum/internal/link"
	"github.com/knhanul/haegum/internal/media"
	"github.com/knhanul/haegum/internal/store"
)

type Server struct {
	cfg     *config.Config
	db      *store.DB
	auth    *auth.Auth
	storage *media.Storage
	stream  *media.Streamer
	web     fs.FS
	files   *files.Store
	bg      context.Context // 요청이 끝나도 이어지는 스캔용
	workerState
	scores *media.Storage
	importState
	links *link.Hub
}

func New(bg context.Context, cfg *config.Config, db *store.DB, a *auth.Auth, st *media.Storage, fst *files.Store, web fs.FS) http.Handler {
	s := &Server{cfg: cfg, db: db, auth: a, storage: st, stream: media.NewStreamer(st), files: fst, web: web, bg: bg, scores: media.NewScores(cfg, st), importState: importState{wake: make(chan struct{}, 1)}, links: link.New()}
	if err := db.RecoverImports(bg); err != nil {
		slog.Error("import recovery failed", "error", err)
	}
	go s.runImports()
	go func() {
		for {
			s.sweep()
			select {
			case <-bg.Done():
				return
			case <-time.After(6 * time.Hour):
			}
		}
	}()

	// 로그인 없이 열리는 것은 이 목록이 전부다. 나머지는 모두 guard 를 지난다
	public := http.NewServeMux()
	public.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { // NAS 와 무관한 생존 확인
		if err := db.PingContext(r.Context()); err != nil {
			http.Error(w, "db", http.StatusServiceUnavailable)
			return
		}
		io.WriteString(w, "ok\n")
	})
	public.HandleFunc("GET /login", s.loginPage)
	public.HandleFunc("GET /auth/nuni/login", a.Login)
	public.HandleFunc("GET /auth/nuni/callback", a.Callback)
	public.HandleFunc("GET /favicon.svg", s.static)
	// 홈 화면에 추가할 때 휴대전화가 로그인 정보 없이 받아 간다
	public.HandleFunc("GET /app.webmanifest", s.static)
	public.HandleFunc("GET /icons/", s.icon)
	public.HandleFunc("GET /sw.js", s.static) // 저장한 악보를 끊긴 곳에서 여는 일꾼. 내용은 비밀이 아니다

	s.workerRoutes(public)

	private := http.NewServeMux()
	s.routes(private)

	root := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		securityHeaders(w.Header(), cfg.Secure)
		if _, pattern := public.Handler(r); pattern != "" {
			public.ServeHTTP(w, r)
			return
		}
		s.guard(private).ServeHTTP(w, r)
	})
	return logging(root)
}

// guard 는 무엇을 찾기 전에 먼저 로그인과 접근 권한을 확인한다. HEAD, Range, 조건부 요청도 같다.
func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sess, err := s.auth.Check(r)
		if err == nil {
			err = s.auth.CheckWrite(r, sess)
		}
		if err == nil {
			next.ServeHTTP(w, auth.With(r, sess))
			return
		}
		page := !strings.HasPrefix(r.URL.Path, "/api/") && !strings.HasPrefix(r.URL.Path, "/assets/") && !strings.HasPrefix(r.URL.Path, "/pdfjs/")
		if page && r.Method == http.MethodGet && (errors.Is(err, auth.ErrLogin) || errors.Is(err, auth.ErrOwner) || errors.Is(err, auth.ErrSetup)) {
			q := url.Values{}
			switch {
			case errors.Is(err, auth.ErrOwner):
				q.Set("error", "not_owner")
			case errors.Is(err, auth.ErrSetup):
				q.Set("error", "setup")
			case r.URL.Path != "/":
				q.Set("next", r.URL.RequestURI())
			}
			to := "/login"
			if len(q) > 0 {
				to += "?" + q.Encode()
			}
			w.Header().Set("Cache-Control", "no-store")
			http.Redirect(w, r, to, http.StatusSeeOther)
			return
		}
		writeError(w, r, err)
	})
}

func securityHeaders(h http.Header, secure bool) {
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "same-origin")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Cross-Origin-Opener-Policy", "same-origin")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()")
	// wasm-unsafe-eval: 스캔 교재의 JPEG2000·JBIG2 그림을 PDF.js 가 WebAssembly 로 푼다
	h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
	if secure {
		h.Set("Strict-Transport-Security", "max-age=31536000")
	}
}

type recorder struct {
	http.ResponseWriter
	status int
	bytes  int64
}

func (r *recorder) WriteHeader(c int) {
	if r.status == 0 {
		r.status = c
	}
	r.ResponseWriter.WriteHeader(c)
}
func (r *recorder) Write(p []byte) (int, error) {
	if r.status == 0 {
		r.status = 200
	}
	n, err := r.ResponseWriter.Write(p)
	r.bytes += int64(n)
	return n, err
}
func (r *recorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

// logging 은 쿼리(로그인 코드가 들어 있을 수 있음), 쿠키, 주소를 남기지 않는다.
func logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec, start := &recorder{ResponseWriter: w}, time.Now()
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				slog.Error("panic", "path", r.URL.Path, "value", v, "stack", string(debug.Stack()))
				if rec.status == 0 {
					writeError(rec, r, errors.New("panic"))
				}
			}
			if r.URL.Path != "/healthz" {
				slog.Info("request", "method", r.Method, "path", r.URL.Path, "status", rec.status, "bytes", rec.bytes, "ms", time.Since(start).Milliseconds())
			}
		}()
		next.ServeHTTP(rec, r)
	})
}

// ---- 응답 ----

func writeJSON(w http.ResponseWriter, status int, v any) {
	h := w.Header()
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

var storageMessages = map[string]string{
	media.StateUnset:       "NAS 연결 설정이 아직 없습니다.",
	media.StateNotMounted:  "NAS 가 연결되어 있지 않습니다.",
	media.StateWrongShare:  "연결된 폴더가 설정한 NAS 폴더와 다릅니다.",
	media.StateNotReadOnly: "NAS 가 읽기 전용으로 연결되지 않아 사용을 멈췄습니다.",
	media.StateNoResponse:  "NAS 가 응답하지 않습니다.",
	media.StateReadError:   "NAS 를 읽는 중 오류가 났습니다.",
	media.StateEmpty:       "NAS 폴더에서 강의나 교재를 찾지 못했습니다.",
}

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	status, e := http.StatusInternalServerError, apiError{"internal", "서버 오류가 났습니다."}
	var in *store.InputError
	var se *media.StorageError
	switch {
	case errors.Is(err, auth.ErrLogin):
		status, e = 401, apiError{"login_required", "로그인이 필요합니다."}
	case errors.Is(err, auth.ErrOwner):
		status, e = 403, apiError{"not_owner", "이 서비스를 사용할 수 없는 계정입니다."}
	case errors.Is(err, auth.ErrCSRF):
		status, e = 403, apiError{"csrf", "요청을 확인할 수 없습니다. 화면을 새로고침해 주세요."}
	case errors.Is(err, auth.ErrSetup):
		status, e = 503, apiError{"setup_required", "서버 설정이 끝나지 않았습니다."}
	case errors.As(err, &in):
		status, e = 400, apiError{"invalid_input", in.Msg}
	case errors.Is(err, store.ErrNotFound):
		status, e = 404, apiError{"not_found", "찾을 수 없습니다."}
	case errors.Is(err, media.ErrFileMissing):
		status, e = 404, apiError{"file_missing", "NAS 에서 파일을 찾을 수 없습니다. 설정에서 다시 스캔해 주세요."}
	case errors.Is(err, store.ErrConflict):
		status, e = 409, apiError{"conflict", "이미 처리되었거나 다른 내용과 겹칩니다."}
	case errors.Is(err, media.ErrChanged):
		status, e = 409, apiError{"file_changed", "원본 파일이 바뀌었습니다. 설정에서 다시 스캔해 주세요."}
	case errors.Is(err, media.ErrBusy):
		w.Header().Set("Retry-After", "2")
		status, e = 503, apiError{"nas_busy", "NAS 요청이 많습니다. 잠시 후 다시 시도해 주세요."}
	case errors.Is(err, files.ErrTooLarge):
		status, e = 413, apiError{"too_large", "파일이 너무 큽니다."}
	case errors.Is(err, files.ErrFull):
		status, e = 507, apiError{"storage_full", "개인 파일을 저장할 공간이 부족합니다. 휴지통을 비우거나 용량을 늘려 주세요."}
	case errors.Is(err, files.ErrOffline):
		status, e = 503, apiError{"files_offline", "개인 파일 저장소가 연결되어 있지 않습니다. 잠시 후 다시 시도해 주세요."}
	case errors.Is(err, files.ErrMissing):
		status, e = 404, apiError{"file_missing", "저장된 파일을 찾을 수 없습니다. 같은 파일을 다시 연결해 주세요."}
	case errors.As(err, &se):
		w.Header().Set("Retry-After", "5")
		status, e = 503, apiError{"nas_" + se.State, storageMessages[se.State]}
	case r.Context().Err() != nil:
		status = 499 // 브라우저가 먼저 끊음. 받을 사람이 없다
	default:
		slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
	}
	if r.Method == http.MethodHead {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(status)
		return
	}
	writeJSON(w, status, map[string]apiError{"error": e})
}

type handler func(http.ResponseWriter, *http.Request, string) error

// h 는 세션의 사용자 ID 를 넘기고 오류를 공통 형식으로 바꾼다.
func h(fn handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := fn(w, r, auth.From(r.Context()).UserID); err != nil {
			writeError(w, r, err)
		}
	}
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return &store.InputError{Msg: "요청 형식이 올바르지 않습니다"}
	}
	if dec.More() {
		return &store.InputError{Msg: "요청 형식이 올바르지 않습니다"}
	}
	return nil
}
