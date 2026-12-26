// Package nunitest 는 테스트용 가짜 누니 ID 다. 진짜와 같은 OIDC 약속(PKCE S256, state, nonce, Basic 인증,
// X-Forwarded-Proto)을 검사한다. 운영 실행 파일은 이 패키지를 가져오지 않는다(TestProductionBinaryHasNoTestLogin 이 확인).
package nunitest

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"maps"
	"math/big"
	"net/http"
	"net/url"
	"sync"
	"time"
)

const (
	Owner = "00000000-0000-7000-8000-000000000001"
	Other = "00000000-0000-7000-8000-000000000002"
	Admin = "00000000-0000-7000-8000-000000000003" // platform_admin
)

type grant struct{ sub, nonce, challenge, redirect string }

type Fake struct {
	Issuer, ClientID, Secret, Redirect, PostLogout string

	mu        sync.Mutex
	key, evil *rsa.PrivateKey
	codes     map[string]grant

	Subject  string         // 비우면 고르는 화면을 보여 준다
	Tamper   map[string]any // ID 토큰 내용을 바꾼다
	BadSig   bool
	Alg      string
	Down     bool
	Authz    url.Values // 마지막 authorize 요청
	Revoked  int
	LoggedIn bool // 누니 ID 쪽 세션
}

func New(issuer, clientID, secret, origin string) *Fake {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	evil, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	return &Fake{Issuer: issuer, ClientID: clientID, Secret: secret, Redirect: origin + "/auth/nuni/callback", PostLogout: origin + "/", key: key, evil: evil, codes: map[string]grant{}, Subject: Owner, Alg: "RS256"}
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func (f *Fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	reply := func(status int, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(v)
	}
	if f.Down {
		reply(503, map[string]string{"error": "temporarily_unavailable"})
		return
	}
	switch r.URL.Path {
	case "/.well-known/jwks.json":
		reply(200, map[string]any{"keys": []any{map[string]string{"kty": "RSA", "use": "sig", "alg": "RS256", "kid": "test", "n": b64(f.key.N.Bytes()), "e": b64(big.NewInt(int64(f.key.E)).Bytes())}}})
	case "/oauth/authorize":
		q := r.URL.Query()
		f.Authz = q
		if q.Get("client_id") != f.ClientID || q.Get("redirect_uri") != f.Redirect {
			reply(400, map[string]string{"error": "bad client or redirect"})
			return
		}
		if q.Get("response_type") != "code" || q.Get("scope") != "openid" || q.Get("state") == "" || q.Get("nonce") == "" || len(q.Get("code_challenge")) != 43 || q.Get("code_challenge_method") != "S256" {
			reply(400, map[string]string{"error": "invalid_request"})
			return
		}
		sub := f.Subject
		if sub == "" {
			if sub = q.Get("as"); sub == "" {
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				fmt.Fprintf(w, `<!doctype html><meta name="viewport" content="width=device-width"><title>시험용 누니 ID</title><h1>시험용 누니 ID</h1><p><a id="owner" href="?%s&as=%s">소유자</a></p><p><a id="other" href="?%s&as=%s">다른 회원</a></p><p><a id="admin" href="?%s&as=%s">관리자</a></p>`, r.URL.RawQuery, Owner, r.URL.RawQuery, Other, r.URL.RawQuery, Admin)
				return
			}
		}
		code := rand.Text()
		f.codes[code] = grant{sub, q.Get("nonce"), q.Get("code_challenge"), f.Redirect}
		f.LoggedIn = true
		http.Redirect(w, r, f.Redirect+"?"+url.Values{"code": {code}, "state": {q.Get("state")}, "iss": {f.Issuer}}.Encode(), http.StatusSeeOther)
	case "/oauth/token", "/oauth/revoke":
		id, secret, _ := r.BasicAuth()
		if r.Header.Get("X-Forwarded-Proto") != "https" {
			reply(400, map[string]string{"error": "invalid_request", "error_description": "https required"})
			return
		}
		if id != f.ClientID || secret != f.Secret {
			reply(401, map[string]string{"error": "invalid_client"})
			return
		}
		r.ParseForm()
		if r.URL.Path == "/oauth/revoke" {
			f.Revoked++
			reply(200, map[string]string{})
			return
		}
		g, ok := f.codes[r.Form.Get("code")]
		delete(f.codes, r.Form.Get("code"))
		sum := sha256.Sum256([]byte(r.Form.Get("code_verifier")))
		if !ok || g.redirect != r.Form.Get("redirect_uri") || b64(sum[:]) != g.challenge {
			reply(400, map[string]string{"error": "invalid_grant"})
			return
		}
		access := "access-" + rand.Text()
		ah := sha256.Sum256([]byte(access))
		now := time.Now().Unix()
		claims := map[string]any{"iss": f.Issuer, "sub": g.sub, "aud": f.ClientID, "azp": f.ClientID, "iat": now, "exp": now + 900, "nonce": g.nonce,
			"brand_id": "nuni", "brand_role": "customer", "platform_admin": g.sub == Admin, "nickname": "연습생", "at_hash": b64(ah[:16])}
		maps.Copy(claims, f.Tamper)
		reply(200, map[string]any{"access_token": access, "token_type": "Bearer", "expires_in": 900, "id_token": f.sign(claims), "refresh_token": "nuni_rt_x", "scope": "openid"})
	case "/oauth/end_session":
		q := r.URL.Query()
		if q.Get("client_id") != f.ClientID || q.Get("post_logout_redirect_uri") != f.PostLogout {
			reply(400, map[string]string{"error": "bad_logout"})
			return
		}
		f.LoggedIn = false
		http.Redirect(w, r, f.PostLogout, http.StatusSeeOther)
	default:
		http.NotFound(w, r)
	}
}

func (f *Fake) sign(claims map[string]any) string {
	h, _ := json.Marshal(map[string]string{"alg": f.Alg, "typ": "JWT", "kid": "test"})
	c, _ := json.Marshal(claims)
	body := b64(h) + "." + b64(c)
	if f.Alg == "none" {
		return body + "."
	}
	key := f.key
	if f.BadSig {
		key = f.evil
	}
	sum := sha256.Sum256([]byte(body))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, sum[:])
	if err != nil {
		panic(err)
	}
	return body + "." + b64(sig)
}
