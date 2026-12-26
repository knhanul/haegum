// Package auth 는 누니 ID 로그인과 접근 검사(소유자와 관리자)를 맡는다.
// 누니 ID 연동 지침(nuni-id docs/INTEGRATION_GUIDE.md)과 누니 포탈(www src/auth)의 방식을 따른다:
// Authorization Code + PKCE(S256) + state + nonce, 식별자는 sub 하나.
package auth

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/knhanul/haegum/internal/config"
)

var (
	errUnavailable = errors.New("nuni id unavailable")
	errRejected    = errors.New("nuni id rejected")
)

type identity struct {
	Subject, Nickname, IDToken string
	Admin                      bool
}

type client struct {
	cfg      *config.Config
	http     *http.Client
	oauth    *oauth2.Config
	verifier *oidc.IDTokenVerifier
}

const (
	loginPath    = "/auth/nuni/login"
	callbackPath = "/auth/nuni/callback"
)

func newClient(c *config.Config) *client {
	hc := &http.Client{Timeout: 8 * time.Second, Transport: &internalTransport{base: http.DefaultTransport}}
	keys := oidc.NewRemoteKeySet(oidc.ClientContext(context.Background(), hc), c.InternalURL+"/.well-known/jwks.json")
	return &client{
		cfg: c, http: hc,
		oauth: &oauth2.Config{
			ClientID: c.ClientID, ClientSecret: c.ClientSecret, RedirectURL: c.PublicOrigin + callbackPath, Scopes: []string{"openid"},
			// 브라우저가 가는 주소는 공개 주소, 서버끼리 부르는 주소는 내부 주소
			Endpoint: oauth2.Endpoint{AuthURL: c.Issuer + "/oauth/authorize", TokenURL: c.InternalURL + "/oauth/token", AuthStyle: oauth2.AuthStyleInHeader},
		},
		verifier: oidc.NewVerifier(c.Issuer, keys, &oidc.Config{ClientID: c.ClientID, SupportedSigningAlgs: []string{oidc.RS256}}),
	}
}

// internalTransport 는 내부 주소로 부를 때 누니 ID 가 요구하는 헤더를 붙인다.
type internalTransport struct{ base http.RoundTripper }

func (t *internalTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("X-Forwarded-Proto", "https")
	return t.base.RoundTrip(r)
}

func (c *client) authorizeURL(f flow, relogin bool) string {
	opts := []oauth2.AuthCodeOption{oidc.Nonce(f.Nonce), oauth2.S256ChallengeOption(f.Verifier)}
	if relogin {
		opts = append(opts, oauth2.SetAuthURLParam("prompt", "login"))
	}
	return c.oauth.AuthCodeURL(f.State, opts...)
}

// exchange 는 코드를 토큰으로 바꾸고 ID 토큰을 모두 검증한다. 오류에는 코드나 토큰을 담지 않는다.
func (c *client) exchange(ctx context.Context, code string, f flow) (*identity, error) {
	ctx, cancel := context.WithTimeout(oidc.ClientContext(ctx, c.http), 15*time.Second)
	defer cancel()
	tok, err := c.oauth.Exchange(ctx, code, oauth2.VerifierOption(f.Verifier))
	if err != nil {
		var re *oauth2.RetrieveError
		if errors.As(err, &re) && re.Response.StatusCode < 500 {
			return nil, errors.Join(errRejected, errors.New("token endpoint: "+re.ErrorCode))
		}
		return nil, errUnavailable
	}
	// refresh token 은 쓰지 않으므로 바로 폐기한다. 실패해도 로그인에는 영향이 없다
	if tok.RefreshToken != "" {
		c.revoke(ctx, tok.RefreshToken)
	}
	raw, _ := tok.Extra("id_token").(string)
	id, err := c.verifier.Verify(ctx, raw)
	if err != nil {
		if strings.Contains(err.Error(), "fetching keys") {
			return nil, errUnavailable
		}
		return nil, errors.Join(errRejected, errors.New("id token verification failed"))
	}
	var claims struct {
		Brand    string `json:"brand_id"`
		Nickname string `json:"nickname"`
		Admin    bool   `json:"platform_admin"` // 누니 ID 전체 관리자. 브랜드 관리자(brand_role)는 해당하지 않는다
	}
	fail := func(why string) (*identity, error) { return nil, errors.Join(errRejected, errors.New(why)) }
	switch {
	case id.Claims(&claims) != nil:
		return fail("claims")
	case subtle.ConstantTimeCompare([]byte(id.Nonce), []byte(f.Nonce)) != 1:
		return fail("nonce mismatch")
	case claims.Brand != c.cfg.Brand:
		return fail("brand mismatch")
	case !config.IsUUID(id.Subject):
		return fail("sub is not a uuid")
	case id.IssuedAt.After(time.Now().Add(time.Minute)):
		return fail("issued in the future")
	case id.AccessTokenHash != "" && id.VerifyAccessToken(tok.AccessToken) != nil:
		return fail("at_hash mismatch")
	}
	return &identity{Subject: id.Subject, Nickname: claims.Nickname, IDToken: raw, Admin: claims.Admin}, nil
}

func (c *client) revoke(ctx context.Context, token string) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.cfg.InternalURL+"/oauth/revoke", strings.NewReader(url.Values{"token": {token}}.Encode()))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.SetBasicAuth(url.QueryEscape(c.cfg.ClientID), url.QueryEscape(c.cfg.ClientSecret))
	if res, err := c.http.Do(req); err == nil {
		res.Body.Close()
	}
}

func (c *client) endSessionURL(idToken string) string {
	q := url.Values{"client_id": {c.cfg.ClientID}, "post_logout_redirect_uri": {c.cfg.PublicOrigin + "/"}}
	if idToken != "" {
		q.Set("id_token_hint", idToken)
	}
	return c.cfg.Issuer + "/oauth/end_session?" + q.Encode()
}
