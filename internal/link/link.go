// Package link 는 PC 한 대와 같은 사람의 휴대폰을 잇는다. 상태는 메모리에만 두고 서버가 꺼지면 다시 연결한다.
//
// PC 가 기준이다. 휴대폰은 명령과 측정값만 보내고, 화면과 소리의 상태는 PC 가 보낸 것을 따른다.
package link

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"math/big"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const (
	codeTTL     = 3 * time.Minute
	idleTTL     = 30 * time.Minute
	maxTries    = 6                // 틀린 번호
	triesWindow = 10 * time.Minute // 이 시간 동안
	maxMessage  = 64 << 10
	keepIDs     = 512
)

var (
	ErrCode    = errors.New("link code")  // 없거나 지났거나 이미 쓴 번호. 셋을 구별해 알리지 않는다
	ErrTries   = errors.New("link tries") // 너무 많이 틀림
	ErrMissing = errors.New("link missing")
)

type Hub struct {
	mu    sync.Mutex
	rooms map[string]*room
	codes map[string]*code
	tries map[string][]time.Time
	Now   func() time.Time
}

type code struct {
	room string
	uid  string
	exp  time.Time
}

type member struct {
	Name string
	Seen time.Time
}

type room struct {
	id, uid, host string // host 는 PC 의 로그인 이름표
	name          string
	members       map[string]*member // 로그인 이름표별 휴대폰
	conns         map[*conn]bool
	seq, version  int64
	round         int64
	state         json.RawMessage
	seen          map[string]bool // 처리한 명령. 다시 와도 한 번만 한다
	order         []string
	last          time.Time
}

type conn struct {
	login string
	host  bool
	last  int64 // 이 연결이 보낸 마지막 순번
	out   chan []byte
	stop  context.CancelFunc
}

func New() *Hub {
	return &Hub{rooms: map[string]*room{}, codes: map[string]*code{}, tries: map[string][]time.Time{}, Now: time.Now}
}

func (h *Hub) sweep() {
	now := h.Now()
	for k, c := range h.codes {
		if now.After(c.exp) {
			delete(h.codes, k)
		}
	}
	for id, r := range h.rooms {
		if len(r.conns) == 0 && now.Sub(r.last) > idleTTL {
			delete(h.rooms, id)
		}
	}
	for u, list := range h.tries {
		if len(list) == 0 || now.Sub(list[len(list)-1]) > triesWindow {
			delete(h.tries, u)
		}
	}
}

type Info struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Host    bool   `json:"host"` // 이 기기가 PC 쪽인가
	Phones  int    `json:"phones"`
	Online  bool   `json:"online"` // PC 가 연결되어 있는가
	Code    string `json:"code,omitempty"`
	Expires int64  `json:"expires_at,omitempty"`
}

func (r *room) info(login string) *Info {
	i := &Info{ID: r.id, Name: r.name, Host: r.host == login, Phones: len(r.members)}
	for c := range r.conns {
		i.Online = i.Online || c.host
	}
	return i
}

// Open 은 이 PC 의 방에 쓸 새 번호를 만든다. 앞서 만든 번호는 버린다.
func (h *Hub) Open(uid, login, name string) *Info {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.sweep()
	var r *room
	for _, x := range h.rooms {
		if x.host == login && x.uid == uid {
			r = x
		}
	}
	if r == nil {
		r = &room{id: rand.Text(), uid: uid, host: login, name: name, members: map[string]*member{}, conns: map[*conn]bool{}, seen: map[string]bool{}, state: json.RawMessage("null")}
		h.rooms[r.id] = r
	}
	r.last = h.Now()
	for k, c := range h.codes {
		if c.room == r.id {
			delete(h.codes, k)
		}
	}
	k := ""
	for k == "" || h.codes[k] != nil {
		n, _ := rand.Int(rand.Reader, big.NewInt(100_000_000))
		k = n.Text(10)
		for len(k) < 8 {
			k = "0" + k
		}
	}
	exp := h.Now().Add(codeTTL)
	h.codes[k] = &code{r.id, uid, exp}
	i := r.info(login)
	i.Code, i.Expires = k, exp.UnixMilli()
	return i
}

