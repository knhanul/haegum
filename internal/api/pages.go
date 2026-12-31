package api

import (
	"bytes"
	"crypto/rand"
	"html/template"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/knhanul/haegum/internal/auth"
)

// 로그인 화면은 앱 번들과 따로 만든다. 로그인 전에는 앱 코드도 내려주지 않는다.
var loginTmpl = template.Must(template.New("login").Parse(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>로그인 · 누니 뮤직</title><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style nonce="{{.Nonce}}">
:root{color-scheme:light dark;--d:#d9dfde;--p:#fbfcfc;--i:#18211f;--m:#56625f;--b:#2350a8;--h:#1b3f87;--w:#f9ebc6;--t:#7a5200}
@media(prefers-color-scheme:dark){:root{--d:#121817;--p:#1d2524;--i:#e3eae8;--m:#9aa8a5;--b:#4470cf;--h:#3a62ba;--w:#41351a;--t:#edc56b}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;align-content:center;justify-items:center;padding:24px;background:var(--d);color:var(--i);font:16px/1.65 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;word-break:keep-all}
main{width:100%;max-width:380px;padding:32px 28px;border-radius:8px;background:var(--p)}
img{display:block;width:40px;height:40px}h1{margin:16px 0 4px;font-size:24px;line-height:1.35}p{margin:0;color:var(--m)}
.msg{margin-top:20px;padding:12px 14px;border-radius:6px;background:var(--w);color:var(--t)}
a{display:flex;align-items:center;justify-content:center;min-height:52px;margin-top:24px;border-radius:6px;background:var(--b);color:#fff;font-weight:700;text-decoration:none}
a:hover{background:var(--h)}a:focus-visible{outline:3px solid var(--b);outline-offset:3px}
</style></head><body><main><img src="/favicon.svg" alt=""><h1>누니 뮤직</h1><p>내 악보로 해금을 연습합니다.</p>
{{with .Message}}<p class="msg" role="alert">{{.}}</p>{{end}}
{{if .Href}}<a href="{{.Href}}">{{.Label}}</a>{{end}}</main></body></html>`))

var loginMessages = map[string]string{
	"setup":       "서버 설정이 끝나지 않아 아직 로그인할 수 없습니다.",
	"expired":     "로그인 시간이 지났거나 요청이 올바르지 않습니다. 다시 로그인해 주세요.",
	"cancelled":   "로그인이 취소되었거나 사용할 수 없는 누니 계정입니다.",
	"failed":      "누니 ID 로그인 결과를 확인하지 못했습니다. 다시 시도해 주세요.",
	"unavailable": "누니 ID 가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.",
	"not_owner":   "이 계정으로는 사용할 수 없습니다. 소유자와 누니 ID 관리자만 쓸 수 있습니다.",
	"server":      "로그인 정보를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
}

func (s *Server) loginPage(w http.ResponseWriter, r *http.Request) {
	next := auth.SafeNext(r.URL.Query().Get("next"))
	_, err := s.auth.Check(r)
	if err == nil {
		http.Redirect(w, r, next, http.StatusSeeOther)
		return
	}
	reason := r.URL.Query().Get("error")
	if err == auth.ErrSetup {
		reason = "setup"
	}
	v := struct{ Nonce, Message, Href, Label string }{Nonce: rand.Text(), Message: loginMessages[reason], Href: "/auth/nuni/login", Label: "누니 ID로 로그인"}
	switch {
	case reason == "setup":
		v.Href = ""
	case reason == "not_owner":
		v.Href, v.Label = "/auth/nuni/login?switch=1", "다른 누니 계정으로 로그인"
	case next != "/":
		v.Href += "?next=" + template.URLQueryEscaper(next)
	}
	var b bytes.Buffer
	if err := loginTmpl.Execute(&b, v); err != nil {
		writeError(w, r, err)
		return
	}
	h := w.Header()
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'nonce-"+v.Nonce+"'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	w.Write(b.Bytes())
}

var contentTypes = map[string]string{
	".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
	".wasm": "application/wasm", ".woff2": "font/woff2", ".html": "text/html; charset=utf-8", ".json": "application/json",
	".mp3": "audio/mpeg", ".png": "image/png", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8",
}

// icon 은 로그인 없이 부르므로 icons 폴더 안의 파일만 준다. %2f 로 적은 상위 경로는 라우터가 걸러 주지 않는다.
func (s *Server) icon(w http.ResponseWriter, r *http.Request) {
	if !strings.HasPrefix(path.Clean(r.URL.Path), "/icons/") {
		http.NotFound(w, r)
		return
	}
	s.static(w, r)
}

func (s *Server) static(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	body, err := fs.ReadFile(s.web, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ct := contentTypes[path.Ext(name)]
	if ct == "" {
		ct = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ct)
	cache := "private, max-age=86400"
	if strings.HasPrefix(name, "assets/") { // 파일 이름에 내용 해시가 들어 있다
		cache = "private, max-age=31536000, immutable"
	}
	if name == "offline.json" || name == "sw.js" { // 새로 배포한 화면의 목록을 바로 받아야 한다
		cache = "no-cache"
	}
	w.Header().Set("Cache-Control", cache)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(body))
}

// app 은 로그인한 소유자와 관리자에게만 앱 화면을 준다. 화면 주소는 모두 같은 HTML 이다.
func (s *Server) app(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	body, err := fs.ReadFile(s.web, "index.html")
	if err != nil {
		http.Error(w, "화면 파일이 없습니다. web 을 먼저 빌드해 주세요.", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", contentTypes[".html"])
	w.Header().Set("Cache-Control", "no-store")
	w.Write(body)
}
