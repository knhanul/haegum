package api_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/google/uuid"

	"github.com/knhanul/haegum/internal/api"
	"github.com/knhanul/haegum/internal/auth"
	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/files"
	"github.com/knhanul/haegum/internal/media"
	"github.com/knhanul/haegum/internal/nunitest"
	"github.com/knhanul/haegum/internal/omr"
	"github.com/knhanul/haegum/internal/scoretest"
	"github.com/knhanul/haegum/internal/store"
)

type env struct {
	t      *testing.T
	cfg    *config.Config
	db     *store.DB
	idp    *nunitest.Fake
	media  string
	app    *httptest.Server
	client *http.Client
	csrf   string
}

func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == "sandbox" { // 작업기가 자기 자신을 다시 실행한다
		fmt.Fprintln(os.Stderr, omr.Sandbox(os.Args[2:]))
		os.Exit(1)
	}
	if len(os.Args) > 1 && os.Args[1] == "fake-mscore" {
		if err := scoretest.FakeEngine(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		os.Exit(0)
	}
	if os.Getenv("LOGS") == "" {
		slog.SetDefault(slog.New(slog.DiscardHandler))
	}
	os.Exit(m.Run())
}

const secret = "test-client-secret-value"

func setup(t *testing.T, change ...func(*config.Config)) *env {
	t.Helper()
	e := &env{t: t, media: t.TempDir()}
	var appHandler http.Handler
	e.app = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { appHandler.ServeHTTP(w, r) }))
	t.Cleanup(e.app.Close)
	var idpHandler http.Handler
	idp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { idpHandler.ServeHTTP(w, r) }))
	t.Cleanup(idp.Close)
	e.idp = nunitest.New(idp.URL, "nuni-music-web", secret, e.app.URL)
	idpHandler = e.idp
	e.cfg = &config.Config{
		PublicOrigin: e.app.URL, DataDir: t.TempDir(), MediaRoot: e.media, MediaSource: config.LocalSource, MediaExclude: []string{"제외"}, MaxReads: 4,
		Issuer: idp.URL, InternalURL: idp.URL, ClientID: "nuni-music-web", ClientSecret: secret, Brand: "nuni", OwnerID: nunitest.Owner, SessionSecret: strings.Repeat("s", 40),
	}
	for _, f := range change {
		f(e.cfg)
	}
	ctx, cancel := context.WithCancel(context.Background())
	var err error
	if e.db, err = store.Open(ctx, e.cfg.DataDir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cancel(); e.db.Close() })
	a, err := auth.New(e.cfg, e.db)
	if err != nil {
		t.Fatal(err)
	}
	web := fstest.MapFS{"index.html": {Data: []byte("<title>APP</title>")}, "assets/a.js": {Data: []byte("app code")}, "favicon.svg": {Data: []byte("<svg/>")}, "icons/192.png": {Data: []byte("png")}}
	e.cfg.FilesDir, e.cfg.FilesQuota = filepath.Join(e.cfg.DataDir, "files"), max(e.cfg.FilesQuota, 1<<20)
	fst, err := files.New(e.cfg, media.CheckWritable)
	if err != nil {
		t.Fatal(err)
	}
	appHandler = api.New(ctx, e.cfg, e.db, a, media.NewStorage(e.cfg), fst, web)
	e.newBrowser()
	return e
}

func (e *env) newBrowser() {
	jar, _ := cookiejar.New(nil)
	e.client = &http.Client{Jar: jar}
	e.csrf = ""
}

// login 은 실제 리다이렉트를 모두 따라가고 마지막 주소를 돌려준다.
func (e *env) login() string {
	e.t.Helper()
	res, err := e.client.Get(e.app.URL + "/auth/nuni/login")
	if err != nil {
		e.t.Fatal(err)
	}
	res.Body.Close()
	if res.Request.URL.Path == "/" {
		var me struct {
			CSRF string `json:"csrf_token"`
		}
		e.json("GET", "/auth/me", nil, 200, &me)
		e.csrf = me.CSRF
	}
	return res.Request.URL.RequestURI()
}

func (e *env) do(method, path string, body any, headers ...string) (*http.Response, []byte) {
	e.t.Helper()
	var rd io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		rd = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, e.app.URL+path, rd)
	if err != nil {
		e.t.Fatal(err)
	}
	if method != "GET" && method != "HEAD" {
		req.Header.Set("Origin", e.app.URL)
		req.Header.Set("X-CSRF-Token", e.csrf)
	}
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := e.client.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		e.t.Fatal(err)
	}
	return res, raw
}

func (e *env) json(method, path string, body any, want int, out any) {
	e.t.Helper()
	res, raw := e.do(method, "/api/v1"+path, body)
	if res.StatusCode != want {
		e.t.Fatalf("%s %s = %d, want %d: %s", method, path, res.StatusCode, want, raw)
	}
	if out != nil {
		if err := json.Unmarshal(raw, out); err != nil {
			e.t.Fatalf("%s %s: %v: %s", method, path, err, raw)
		}
	}
}

func (e *env) write(rel string, body []byte) {
	e.t.Helper()
	p := filepath.Join(e.media, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		e.t.Fatal(err)
	}
	if err := os.WriteFile(p, body, 0o644); err != nil {
		e.t.Fatal(err)
	}
}

type scan struct {
	ID     string         `json:"id"`
	State  string         `json:"state"`
	Error  string         `json:"error"`
	Counts map[string]int `json:"counts"`
	Items  []struct {
		ID, Change, Name, Kind string
		Default                string `json:"default_action"`
		MediaID                string `json:"media_id"`
		Relink                 []struct {
			MediaID string `json:"media_id"`
		}
	} `json:"items"`
}

