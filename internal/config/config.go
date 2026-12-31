// Package config 는 환경변수를 읽어 검증한다. 비밀값은 어떤 오류 문구에도 넣지 않는다.
package config

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// LocalSource 는 MEDIA_EXPECT_SOURCE 에 적는 값으로, 마운트 검사 없이 로컬 폴더를 쓴다.
// PUBLIC_ORIGIN 이 이 컴퓨터(루프백)일 때만 허용되므로 운영에서는 켤 수 없다.
const LocalSource = "local"

type Config struct {
	Addr         string
	PublicOrigin string
	Secure       bool // https 주소인지. 쿠키의 Secure 와 __Host- 접두사를 결정한다
	DataDir      string

	MediaRoot    string
	MediaSource  string
	MediaExclude []string
	MaxReads     int
	FFprobePath  string

	ScoresRoot   string // 악보를 찾을 NAS 폴더. 비우면 강의 NAS 에서 찾는다. 읽기 전용이다
	ScoresSource string

	FilesDir    string // 개인 악보와 녹음. 강의 NAS 와 다른 쓰기 가능한 곳
	FilesSource string // 적으면 이 마운트일 때만 읽고 쓴다
	FilesQuota  int64
	WorkerToken string // 악보 인식기가 쓰는 열쇠. 비우면 자동 인식을 끈다

	Issuer        string
	InternalURL   string
	ClientID      string
	ClientSecret  string
	Brand         string
	OwnerID       string
	SessionSecret string
}

var uuidRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// IsUUID 는 누니 회원 ID(sub) 형식인지 본다.
func IsUUID(s string) bool { return uuidRe.MatchString(s) }

func Load() (*Config, error) { return FromEnv(os.Getenv) }

func FromEnv(get func(string) string) (*Config, error) {
	str := func(k, def string) string {
		if v := strings.TrimSpace(get(k)); v != "" {
			return v
		}
		return def
	}
	c := &Config{
		Addr:          net.JoinHostPort(str("HOST", "127.0.0.1"), str("PORT", "3180")),
		DataDir:       str("DATA_DIR", "./var/data"),
		MediaRoot:     str("MEDIA_ROOT", ""),
		MediaSource:   str("MEDIA_EXPECT_SOURCE", ""),
		FFprobePath:   str("FFPROBE_PATH", ""),
		ClientID:      str("NUNI_ID_CLIENT_ID", ""),
		ClientSecret:  str("NUNI_ID_CLIENT_SECRET", ""),
		Brand:         str("NUNI_ID_BRAND", "nuni"),
		OwnerID:       strings.ToLower(str("NUNI_MUSIC_OWNER_ID", "")),
		SessionSecret: str("SESSION_SECRET", ""),
	}
	for _, d := range strings.Split(str("MEDIA_EXCLUDE_DIRS", "노니다"), ",") {
		if d = strings.TrimSpace(d); d != "" {
			c.MediaExclude = append(c.MediaExclude, d)
		}
	}
	n, err := strconv.Atoi(str("NAS_MAX_READS", "4"))
	if err != nil || n < 1 || n > 16 {
		return nil, errors.New("NAS_MAX_READS 는 1~16 이어야 합니다")
	}
	c.MaxReads = n
	c.ScoresRoot, c.ScoresSource = str("SCORES_ROOT", ""), str("SCORES_EXPECT_SOURCE", "")
	if (c.ScoresRoot == "") != (c.ScoresSource == "") {
		return nil, errors.New("SCORES_ROOT 와 SCORES_EXPECT_SOURCE 는 함께 적어야 합니다")
	}
	c.FilesDir = str("FILES_DIR", filepath.Join(c.DataDir, "files"))
	c.FilesSource = str("FILES_EXPECT_SOURCE", "")
	gb, err := strconv.Atoi(str("FILES_QUOTA_GB", "10"))
	if err != nil || gb < 1 || gb > 10_000 {
		return nil, errors.New("FILES_QUOTA_GB 는 1 이상의 정수여야 합니다")
	}
	c.FilesQuota = int64(gb) << 30
	if c.WorkerToken = str("OMR_WORKER_TOKEN", ""); c.WorkerToken != "" && len(c.WorkerToken) < 32 {
		return nil, errors.New("OMR_WORKER_TOKEN 은 32자 이상이어야 합니다")
	}

	origin, local, err := parseOrigin(str("PUBLIC_ORIGIN", ""))
	if err != nil {
		return nil, fmt.Errorf("PUBLIC_ORIGIN: %w", err)
	}
	c.PublicOrigin, c.Secure = origin, strings.HasPrefix(origin, "https://")

	issuer, _, err := parseOrigin(str("NUNI_ID_ISSUER", "https://id.nuni.co.kr"))
	if err != nil {
		return nil, fmt.Errorf("NUNI_ID_ISSUER: %w", err)
	}
	if !local && !strings.HasPrefix(issuer, "https://") {
		return nil, errors.New("NUNI_ID_ISSUER 는 https 여야 합니다")
	}
	c.Issuer = issuer
	c.InternalURL = issuer
	if v := str("NUNI_ID_INTERNAL_URL", ""); v != "" {
		u, err := url.Parse(v)
		if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || strings.Trim(u.Path, "/") != "" {
			return nil, errors.New("NUNI_ID_INTERNAL_URL 은 http(s)://호스트[:포트] 형식이어야 합니다")
		}
		c.InternalURL = u.Scheme + "://" + u.Host
	}
	if c.OwnerID != "" && !IsUUID(c.OwnerID) {
		return nil, errors.New("NUNI_MUSIC_OWNER_ID 는 누니 회원 ID(UUID) 하나여야 합니다")
	}
	if c.SessionSecret != "" && len(c.SessionSecret) < 32 {
		return nil, errors.New("SESSION_SECRET 은 32자 이상이어야 합니다")
	}
	if (c.MediaSource == LocalSource || c.ScoresSource == LocalSource) && !local {
		return nil, errors.New("MEDIA_EXPECT_SOURCE=local 은 PUBLIC_ORIGIN 이 localhost 일 때만 쓸 수 있습니다")
	}
	return c, nil
}

// parseOrigin 은 출처만 받는다. http 는 이 컴퓨터 주소일 때만 허용한다.
func parseOrigin(v string) (origin string, local bool, err error) {
	u, err := url.Parse(v)
	if err != nil || u.Host == "" || strings.Trim(u.Path, "/") != "" || u.RawQuery != "" || u.User != nil {
		return "", false, errors.New("https://호스트 형식이어야 합니다")
	}
	h := u.Hostname()
	local = h == "localhost" || net.ParseIP(h).IsLoopback()
	if u.Scheme != "https" && !(u.Scheme == "http" && local) {
		return "", false, errors.New("https 여야 합니다")
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), local, nil
}

// Missing 은 로그인을 열기 전에 꼭 있어야 하는데 비어 있는 설정 이름을 돌려준다.
// 하나라도 있으면 서버는 뜨되 자료와 로그인을 모두 503 으로 잠근다.
func (c *Config) Missing() []string {
	var out []string
	for _, kv := range [][2]string{
		{"NUNI_ID_CLIENT_ID", c.ClientID}, {"NUNI_ID_CLIENT_SECRET", c.ClientSecret},
		{"NUNI_MUSIC_OWNER_ID", c.OwnerID}, {"SESSION_SECRET", c.SessionSecret},
	} {
		if kv[1] == "" {
			out = append(out, kv[0])
		}
	}
	return out
}
