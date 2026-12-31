package auth

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"golang.org/x/oauth2"

	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/store"
)

const (
	sessionTTL = 14 * 24 * time.Hour // 누니 ID 와 누니 포탈의 회원 세션과 같은 길이
	flowTTL    = 10 * time.Minute
	deniedTTL  = 15 * time.Minute
)

type Auth struct {
	cfg     *config.Config
	db      *store.DB
	client  *client
	macKey  []byte
	aead    cipher.AEAD
	missing []string
	inFly   chan struct{}
}

func New(cfg *config.Config, db *store.DB) (*Auth, error) {
	a := &Auth{cfg: cfg, db: db, missing: cfg.Missing(), inFly: make(chan struct{}, 4)}
	if len(a.missing) > 0 {
		slog.Error("login is locked: required settings are empty", "settings", strings.Join(a.missing, ","))
		return a, nil
	}
	a.client = newClient(cfg)
	var err error
	if a.macKey, err = hkdf.Key(sha256.New, []byte(cfg.SessionSecret), nil, "nuni-music cookie", 32); err != nil {
		return nil, err
	}
	encKey, err := hkdf.Key(sha256.New, []byte(cfg.SessionSecret), nil, "nuni-music id token", 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(encKey)
	if err != nil {
		return nil, err
	}
	a.aead, err = cipher.NewGCMWithRandomNonce(block)
	return a, err
}

func random() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func hash(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

// ---- 쿠키 ----

func (a *Auth) cookieName(kind string) string {
	if a.cfg.Secure {
		return "__Host-nuni_music" + kind
	}
	return "nuni_music_dev" + kind
}

func (a *Auth) setCookie(w http.ResponseWriter, kind, value string, ttl time.Duration) {
	c := &http.Cookie{Name: a.cookieName(kind), Value: value, Path: "/", HttpOnly: true, Secure: a.cfg.Secure, SameSite: http.SameSiteLaxMode, MaxAge: int(ttl.Seconds())}
	if value == "" {
		c.MaxAge = -1
	}
	http.SetCookie(w, c)
}

func (a *Auth) cookie(r *http.Request, kind string) string {
	if c, err := r.Cookie(a.cookieName(kind)); err == nil {
		return c.Value
	}
	return ""
}

func (a *Auth) seal(purpose string, v any) string {
	raw, _ := json.Marshal(v)
	body := base64.RawURLEncoding.EncodeToString(raw)
	return body + "." + a.mac(purpose, body)
}

func (a *Auth) mac(purpose, body string) string {
	m := hmac.New(sha256.New, a.macKey)
	m.Write([]byte(purpose + "." + body))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (a *Auth) unseal(purpose, s string, v any) bool {
	body, sig, ok := strings.Cut(s, ".")
	if !ok || !hmac.Equal([]byte(sig), []byte(a.mac(purpose, body))) {
		return false
	}
	raw, err := base64.RawURLEncoding.DecodeString(body)
	return err == nil && json.Unmarshal(raw, v) == nil
}

type flow struct {
	State, Nonce, Verifier, Next string
	Exp                          int64
}

// denied 는 "소유자도 관리자도 아닌 누니 계정으로 확인됨" 표시다. 권한을 줄이는 데만 쓰인다.
type denied struct{ Exp int64 }

// SafeNext 는 로그인 뒤 돌아갈 곳으로 같은 사이트의 경로만 허용한다.
func SafeNext(v string) string {
	if !strings.HasPrefix(v, "/") || strings.HasPrefix(v, "//") || strings.ContainsAny(v, "\\\r\n\t ") {
		return "/"
	}
	u, err := url.Parse(v)
	if err != nil || u.Host != "" || u.Scheme != "" || strings.HasPrefix(u.Path, "//") || strings.HasPrefix(u.Path, "/auth/") || u.Path == "/login" {
		return "/"
	}
	return v
}

// ---- 요청 검사 ----

type Session struct {
	*store.Session
	tokenHash string
}

type ctxKey struct{}

func From(ctx context.Context) *Session {
	s, _ := ctx.Value(ctxKey{}).(*Session)
	return s
}

// 접근 거부 사유
var (
	ErrSetup = errors.New("setup required")
	ErrLogin = errors.New("login required")
	ErrOwner = errors.New("not the owner or an admin")
	ErrCSRF  = errors.New("csrf check failed")
)

// allowed 는 설정한 소유자이거나 누니 ID 가 서명한 토큰에서 관리자로 확인된 사람만 들인다.
func (a *Auth) allowed(subject string, admin bool) bool {
	return admin || subtle.ConstantTimeCompare([]byte(subject), []byte(a.cfg.OwnerID)) == 1
}

// Check 는 세션을 찾고 들어올 수 있는 사람인지 확인한다. 소유자 설정이 바뀌면 이전 소유자의 세션도 바로 막힌다.
// 관리자 여부는 로그인할 때의 값이라, 누니 ID 에서 권한을 거두면 다음 로그인(최대 sessionTTL)부터 막힌다.
func (a *Auth) Check(r *http.Request) (*Session, error) {
	if len(a.missing) > 0 {
		return nil, ErrSetup
	}
	token := a.cookie(r, "")
	if token != "" {
		th := hash(token)
		s, err := a.db.Session(r.Context(), th)
		if err == nil {
			if s.Issuer != a.cfg.Issuer || !a.allowed(s.Subject, s.Admin) {
				return nil, ErrOwner
			}
			return &Session{s, th}, nil
		}
		if !errors.Is(err, store.ErrNotFound) {
			return nil, err
		}
	}
	if a.isDenied(r) {
		return nil, ErrOwner
	}
	return nil, ErrLogin
}

func (a *Auth) isDenied(r *http.Request) bool {
	var d denied
	return a.unseal("denied", a.cookie(r, "_denied"), &d) && time.Now().Unix() < d.Exp
}

// CheckWrite 는 상태를 바꾸는 요청의 출처와 CSRF 토큰을 확인한다.
func (a *Auth) CheckWrite(r *http.Request, s *Session) error {
	switch r.Method {
	case http.MethodGet, http.MethodHead:
		return nil
	}
	if r.Header.Get("Origin") != a.cfg.PublicOrigin || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-CSRF-Token")), []byte(s.CSRF)) != 1 {
		return ErrCSRF
	}
	return nil
}

func With(r *http.Request, s *Session) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), ctxKey{}, s))
}