func (e *env) scan() scan {
	e.t.Helper()
	var s scan
	e.json("POST", "/admin/scans", map[string]any{}, 202, &s)
	for range 200 {
		e.json("GET", "/admin/scans/"+s.ID, nil, 200, &s)
		if s.State != "running" {
			return s
		}
		time.Sleep(10 * time.Millisecond)
	}
	e.t.Fatal("scan did not finish")
	return s
}

func (e *env) apply(s scan, decisions ...map[string]any) map[string]int {
	e.t.Helper()
	if decisions == nil {
		decisions = []map[string]any{}
	}
	var r map[string]int
	e.json("POST", "/admin/scans/"+s.ID+"/apply", map[string]any{"decisions": decisions}, 200, &r)
	return r
}

type lesson struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Type     string `json:"lesson_type"`
	CourseID string `json:"course_id"`
	Video    struct {
		ID, Status string
	} `json:"video"`
	Progress progress `json:"progress"`
}
type progress struct {
	PositionMS int64  `json:"position_ms"`
	WatchedMS  int64  `json:"watched_ms"`
	PracticeMS int64  `json:"practice_ms"`
	Completion string `json:"completion_mode"`
	Version    int64  `json:"version"`
	Favorite   bool   `json:"favorite"`
	Percent    float64
}

func (e *env) lessons() []lesson {
	e.t.Helper()
	var l []lesson
	e.json("GET", "/progress", nil, 200, &l)
	return l
}

func (e *env) setDuration(ms int64) {
	e.t.Helper()
	if _, err := e.db.Exec(`UPDATE media_files SET duration_ms = ?, status = 'ok' WHERE kind = 'video'`, ms); err != nil {
		e.t.Fatal(err)
	}
}

// ---- 인증 ----

func TestLoginFlowAndOwnerOnly(t *testing.T) {
	e := setup(t)
	if got := e.login(); got != "/" {
		t.Fatalf("owner login ended at %s", got)
	}
	q := e.idp.Authz
	for _, k := range []string{"state", "nonce", "code_challenge"} {
		if q.Get(k) == "" {
			t.Errorf("authorize 에 %s 가 없음", k)
		}
	}
	if q.Has("idp_hint") || q.Has("prompt") {
		t.Error("idp_hint, prompt 는 보내지 않아야 함")
	}
	if e.idp.Revoked != 1 {
		t.Error("refresh token 을 폐기하지 않음")
	}
	if _, body := e.do("GET", "/", nil); !strings.Contains(string(body), "APP") {
		t.Error("소유자에게 앱 화면이 보이지 않음")
	}

	// 다른 계정: 세션을 만들지 않고, API 는 403, 화면은 이유를 안내하며 반복 이동하지 않는다
	e.newBrowser()
	e.idp.Subject = nunitest.Other
	if got := e.login(); got != "/login?error=not_owner" {
		t.Fatalf("other login ended at %s", got)
	}
	if res, _ := e.do("GET", "/api/v1/courses", nil); res.StatusCode != 403 {
		t.Errorf("other account = %d, want 403", res.StatusCode)
	}
	e.login()
	if e.idp.Authz.Get("prompt") != "login" {
		t.Error("거부된 뒤에는 계정을 다시 물어야 함")
	}
	var users, sessions int
	e.db.QueryRow(`SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM sessions)`).Scan(&users, &sessions)
	if users != 1 || sessions != 1 {
		t.Errorf("다른 계정이 기록됨: users=%d sessions=%d", users, sessions)
	}
}

func TestAdminLogin(t *testing.T) {
	e := setup(t)
	e.write("중급/중급1강.mp4", []byte("0123456789"))
	e.login()
	e.apply(e.scan())
	id := e.lessons()[0].ID
	save := func(ms int) {
		e.json("PUT", "/lessons/"+id+"/progress", map[string]any{"request_id": uuid.NewString(), "base_version": 0, "position_ms": ms}, 200, nil)
	}
	position := func() int64 { return e.lessons()[0].Progress.PositionMS }
	save(1000)
	owner, csrf := e.client, e.csrf

	// 소유자가 아닌 관리자: 들어올 수 있고, 진도는 소유자와 섞이지 않는다
	e.newBrowser()
	e.idp.Subject = nunitest.Admin
	if got := e.login(); got != "/" {
		t.Fatalf("admin login ended at %s", got)
	}
	if got := position(); got != 0 {
		t.Errorf("관리자에게 소유자의 위치가 보임: %d", got)
	}
	save(2000)
	e.client, e.csrf = owner, csrf
	if got := position(); got != 1000 {
		t.Errorf("소유자의 위치가 바뀜: %d", got)
	}

	// 브랜드 관리자, 참이 아닌 값은 막힌다
	for name, claims := range map[string]map[string]any{
		"brand_admin": {"platform_admin": false, "brand_role": "brand_admin"},
		"없음":          {"platform_admin": nil},
		"문자열":         {"platform_admin": "true"},
	} {
		e.newBrowser()
		e.idp.Tamper = claims
		if got := e.login(); got == "/" {
			t.Errorf("%s 로 로그인됨", name)
		}
	}
}

func TestOwnerChangeInvalidatesSession(t *testing.T) {
	e := setup(t)
	e.login()
	e.cfg.OwnerID = nunitest.Other
	if res, _ := e.do("GET", "/api/v1/auth/me", nil); res.StatusCode != 403 {
		t.Fatalf("status %d, want 403", res.StatusCode)
	}
}

