package media

import (
	"fmt"
	"path"
)

// 스마트폰용 변환본은 강의 폴더 안의 숨은 폴더에 둔다. 스캔은 점으로 시작하는 폴더를 건너뛰고,
// 앱은 원본과 같은 읽기 전용 마운트로 읽으므로 연결을 따로 늘리지 않는다.
const mobileDir = ".mobile/v1"

var mobileTypes = map[string]string{
	"master.m3u8": "application/vnd.apple.mpegurl", "720.m3u8": "application/vnd.apple.mpegurl", "480.m3u8": "application/vnd.apple.mpegurl",
	"720.mp4": "video/mp4", "480.mp4": "video/mp4",
}

// MobileKey 는 변환본 폴더 이름이다. 원본의 크기나 수정 시각이 바뀌면 이름도 달라져 옛 변환본을 쓰지 않는다.
func MobileKey(id string, size, mtimeMS int64) string {
	return fmt.Sprintf("%s-%x-%x", id, size, mtimeMS)
}

// MobileFile 은 변환본의 파일 하나다. 정해진 이름이 아니면 false.
func MobileFile(id string, size, mtimeMS int64, name string) (File, bool) {
	t, ok := mobileTypes[name]
	key := MobileKey(id, size, mtimeMS)
	return File{ID: key + "-" + name, Path: path.Join(mobileDir, key, name), ContentType: t, Derived: true}, ok
}