// ---- 로그인 흐름 ----

func (a *Auth) Login(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if len(a.missing) > 0 {
		a.toLogin(w, r, "setup")
		return
	}
	next := SafeNext(r.URL.Query().Get("next"))
	if _, err := a.Check(r); err == nil {
		http.Redirect(w, r, next, http.StatusSeeOther)
		return
	}
	f := flow{State: random(), Nonce: random(), Verifier: oauth2.GenerateVerifier(), Next: next, Exp: time.Now().Add(flowTTL).Unix()}
	a.setCookie(w, "_flow", a.seal("flow", f), flowTTL)
	// 다른 계정으로 거부된 뒤에는 누니 ID 가 계정을 다시 묻게 해 같은 거부가 반복되지 않게 한다
	http.Redirect(w, r, a.client.authorizeURL(f, a.isDenied(r) || r.URL.Query().Has("switch")), http.StatusSeeOther)
}

func (a *Auth) toLogin(w http.ResponseWriter, r *http.Request, reason string) {
	http.Redirect(w, r, "/login?error="+reason, http.StatusSeeOther)
}

func (a *Auth) Callback(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if len(a.missing) > 0 {
		a.toLogin(w, r, "setup")
		return
	}
	q := r.URL.Query()
	var f flow
	ok := a.unseal("flow", a.cookie(r, "_flow"), &f) && time.Now().Unix() < f.Exp
	a.setCookie(w, "_flow", "", 0)
	if !ok || subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(f.State)) != 1 || (q.Has("iss") && q.Get("iss") != a.cfg.Issuer) {
		a.toLogin(w, r, "expired")
		return
	}
	if e := q.Get("error"); e != "" {
		reason := "failed"
		switch e {
		case "access_denied":
			reason = "cancelled"
		case "temporarily_unavailable", "server_error":
			reason = "unavailable"
		}
		a.toLogin(w, r, reason)
		return
	}
	select {
	case a.inFly <- struct{}{}:
		defer func() { <-a.inFly }()
	default:
		a.toLogin(w, r, "unavailable")
		return
	}
	id, err := a.client.exchange(r.Context(), q.Get("code"), f)
	if err != nil {
		slog.Warn("login failed", "reason", err)
		if errors.Is(err, errUnavailable) {
			a.toLogin(w, r, "unavailable")
		} else {
			a.toLogin(w, r, "failed")
		}
		return
	}
	if !a.allowed(id.Subject, id.Admin) {
		// 회원 ID 는 로그에 남기지 않는다. DB 에도 기록하지 않는다
		slog.Warn("login denied: not the owner or an admin")
		if old := a.cookie(r, ""); old != "" {
			a.db.RevokeSession(r.Context(), hash(old))
			a.setCookie(w, "", "", 0)
		}
		a.setCookie(w, "_denied", a.seal("denied", denied{time.Now().Add(deniedTTL).Unix()}), deniedTTL)
		a.toLogin(w, r, "not_owner")
		return
	}
	token, enc := random(), a.aead.Seal(nil, nil, []byte(id.IDToken), nil)
	if err := a.db.Login(r.Context(), a.cfg.Issuer, id.Subject, id.Nickname, id.Admin, hash(token), hash(a.cookie(r, "")), random(), enc, sessionTTL.Milliseconds()); err != nil {
		slog.Error("session create failed", "error", err)
		a.toLogin(w, r, "server")
		return
	}
	a.setCookie(w, "_denied", "", 0)
	a.setCookie(w, "", token, sessionTTL)
	http.Redirect(w, r, f.Next, http.StatusSeeOther)
}

// Logout 은 앱 세션을 끝내고, 누니 ID 세션까지 끝내는 주소를 돌려준다.
func (a *Auth) Logout(w http.ResponseWriter, r *http.Request, s *Session) (string, error) {
	var idToken string
	if raw, err := a.aead.Open(nil, nil, s.IDTokenEnc, nil); err == nil {
		idToken = string(raw)
	}
	if err := a.db.RevokeSession(r.Context(), s.tokenHash); err != nil {
		return "", err
	}
	a.setCookie(w, "", "", 0)
	w.Header().Set("Clear-Site-Data", `"cache", "storage"`)
	return a.client.endSessionURL(idToken), nil
}

// Key 는 로그인 하나를 가리키는 이름표다. 쿠키 값은 알 수 없다.
func (s *Session) Key() string { return s.tokenHash }