// Join 은 번호로 방에 들어간다. 같은 사람만 되고, 번호는 한 번 쓰면 사라진다.
func (h *Hub) Join(uid, login, name, k string) (*Info, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.sweep()
	now := h.Now()
	recent := h.tries[uid][:0:0]
	for _, t := range h.tries[uid] {
		if now.Sub(t) < triesWindow {
			recent = append(recent, t)
		}
	}
	if len(recent) >= maxTries {
		return nil, ErrTries
	}
	c := h.codes[k]
	if c == nil || c.uid != uid || h.rooms[c.room] == nil || h.rooms[c.room].host == login {
		h.tries[uid] = append(recent, now)
		return nil, ErrCode
	}
	delete(h.codes, k)
	delete(h.tries, uid)
	r := h.rooms[c.room]
	r.members[login] = &member{name, now}
	r.last = now
	r.tell(map[string]any{"t": "peers", "phones": len(r.members), "name": name}, func(c *conn) bool { return c.host })
	return r.info(login), nil
}

func (h *Hub) List(uid, login string) []*Info {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.sweep()
	out := []*Info{}
	for _, r := range h.rooms {
		if r.uid == uid && (r.host == login || r.members[login] != nil) {
			out = append(out, r.info(login))
		}
	}
	return out
}

func (h *Hub) close(r *room, login string) {
	if login == "" || r.host == login { // PC 가 끊으면 모두 끊긴다
		delete(h.rooms, r.id)
		for k, c := range h.codes {
			if c.room == r.id {
				delete(h.codes, k)
			}
		}
		r.tell(map[string]any{"t": "bye"}, nil)
		for c := range r.conns {
			c.stop()
		}
		return
	}
	delete(r.members, login)
	for c := range r.conns {
		if c.login == login {
			c.stop()
		}
	}
	r.tell(map[string]any{"t": "peers", "phones": len(r.members)}, func(c *conn) bool { return c.host })
}

// Leave 는 연결을 해제한다. PC 가 부르면 방이 없어지고, 휴대폰이 부르면 그 휴대폰만 빠진다.
func (h *Hub) Leave(uid, login, id string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[id]
	if r == nil || r.uid != uid || r.host != login && r.members[login] == nil {
		return ErrMissing
	}
	h.close(r, login)
	return nil
}

// DropLogin 은 로그아웃한 기기의 연결을 모두 끊는다.
func (h *Hub) DropLogin(login string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range h.rooms {
		if r.host == login || r.members[login] != nil {
			h.close(r, login)
		}
	}
}

func (r *room) tell(v map[string]any, to func(*conn) bool) {
	r.seq++
	v["seq"] = r.seq
	b, _ := json.Marshal(v)
	for c := range r.conns {
		if to == nil || to(c) {
			c.send(b)
		}
	}
}

// send 는 밀린 연결을 기다리지 않는다. 받지 못하면 끊고, 다시 붙을 때 최신 상태를 받게 한다.
func (c *conn) send(b []byte) {
	select {
	case c.out <- b:
	default:
		c.stop()
	}
}

type message struct {
	T     string          `json:"t"`
	N     int64           `json:"n"`  // 보낸 쪽 순번
	ID    string          `json:"id"` // 명령 번호
	Round int64           `json:"round"`
	V     int64           `json:"v"`
	C     float64         `json:"c"` // 시계 맞추기: 보낸 쪽 시각
	Data  json.RawMessage `json:"data"`
}

