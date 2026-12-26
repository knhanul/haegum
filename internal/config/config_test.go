package config

import (
	"strings"
	"testing"
)

func TestFromEnv(t *testing.T) {
	good := map[string]string{"PUBLIC_ORIGIN": "https://music.example.kr", "NUNI_ID_CLIENT_ID": "c", "NUNI_ID_CLIENT_SECRET": "hush-hush", "SESSION_SECRET": strings.Repeat("x", 32), "NUNI_MUSIC_OWNER_ID": "00000000-0000-7000-8000-00000000000A"}
	load := func(over map[string]string) (*Config, error) {
		return FromEnv(func(k string) string {
			if v, ok := over[k]; ok {
				return v
			}
			return good[k]
		})
	}
	c, err := load(nil)
	if err != nil || len(c.Missing()) != 0 || !c.Secure || c.OwnerID != "00000000-0000-7000-8000-00000000000a" {
		t.Fatalf("%+v %v", c, err)
	}
	if c, err = load(map[string]string{"NUNI_MUSIC_OWNER_ID": ""}); err != nil || len(c.Missing()) != 1 {
		t.Errorf("소유자 누락: %v %v", c, err)
	}
	for name, over := range map[string]map[string]string{
		"운영에서 http":        {"PUBLIC_ORIGIN": "http://music.example.kr"},
		"origin 없음":        {"PUBLIC_ORIGIN": ""},
		"http issuer":      {"NUNI_ID_ISSUER": "http://id.example.kr"},
		"소유자 여러 명":         {"NUNI_MUSIC_OWNER_ID": "00000000-0000-7000-8000-000000000001,00000000-0000-7000-8000-000000000002"},
		"이메일 소유자":          {"NUNI_MUSIC_OWNER_ID": "me@example.com"},
		"짧은 비밀":            {"SESSION_SECRET": "hush-hush"},
		"운영에서 로컬 폴더":       {"MEDIA_EXPECT_SOURCE": "local"},
		"읽기 수":             {"NAS_MAX_READS": "99"},
		"내부 주소에 경로가 있는 경우": {"NUNI_ID_INTERNAL_URL": "http://id/x"},
	} {
		if _, err := load(over); err == nil {
			t.Errorf("%s: 오류가 나야 함", name)
		} else if strings.Contains(err.Error(), "hush-hush") {
			t.Errorf("%s: 오류에 비밀값이 있음", name)
		}
	}
	if _, err := load(map[string]string{"PUBLIC_ORIGIN": "http://127.0.0.1:3180", "NUNI_ID_ISSUER": "http://127.0.0.1:3181", "MEDIA_EXPECT_SOURCE": "local"}); err != nil {
		t.Errorf("이 컴퓨터에서 개발: %v", err)
	}
}