func TestTamperedTokensAreRejected(t *testing.T) {
	past := time.Now().Add(-time.Hour).Unix()
	cases := map[string]func(*nunitest.Fake){
		"signature": func(f *nunitest.Fake) { f.BadSig = true },
		"alg none":  func(f *nunitest.Fake) { f.Alg = "none" },
		"alg HS256": func(f *nunitest.Fake) { f.Alg = "HS256" },
		"issuer":    func(f *nunitest.Fake) { f.Tamper = map[string]any{"iss": "https://evil.example"} },
		"audience":  func(f *nunitest.Fake) { f.Tamper = map[string]any{"aud": "other-client"} },
		"expired":   func(f *nunitest.Fake) { f.Tamper = map[string]any{"exp": past} },
		"nonce":     func(f *nunitest.Fake) { f.Tamper = map[string]any{"nonce": "x"} },
		"brand":     func(f *nunitest.Fake) { f.Tamper = map[string]any{"brand_id": "other"} },
		"subject":   func(f *nunitest.Fake) { f.Tamper = map[string]any{"sub": "me@example.com"} },
		"future":    func(f *nunitest.Fake) { f.Tamper = map[string]any{"iat": time.Now().Add(time.Hour).Unix()} },
		"at_hash":   func(f *nunitest.Fake) { f.Tamper = map[string]any{"at_hash": "AAAAAAAAAAAAAAAAAAAAAA"} },
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			e := setup(t)
			change(e.idp)
			if got := e.login(); got != "/login?error=failed" {
				t.Fatalf("ended at %s", got)
			}
			if res, _ := e.do("GET", "/api/v1/courses", nil); res.StatusCode != 401 {
				t.Errorf("status %d, want 401", res.StatusCode)
			}
		})
	}
}

func TestCallbackStateAndOutage(t *testing.T) {
	e := setup(t)
	for _, u := range []string{"/auth/nuni/callback?code=x&state=y", "/auth/nuni/callback", "/auth/nuni/callback?error=access_denied"} {
		res, _ := e.do("GET", u, nil)
		if got := res.Request.URL.RequestURI(); got != "/login?error=expired" {
			t.Errorf("%s ended at %s", u, got)
		}
	}
	// 로그인을 시작한 뒤 state 를 바꿔치기
	e.client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	e.do("GET", "/auth/nuni/login", nil)
	res, _ := e.do("GET", "/auth/nuni/callback?code=x&state=wrong", nil)
	if got := res.Header.Get("Location"); got != "/login?error=expired" {
		t.Errorf("wrong state → %s", got)
	}
	// 누니 ID 장애: 새 로그인은 안내, 이미 유효한 세션은 유지
	e.newBrowser()
	e.login()
	e.idp.Down = true
	if res, _ := e.do("GET", "/api/v1/courses", nil); res.StatusCode != 200 {
		t.Errorf("기존 세션 = %d", res.StatusCode)
	}
}

func TestSetupMissingLocksEverything(t *testing.T) {
	e := setup(t, func(c *config.Config) { c.OwnerID = "" })
	for path, want := range map[string]int{"/api/v1/courses": 503, "/api/v1/videos/x/stream": 503, "/assets/a.js": 503, "/healthz": 200} {
		if res, _ := e.do("GET", path, nil); res.StatusCode != want {
			t.Errorf("%s = %d, want %d", path, res.StatusCode, want)
		}
	}
	res, body := e.do("GET", "/auth/nuni/login", nil)
	if res.Request.URL.Path != "/login" || !strings.Contains(string(body), "설정이 끝나지 않아") || strings.Contains(string(body), "OWNER") {
		t.Error("설정 누락 안내가 올바르지 않음")
	}
}

func TestUnauthenticatedSeesOnlyLogin(t *testing.T) {
	e := setup(t)
	for path, want := range map[string]int{
		"/icons/192.png": 200, "/icons/..%2findex.html": 404, "/icons/..%2fassets/a.js": 404, "/icons/%2e%2e%2findex.html": 404,
		"/api/v1/auth/me": 401, "/api/v1/dashboard": 401, "/api/v1/nothing": 401, "/assets/a.js": 401, "/pdfjs/x": 401, "/api/v1/admin/storage/files": 401,
		"/api/v1/documents/" + uuid.NewString() + "/content": 401, "/login": 200, "/favicon.svg": 200, "/healthz": 200,
	} {
		res, body := e.do("GET", path, nil, "Range", "bytes=0-10", "X-User-Id", nunitest.Owner)
		if res.StatusCode != want && !(want == 200 && res.StatusCode == 206) {
			t.Errorf("%s = %d, want %d", path, res.StatusCode, want)
		}
		if want == 401 && !strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") {
			t.Errorf("%s: 401 이 JSON 이 아님: %s", path, body)
		}
	}
	res, body := e.do("GET", "/learn/abc?t=1", nil)
	if res.Request.URL.RequestURI() != "/login?next=%2Flearn%2Fabc%3Ft%3D1" || strings.Contains(string(body), "APP") {
		t.Errorf("화면 요청이 %s 로 감", res.Request.URL.RequestURI())
	}
	if !strings.Contains(string(body), `href="/auth/nuni/login?next=%2Flearn%2Fabc%3Ft%3D1"`) {
		t.Error("로그인 뒤 돌아갈 주소가 이어지지 않음")
	}
}

