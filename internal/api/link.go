package api

import (
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"

	"github.com/knhanul/haegum/internal/auth"
	"github.com/knhanul/haegum/internal/link"
	"github.com/knhanul/haegum/internal/store"
)

func (s *Server) linkRoutes(on func(string, handler)) {
	key := func(r *http.Request) string { return auth.From(r.Context()).Key() }
	name := func(v string) string {
		v = strings.TrimSpace(v)
		if v == "" || len(v) > 60 {
			return "기기"
		}
		return v
	}
	on("GET /remotes", func(w http.ResponseWriter, r *http.Request, uid string) error {
		writeJSON(w, 200, s.links.List(uid, key(r)))
		return nil
	})
	on("POST /remotes", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Name string `json:"name"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		writeJSON(w, 201, s.links.Open(uid, key(r), name(in.Name)))
		return nil
	})
	on("POST /remotes/join", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Name string `json:"name"`
			Code string `json:"code"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		i, err := s.links.Join(uid, key(r), name(in.Name), strings.ReplaceAll(in.Code, " ", ""))
		switch {
		case errors.Is(err, link.ErrTries):
			w.Header().Set("Retry-After", "600")
			writeJSON(w, 429, map[string]apiError{"error": {"link_tries", "번호를 여러 번 틀렸습니다. 10분 뒤에 다시 시도해 주세요."}})
			return nil
		case err != nil:
			return &store.InputError{Msg: "연결 번호가 맞지 않거나 시간이 지났습니다. PC 에서 새 번호를 만들어 주세요."}
		}
		writeJSON(w, 200, i)
		return nil
	})
	on("DELETE /remotes/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		if err := s.links.Leave(uid, key(r), r.PathValue("id")); err != nil {
			return store.ErrNotFound
		}
		w.WriteHeader(204)
		return nil
	})
	on("GET /remotes/{id}/socket", func(w http.ResponseWriter, r *http.Request, uid string) error {
		// 다른 사이트가 로그인 쿠키로 소켓을 열지 못하게 출처를 직접 본다
		if r.Header.Get("Origin") != s.cfg.PublicOrigin {
			return auth.ErrCSRF
		}
		u, _ := url.Parse(s.cfg.PublicOrigin)
		ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{u.Host}})
		if err != nil {
			return nil // 응답은 라이브러리가 이미 보냈다
		}
		http.NewResponseController(w).SetReadDeadline(time.Time{})
		s.links.Serve(s.bg, ws, uid, key(r), r.PathValue("id"), r.URL.Query().Get("as") == "pc", func() bool {
			_, err := s.auth.Check(r.WithContext(s.bg))
			return err == nil
		})
		return nil
	})
}