func (h *Hub) handle(r *room, c *conn, m *message) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rooms[r.id] != r || !r.conns[c] {
		return
	}
	now := h.Now()
	r.last = now
	if m.T == "ping" { // 순번과 상관없이 바로 답한다
		b, _ := json.Marshal(map[string]any{"t": "pong", "c": m.C, "s": now.UnixMilli()})
		c.send(b)
		return
	}
	if m.N <= c.last {
		return // 순서가 뒤집혔거나 두 번 온 것
	}
	c.last = m.N
	if len(m.Data) == 0 {
		m.Data = json.RawMessage("null")
	}
	phones := func(x *conn) bool { return !x.host }
	host := func(x *conn) bool { return x.host }
	switch {
	case c.host && m.T == "state":
		r.version++
		r.round, r.state = m.Round, m.Data
		r.tell(map[string]any{"t": "state", "v": r.version, "round": r.round, "s": now.UnixMilli(), "data": r.state}, phones)
	case c.host && (m.T == "ack" || m.T == "score"):
		r.tell(map[string]any{"t": m.T, "id": m.ID, "round": m.Round, "data": m.Data}, phones)
	case !c.host && m.T == "cmd":
		if m.ID == "" || len(m.ID) > 64 {
			return
		}
		if r.seen[m.ID] {
			return
		}
		online := false
		for x := range r.conns {
			online = online || x.host
		}
		why := ""
		if !online {
			why = "offline"
		} else if m.V != 0 && m.V < r.version-20 {
			why = "stale" // 너무 오래된 화면을 보고 누른 명령
		}
		if why != "" { // 나중에 몰아서 실행하지 않는다
			b, _ := json.Marshal(map[string]any{"t": "nack", "id": m.ID, "why": why, "v": r.version})
			c.send(b)
			return
		}
		r.seen[m.ID] = true
		if r.order = append(r.order, m.ID); len(r.order) > keepIDs {
			delete(r.seen, r.order[0])
			r.order = r.order[1:]
		}
		r.tell(map[string]any{"t": "cmd", "id": m.ID, "data": m.Data}, host)
	case !c.host && m.T == "pitch":
		if m.Round != r.round {
			return // 지난 재생의 측정값
		}
		r.tell(map[string]any{"t": "pitch", "round": m.Round, "data": m.Data}, host)
	}
}

// Serve 는 WebSocket 하나를 맡는다. alive 가 거짓이면(로그인이 끝남) 연결을 끊는다.
func (h *Hub) Serve(ctx context.Context, ws *websocket.Conn, uid, login, id string, asHost bool, alive func() bool) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	defer ws.CloseNow()
	ws.SetReadLimit(maxMessage)
	h.mu.Lock()
	r := h.rooms[id]
	if r == nil || r.uid != uid || asHost != (r.host == login) || !asHost && r.members[login] == nil {
		h.mu.Unlock()
		ws.Close(4404, "gone")
		return ErrMissing
	}
	c := &conn{login: login, host: asHost, out: make(chan []byte, 256), stop: stop}
	for x := range r.conns { // 같은 기기가 다시 붙으면 앞 연결을 버린다
		if x.login == login {
			x.stop()
			delete(r.conns, x)
		}
	}
	r.conns[c] = true
	r.last = h.Now()
	online := false
	for x := range r.conns {
		online = online || x.host
	}
	r.seq++
	b, _ := json.Marshal(map[string]any{"t": "hello", "seq": r.seq, "v": r.version, "round": r.round, "s": h.Now().UnixMilli(), "data": r.state, "online": online, "phones": len(r.members), "name": r.name})
	c.send(b)
	if asHost {
		r.tell(map[string]any{"t": "online", "online": true}, func(x *conn) bool { return !x.host })
	}
	h.mu.Unlock()

	defer func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if !r.conns[c] {
			return
		}
		delete(r.conns, c)
		r.last = h.Now()
		if asHost {
			r.tell(map[string]any{"t": "online", "online": false}, nil)
		}
	}()
	go func() {
		defer stop()
		tick := time.NewTicker(25 * time.Second)
		defer tick.Stop()
		for {
			var err error
			select {
			case <-ctx.Done():
				return
			case b := <-c.out:
				wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
				err = ws.Write(wctx, websocket.MessageText, b)
				cancel()
			case <-tick.C:
				if !alive() {
					return
				}
				pctx, cancel := context.WithTimeout(ctx, 10*time.Second)
				err = ws.Ping(pctx)
				cancel()
			}
			if err != nil {
				return
			}
		}
	}()
	bucket, at := 200.0, time.Now()
	for {
		_, b, err := ws.Read(ctx)
		if err != nil {
			h.mu.Lock()
			gone := h.rooms[id] != r || !asHost && r.members[login] == nil
			h.mu.Unlock()
			if gone {
				ws.Close(4404, "gone")
			}
			return nil
		}
		now := time.Now()
		if bucket = min(200, bucket+now.Sub(at).Seconds()*80); bucket < 1 {
			ws.Close(websocket.StatusPolicyViolation, "too many messages")
			return nil
		}
		bucket, at = bucket-1, now
		var m message
		if json.Unmarshal(b, &m) == nil {
			h.handle(r, c, &m)
		}
	}
}