func TestSafeNext(t *testing.T) {
	for in, want := range map[string]string{"/learn/1?t=2": "/learn/1?t=2", "//evil.example": "/", "https://evil.example": "/", `/\evil`: "/", "/auth/nuni/login": "/", "/login": "/", "": "/", "/a b": "/"} {
		if got := auth.SafeNext(in); got != want {
			t.Errorf("SafeNext(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestCSRFAndLogout(t *testing.T) {
	e := setup(t)
	e.login()
	body := map[string]any{"title": "중급"}
	for name, hdr := range map[string][]string{"other origin": {"Origin", "https://evil.example"}, "no token": {"X-CSRF-Token", ""}, "wrong token": {"X-CSRF-Token", "x"}} {
		if res, _ := e.do("POST", "/api/v1/admin/courses", body, hdr...); res.StatusCode != 403 {
			t.Errorf("%s = %d, want 403", name, res.StatusCode)
		}
	}
	e.json("POST", "/admin/courses", body, 201, nil)

	var out struct{ Redirect string }
	res, raw := e.do("POST", "/api/v1/auth/logout", map[string]any{})
	json.Unmarshal(raw, &out)
	if res.Header.Get("Clear-Site-Data") == "" || !strings.Contains(out.Redirect, "/oauth/end_session?") || !strings.Contains(out.Redirect, "id_token_hint=") {
		t.Errorf("logout: %s", raw)
	}
	if res, _ := e.do("GET", "/api/v1/courses", nil); res.StatusCode != 401 {
		t.Errorf("로그아웃 뒤 = %d", res.StatusCode)
	}
}

func TestSecureCookies(t *testing.T) {
	e := setup(t, func(c *config.Config) { c.Secure = true })
	e.client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, _ := e.do("GET", "/auth/nuni/login", nil)
	c := res.Header.Get("Set-Cookie")
	for _, want := range []string{"__Host-nuni_music_flow=", "HttpOnly", "Secure", "SameSite=Lax", "Path=/"} {
		if !strings.Contains(c, want) {
			t.Errorf("쿠키에 %s 없음: %s", want, c)
		}
	}
}

// ---- 스트리밍 ----

func TestMobileVideo(t *testing.T) {
	e := setup(t)
	e.write("중급/중급1강.mp4", []byte("원본"))
	e.login()
	e.apply(e.scan())
	id := e.lessons()[0].Video.ID
	url := "/api/v1/videos/" + id + "/hls/"
	if res, _ := e.do("HEAD", url+"master.m3u8", nil); res.StatusCode != 404 {
		t.Errorf("변환 전 = %d", res.StatusCode)
	}
	m, err := e.db.PlayableVideo(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	dir := ".mobile/v1/" + media.MobileKey(m.ID, m.Size, m.MtimeMS) + "/"
	e.write(dir+"master.m3u8", []byte("#EXTM3U\n"))
	e.write(dir+"480.mp4", []byte("0123456789"))
	e.write(dir+"secret.txt", []byte("x"))
	if res, body := e.do("GET", url+"master.m3u8", nil); res.StatusCode != 200 || string(body) != "#EXTM3U\n" || res.Header.Get("Content-Type") != "application/vnd.apple.mpegurl" {
		t.Errorf("재생 목록 = %d %q %v", res.StatusCode, body, res.Header)
	}
	if res, body := e.do("GET", url+"480.mp4", nil, "Range", "bytes=2-4"); res.StatusCode != 206 || string(body) != "234" {
		t.Errorf("조각 = %d %q", res.StatusCode, body)
	}
	for _, name := range []string{"secret.txt", "720.mp4", "..%2f..%2f..%2f중급%2f중급1강.mp4"} {
		if res, _ := e.do("GET", url+name, nil); res.StatusCode != 404 {
			t.Errorf("%s = %d", name, res.StatusCode)
		}
	}
	// 변환본은 새 영상으로 등록되지 않는다
	if run := e.scan(); run.Counts["found"] != 1 {
		t.Errorf("스캔 = %+v", run.Counts)
	}
	e.newBrowser()
	if res, _ := e.do("GET", url+"480.mp4", nil); res.StatusCode != 401 {
		t.Errorf("로그인 없이 = %d", res.StatusCode)
	}
}

func TestStreaming(t *testing.T) {
	e := setup(t)
	data := make([]byte, 3<<20+123)
	rand.Read(data)
	e.write("중급/중급1강.mp4", data)
	e.login()
	e.apply(e.scan())
	id := e.lessons()[0].Video.ID
	url := "/api/v1/videos/" + id + "/stream"
	size := int64(len(data))

	res, body := e.do("HEAD", url, nil)
	if res.StatusCode != 200 || res.ContentLength != size || len(body) != 0 || res.Header.Get("Accept-Ranges") != "bytes" || res.Header.Get("Content-Type") != "video/mp4" || res.Header.Get("Cache-Control") != "private, no-store" {
		t.Fatalf("HEAD: %d %v", res.StatusCode, res.Header)
	}
	if strings.Contains(res.Header.Get("Content-Disposition"), "mp4") {
		t.Error("응답에 원본 파일명이 있음")
	}
	if res, body = e.do("GET", url, nil); res.StatusCode != 200 || !bytes.Equal(body, data) {
		t.Fatalf("GET: %d, %d bytes", res.StatusCode, len(body))
	}
	for _, c := range []struct {
		hdr        string
		start, end int64
	}{{"bytes=0-1023", 0, 1023}, {"bytes=-65536", size - 65536, size - 1}, {"bytes=1048576-", 1 << 20, size - 1}, {"bytes=65530-65545", 65530, 65545}, {fmt.Sprintf("bytes=%d-", size-1), size - 1, size - 1}} {
		res, body := e.do("GET", url, nil, "Range", c.hdr)
		if res.StatusCode != 206 || !bytes.Equal(body, data[c.start:c.end+1]) || res.Header.Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", c.start, c.end, size) || res.ContentLength != c.end-c.start+1 {
			t.Errorf("%s: %d %s %d bytes", c.hdr, res.StatusCode, res.Header.Get("Content-Range"), len(body))
		}
	}
	res, _ = e.do("GET", url, nil, "Range", fmt.Sprintf("bytes=%d-", size))
	if res.StatusCode != 416 || res.Header.Get("Content-Range") != fmt.Sprintf("bytes */%d", size) {
		t.Errorf("416: %d %s", res.StatusCode, res.Header.Get("Content-Range"))
	}
	etag := ""
	if res, _ = e.do("HEAD", url, nil); res.Header.Get("Etag") != "" {
		etag = res.Header.Get("Etag")
	}
	if res, _ = e.do("GET", url, nil, "If-None-Match", etag); res.StatusCode != 304 {
		t.Errorf("If-None-Match = %d", res.StatusCode)
	}
	if res, _ = e.do("GET", url, nil, "If-Range", `"old"`, "Range", "bytes=0-9"); res.StatusCode != 200 {
		t.Errorf("맞지 않는 If-Range = %d", res.StatusCode)
	}

	// 권한이 없으면 크기도 알 수 없다
	owner, csrf := e.client, e.csrf
	check := func(name string, want int) {
		for _, h := range [][]string{nil, {"Range", "bytes=0-1023"}, {"If-None-Match", etag}} {
			for _, m := range []string{"GET", "HEAD"} {
				res, body := e.do(m, url, nil, h...)
				if res.StatusCode != want || res.Header.Get("Content-Range") != "" || res.Header.Get("Etag") != "" || res.ContentLength == size || bytes.Contains(body, []byte(fmt.Sprint(size))) {
					t.Errorf("%s %s %v = %d %v", name, m, h, res.StatusCode, res.Header)
				}
			}
		}
	}
	e.newBrowser()
	check("anonymous", 401)
	e.idp.Subject = nunitest.Other
	e.login()
	check("other", 403)
	e.client, e.csrf = owner, csrf

	if res, _ := e.do("GET", "/api/v1/videos/"+uuid.NewString()+"/stream", nil); res.StatusCode != 404 {
		t.Errorf("없는 영상 = %d", res.StatusCode)
	}
	if res, _ := e.do("GET", "/api/v1/documents/"+id+"/content", nil); res.StatusCode != 404 {
		t.Errorf("영상을 교재로 = %d", res.StatusCode)
	}
	// 꺼 둔 강의의 영상은 열리지 않는다
	e.json("PATCH", "/admin/lessons/"+e.lessons()[0].ID, map[string]any{"enabled": false}, 200, nil)
	if res, _ := e.do("GET", url, nil); res.StatusCode != 404 {
		t.Errorf("꺼 둔 강의 = %d", res.StatusCode)
	}
}

func TestStreamStorageFailures(t *testing.T) {
	e := setup(t)
	e.write("중급/중급1강.mp4", []byte("0123456789"))
	e.write("중급/중급2강.mp4", []byte("0123456789"))
	e.login()
	e.apply(e.scan())
	l := e.lessons()
	url := "/api/v1/videos/" + l[0].Video.ID + "/stream"

	e.write("중급/중급1강.mp4", []byte("changed content"))
	if res, body := e.do("GET", url, nil); res.StatusCode != 409 || !strings.Contains(string(body), "file_changed") {
		t.Errorf("바뀐 파일 = %d %s", res.StatusCode, body)
	}
	os.Remove(filepath.Join(e.media, "중급/중급1강.mp4"))
	if res, _ := e.do("GET", url, nil); res.StatusCode != 404 {
		t.Errorf("지워진 파일 = %d", res.StatusCode)
	}
	// 루트 밖을 가리키는 링크는 열지 않는다
	out := filepath.Join(t.TempDir(), "outside.mp4")
	os.WriteFile(out, []byte("0123456789"), 0o644)
	os.Symlink(out, filepath.Join(e.media, "중급/중급1강.mp4"))
	if res, body := e.do("GET", url, nil); res.StatusCode != 404 {
		t.Errorf("링크 = %d %s", res.StatusCode, body)
	}
	os.Rename(e.media, e.media+"-gone")
	defer os.Rename(e.media+"-gone", e.media)
	res, _ := e.do("GET", "/api/v1/videos/"+l[1].Video.ID+"/stream", nil)
	if res.StatusCode != 503 || res.Header.Get("Retry-After") == "" {
		t.Errorf("NAS 없음 = %d", res.StatusCode)
	}
	if res, _ := e.do("GET", "/healthz", nil); res.StatusCode != 200 {
		t.Error("NAS 장애가 생존 확인에 영향을 줌")
	}
	if res, _ := e.do("GET", "/api/v1/progress", nil); res.StatusCode != 200 {
		t.Error("NAS 장애가 목록에 영향을 줌")
	}
}

// ---- 스캔 ----

func TestScanLifecycle(t *testing.T) {
	e := setup(t)
	e.login()
	if s := e.scan(); s.State != "failed" || s.Error == "" {
		t.Fatalf("빈 폴더 스캔 = %+v", s)
	}
	for _, n := range []int{1, 2, 10} {
		e.write(fmt.Sprintf("중급/중급%d강.mp4", n), []byte(fmt.Sprint("video", n)))
	}
	e.write("중급/연주영상/반달 연주.mp4", []byte("perf"))
	e.write("중급/중급교재.pdf", []byte("%PDF"))
	e.write("기타자료/인사말.mp4", []byte("unclear"))
	e.write("제외/비공개.mp4", []byte("private"))
	e.write("중급/메모.txt", []byte("no"))
	s := e.scan()
	if s.State != "ready" || s.Counts["found"] != 6 || s.Counts["new"] != 6 || s.Counts["review"] != 1 {
		t.Fatalf("scan = %+v", s)
	}
	_, raw := e.do("GET", "/api/v1/admin/scans/"+s.ID, nil)
	if strings.Contains(string(raw), ".mp4") || strings.Contains(string(raw), e.media) || strings.Contains(string(raw), `"path"`) {
		t.Errorf("미리보기에 원본 경로가 있음: %s", raw)
	}
	if got := len(e.lessons()); got != 0 {
		t.Fatalf("확인 전에 %d개가 등록됨", got)
	}
	r := e.apply(s)
	if r["added"] != 5 || r["skipped"] != 1 {
		t.Fatalf("apply = %v", r)
	}
	if res, _ := e.do("POST", "/api/v1/admin/scans/"+s.ID+"/apply", map[string]any{"decisions": []any{}}); res.StatusCode != 409 {
		t.Errorf("같은 스캔을 두 번 반영 = %d", res.StatusCode)
	}
	titles := []string{}
	for _, l := range e.lessons() {
		titles = append(titles, l.Title)
	}
	if got := strings.Join(titles, ","); got != "중급1강,중급2강,중급10강,반달 연주" {
		t.Errorf("순서 = %s", got)
	}

	// 다시 스캔해도 ID 와 기록이 그대로이고, 검토 항목만 남는다
	before := e.lessons()
	e.setDuration(100_000)
	e.json("PUT", "/lessons/"+before[0].ID+"/progress", map[string]any{"request_id": uuid.NewString(), "base_version": 0, "position_ms": 5000, "watched": [][2]int{{0, 5000}}}, 200, nil)
	s = e.scan()
	if s.Counts["unchanged"] != 5 || s.Counts["new"] != 1 {
		t.Fatalf("rescan = %+v", s.Counts)
	}
	e.apply(s)
	after := e.lessons()
	for i := range before {
		if before[i].ID != after[i].ID {
			t.Fatal("다시 스캔했더니 ID 가 바뀜")
		}
	}

	// 이름이 바뀐 파일: 기존 기록은 남고, 고른 경우에만 다시 연결한다
	os.Rename(filepath.Join(e.media, "중급/중급1강.mp4"), filepath.Join(e.media, "중급/중급 01강 문리버.mp4"))
	s = e.scan()
	var newItem string
	for _, it := range s.Items {
		if it.Change == "new" && it.Name == "중급 01강 문리버" {
			newItem = it.ID
			if it.Default != "skip" || len(it.Relink) != 1 || it.Relink[0].MediaID != before[0].Video.ID {
				t.Fatalf("이동 후보 = %+v", it)
			}
		}
	}
	r = e.apply(s, map[string]any{"item_id": newItem, "action": "relink", "media_id": before[0].Video.ID})
	if r["relinked"] != 1 || r["missing"] != 0 {
		t.Fatalf("relink = %v", r)
	}
	got := e.lessons()[0]
	if got.ID != before[0].ID || got.Progress.PositionMS != 5000 {
		t.Errorf("다시 연결한 뒤 기록이 사라짐: %+v", got)
	}
	if res, _ := e.do("GET", "/api/v1/videos/"+got.Video.ID+"/stream", nil); res.StatusCode != 200 {
		t.Errorf("다시 연결한 영상 = %d", res.StatusCode)
	}

	// 파일이 사라져도 강의와 기록은 남는다
	os.Remove(filepath.Join(e.media, "중급/중급 01강 문리버.mp4"))
	if r = e.apply(e.scan()); r["missing"] != 1 {
		t.Fatalf("missing = %v", r)
	}
	if got = e.lessons()[0]; got.Video.Status != "missing" || got.Progress.WatchedMS != 5000 {
		t.Errorf("누락 뒤 = %+v", got)
	}
	// NAS 가 통째로 비면 실패로 끝나고 아무것도 바뀌지 않는다
	os.RemoveAll(e.media)
	os.MkdirAll(e.media, 0o755)
	if s = e.scan(); s.State != "failed" {
		t.Fatalf("빈 NAS = %+v", s)
	}
	if e.lessons()[1].Video.Status == "missing" {
		t.Error("빈 NAS 를 삭제로 처리함")
	}
}

func TestScanUnreadableFolderFails(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root 는 권한 오류를 만들 수 없음")
	}
	e := setup(t)
	e.write("a/1강.mp4", []byte("x"))
	e.write("b/2강.mp4", []byte("x"))
	os.Chmod(filepath.Join(e.media, "b"), 0)
	defer os.Chmod(filepath.Join(e.media, "b"), 0o755)
	e.login()
	if s := e.scan(); s.State != "failed" {
		t.Errorf("scan = %+v", s)
	}
}

func TestScanCannotRunTwice(t *testing.T) {
	e := setup(t)
	e.login()
	if _, err := e.db.StartScan(context.Background()); err != nil {
		t.Fatal(err)
	}
	e.json("POST", "/admin/scans", map[string]any{}, 409, nil)
}

// ---- 진도 ----

func (e *env) save(id string, version int64, extra map[string]any) progress {
	e.t.Helper()
	body := map[string]any{"request_id": uuid.NewString(), "base_version": version}
	for k, v := range extra {
		body[k] = v
	}
	var p progress
	e.json("PUT", "/lessons/"+id+"/progress", body, 200, &p)
	return p
}

func (e *env) oneLesson(duration int64) lesson {
	e.write("중급/중급1강.mp4", []byte("x"))
	e.login()
	e.apply(e.scan())
	e.setDuration(duration)
	return e.lessons()[0]
}

func TestProgressRules(t *testing.T) {
	const minute = int64(60_000)
	e := setup(t)
	id := e.oneLesson(46 * minute).ID

	// 45분으로 건너뛰면 위치만 바뀌고 시청률은 그대로다
	p := e.save(id, 0, map[string]any{"position_ms": 45 * minute})
	if p.WatchedMS != 0 || p.Percent != 0 || p.Completion != "none" {
		t.Fatalf("탐색만 했는데 %+v", p)
	}
	// 같은 20초를 다섯 번: 진도 20초, 실제 재생 100초
	for range 5 {
		p = e.save(id, p.Version, map[string]any{"position_ms": 20_000, "watched": [][2]int64{{0, 5000}, {5000, 20_000}}, "practice_ms": 20_000})
	}
	if p.WatchedMS != 20_000 || p.PracticeMS != 100_000 {
		t.Fatalf("반복 뒤 %+v", p)
	}
	// 영상 길이를 넘는 구간과 위치는 잘린다
	p = e.save(id, p.Version, map[string]any{"position_ms": 50 * minute, "watched": [][2]int64{{45 * minute, 60 * minute}}})
	if p.WatchedMS != 20_000+minute || p.PositionMS != 46*minute {
		t.Fatalf("길이 제한 뒤 %+v", p)
	}
	// 같은 요청이 다시 와도 한 번만 더한다
	req := map[string]any{"request_id": uuid.NewString(), "base_version": p.Version, "practice_ms": 1000}
	var a, b progress
	e.json("PUT", "/lessons/"+id+"/progress", req, 200, &a)
	e.json("PUT", "/lessons/"+id+"/progress", req, 200, &b)
	if a != b || a.PracticeMS != 101_000 {
		t.Fatalf("중복 저장: %+v %+v", a, b)
	}
	// 오래된 탭은 최신 위치를 덮어쓰지 못하고 최신 상태를 받는다
	var conflict struct{ Current progress }
	e.json("PUT", "/lessons/"+id+"/progress", map[string]any{"request_id": uuid.NewString(), "base_version": 0, "position_ms": 1}, 409, &conflict)
	if conflict.Current != b {
		t.Fatalf("충돌 응답 %+v", conflict)
	}
	for name, bad := range map[string]map[string]any{
		"range": {"watched": [][2]int64{{5, 5}}}, "negative": {"position_ms": -1}, "rate": {"playback_rate": 3}, "unknown": {"user_id": "x"}, "request": {"request_id": "x"},
	} {
		body := map[string]any{"request_id": uuid.NewString(), "base_version": b.Version}
		for k, v := range bad {
			body[k] = v
		}
		if res, _ := e.do("PUT", "/api/v1/lessons/"+id+"/progress", body); res.StatusCode != 400 {
			t.Errorf("%s = %d, want 400", name, res.StatusCode)
		}
	}
}

func TestCompletionRules(t *testing.T) {
	e := setup(t)
	id := e.oneLesson(100_000).ID
	p := e.save(id, 0, map[string]any{"watched": [][2]int64{{0, 94_900}}})
	if p.Completion != "none" {
		t.Fatalf("94.9%% = %s", p.Completion)
	}
	if p = e.save(id, p.Version, map[string]any{"watched": [][2]int64{{94_900, 95_000}}}); p.Completion != "auto" {
		t.Fatalf("95%% = %s", p.Completion)
	}
	p = e.save(id, p.Version, map[string]any{"complete": false})
	if p = e.save(id, p.Version, map[string]any{"watched": [][2]int64{{0, 100_000}}}); p.Completion != "dismissed" {
		t.Fatalf("취소한 뒤 다시 자동 완료됨: %s", p.Completion)
	}
	p = e.save(id, p.Version, map[string]any{"complete": true})
	// 처음부터 다시 봐도 완료와 시청 기록이 남는다
	if p = e.save(id, p.Version, map[string]any{"position_ms": 0}); p.Completion != "manual" || p.WatchedMS != 100_000 || p.PositionMS != 0 {
		t.Fatalf("처음부터 = %+v", p)
	}
}

func TestDashboardResumesOnAnotherDevice(t *testing.T) {
	e := setup(t)
	l := e.oneLesson(100_000)
	var d struct {
		Last *lesson `json:"last_lesson"`
	}
	e.save(l.ID, 0, map[string]any{"favorite": true})
	e.json("GET", "/dashboard", nil, 200, &d)
	if d.Last != nil {
		t.Error("즐겨찾기만으로 최근 학습이 됨")
	}
	e.save(l.ID, 1, map[string]any{"position_ms": 42_000})
	e.newBrowser() // 다른 기기
	e.login()
	e.json("GET", "/dashboard", nil, 200, &d)
	if d.Last == nil || d.Last.ID != l.ID || d.Last.Progress.PositionMS != 42_000 || !d.Last.Progress.Favorite {
		t.Errorf("이어보기 = %+v", d.Last)
	}
}

// ---- 메모, 교재 ----

func TestNotes(t *testing.T) {
	e := setup(t)
	l := e.oneLesson(100_000)
	var n struct {
		ID, Content string
		Pinned      bool
	}
	e.json("POST", "/lessons/"+l.ID+"/notes", map[string]any{"position_ms": 1000, "content": " 활 각도 <b> "}, 201, &n)
	if n.Content != "활 각도 <b>" {
		t.Errorf("content = %q", n.Content)
	}
	e.json("PATCH", "/notes/"+n.ID, map[string]any{"pinned": true}, 200, &n)
	if !n.Pinned || n.Content == "" {
		t.Errorf("patch = %+v", n)
	}
	e.json("POST", "/lessons/"+l.ID+"/notes", map[string]any{"position_ms": 1000, "content": "  "}, 400, nil)
	e.json("POST", "/lessons/"+uuid.NewString()+"/notes", map[string]any{"position_ms": 1, "content": "x"}, 404, nil)
	e.json("DELETE", "/notes/"+n.ID, nil, 204, nil)
	e.json("DELETE", "/notes/"+n.ID, nil, 404, nil)
}

func TestDocumentMappings(t *testing.T) {
	e := setup(t)
	for n := 1; n <= 31; n++ {
		e.write(fmt.Sprintf("중급/중급%d강.mp4", n), []byte(fmt.Sprint(n)))
	}
	e.write("중급/중급교재.pdf", []byte("%PDF-1.4 fake"))
	e.login()
	e.apply(e.scan())
	var docs []struct{ ID string }
	e.json("GET", "/admin/storage/files?kind=document", nil, 200, &docs)
	doc := docs[0].ID
	e.json("PUT", "/documents/"+doc+"/page-count", map[string]any{"page_count": 62}, 204, nil)
	lessons := e.lessons()
	raw, err := os.ReadFile("../../data/intermediate-textbook-mapping.json")
	if err != nil {
		t.Fatal(err)
	}
	var res struct {
		Applied bool
		Rows    []struct {
			State, Error string
			LessonNo     int `json:"lesson_no"`
		}
	}
	in := map[string]any{"course_id": lessons[0].CourseID, "document_id": doc, "format": "json", "content": string(raw)}
	e.json("POST", "/admin/document-mappings/import", in, 200, &res)
	if res.Applied || len(res.Rows) != 30 || res.Rows[0].State != "new" {
		t.Fatalf("미리보기 = %+v", res)
	}
	in["apply"] = true
	e.json("POST", "/admin/document-mappings/import", in, 200, &res)
	if !res.Applied {
		t.Fatalf("적용 = %+v", res)
	}
	e.json("POST", "/admin/document-mappings/import", in, 200, &res)
	if res.Rows[9].State != "unchanged" {
		t.Errorf("다시 적용 = %+v", res.Rows[9])
	}
	type ld struct {
		ID    string `json:"id"`
		Start int    `json:"start_page"`
		End   int    `json:"end_page"`
		Score *int   `json:"score_page"`
		Last  *int   `json:"last_page"`
		Song  string `json:"song_title"`
	}
	get := func(i int) []ld {
		var v []ld
		e.json("GET", "/lessons/"+lessons[i].ID+"/documents", nil, 200, &v)
		return v
	}
	if d := get(0); len(d) != 1 || d[0].Start != 3 || d[0].End != 4 || *d[0].Score != 4 || d[0].Song != "Moon River" {
		t.Errorf("1강 = %+v", d)
	}
	if d := get(9); len(d) != 1 || d[0].Start != 22 || d[0].End != 24 || *d[0].Score != 24 {
		t.Errorf("10강 = %+v", d)
	}
	if d := get(19); len(d) != 1 || d[0].Start != 46 || d[0].End != 47 || *d[0].Score != 46 {
		t.Errorf("20강 = %+v", d)
	}
	// 21~23강은 한 곡의 악보를 함께 쓴다
	for i := 20; i < 23; i++ {
		if d := get(i); len(d) != 1 || d[0].Start != 48 || d[0].End != 49 {
			t.Errorf("%d강 = %+v", i+1, d)
		}
	}
	if d := get(29); len(d) != 1 || d[0].Start != 56 || d[0].End != 59 {
		t.Errorf("30강 = %+v", d)
	}
	if d := get(30); len(d) != 0 {
		t.Errorf("31강은 미연결이어야 함: %+v", d)
	}
	for _, i := range []int{29, 30} {
		e.json("PUT", "/admin/lessons/"+lessons[i].ID+"/documents", map[string]any{"documents": []any{map[string]any{"document_id": doc, "start_page": 40, "end_page": 41}}}, 200, nil)
	}
	// 마지막 쪽은 강의마다 따로 기억하고, 편집해도 유지된다
	d := get(0)[0]
	e.json("PUT", "/lesson-documents/"+d.ID+"/position", map[string]any{"page": 4}, 204, nil)
	e.json("PUT", "/lesson-documents/"+d.ID+"/position", map[string]any{"page": 63}, 400, nil)
	e.json("PUT", "/admin/lessons/"+lessons[0].ID+"/documents", map[string]any{"documents": []any{
		map[string]any{"id": d.ID, "document_id": doc, "start_page": 3, "end_page": 5, "score_page": 4}, map[string]any{"document_id": doc, "start_page": 60, "end_page": 62}}}, 200, nil)
	if got := get(0); len(got) != 2 || got[0].ID != d.ID || got[0].Last == nil || *got[0].Last != 4 {
		t.Errorf("편집 뒤 = %+v", got)
	}
	e.json("PUT", "/admin/lessons/"+lessons[0].ID+"/documents", map[string]any{"documents": []any{map[string]any{"document_id": doc, "start_page": 60, "end_page": 63}}}, 400, nil)

	// 한 줄이라도 틀리면 아무것도 반영하지 않는다
	in["format"], in["content"] = "csv", "lesson_no,start_page,end_page,score_page,song_title\n31,50,51,51,아리랑\n99,1,2,,없는 강의\n"
	e.json("POST", "/admin/document-mappings/import", in, 200, &res)
	if res.Applied || res.Rows[1].State != "error" || len(get(30)) != 1 {
		t.Errorf("오류 있는 CSV = %+v", res)
	}
}

func TestAdvancedMapping(t *testing.T) {
	e := setup(t)
	for n := 1; n <= 32; n++ {
		e.write(fmt.Sprintf("고급/고급%d강_제목 1~3장단().mp4", n), []byte(fmt.Sprint(n)))
	}
	e.write("고급/고급악보.pdf", []byte("%PDF-1.4 fake"))
	e.login()
	e.apply(e.scan())
	var docs []struct{ ID string }
	e.json("GET", "/admin/storage/files?kind=document", nil, 200, &docs)
	e.json("PUT", "/documents/"+docs[0].ID+"/page-count", map[string]any{"page_count": 76}, 204, nil)
	raw, err := os.ReadFile("../../data/advanced-textbook-mapping.json")
	if err != nil {
		t.Fatal(err)
	}
	var res struct {
		Applied bool
		Rows    []struct{ State, Error string }
	}
	e.json("POST", "/admin/document-mappings/import", map[string]any{"course_id": e.lessons()[0].CourseID, "document_id": docs[0].ID, "format": "json", "content": string(raw), "apply": true}, 200, &res)
	if !res.Applied || len(res.Rows) != 32 {
		t.Fatalf("고급 적용 = %+v", res)
	}
}

func TestSettings(t *testing.T) {
	e := setup(t)
	e.login()
	var s map[string]any
	e.json("PUT", "/settings", map[string]any{"split_percent": 60}, 200, &s)
	if s["split_percent"] != 60.0 || s["default_rate"] != 1.0 {
		t.Errorf("settings = %v", s)
	}
	e.json("PUT", "/settings", map[string]any{"split_percent": 99}, 400, nil)
	e.json("PUT", "/settings", map[string]any{"theme": "dark"}, 400, nil)
}

func TestProductionBinaryHasNoTestLogin(t *testing.T) {
	out, err := exec.Command("go", "list", "-deps", "../../cmd/nuni-music").CombinedOutput()
	if err != nil {
		t.Fatal(string(out))
	}
	if strings.Contains(string(out), "nunitest") {
		t.Error("운영 실행 파일에 가짜 누니 ID 가 들어 있음")
	}
}
