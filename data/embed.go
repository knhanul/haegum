// Package data 는 교재 쪽표를 서버 바이너리에 담는다. 화면도 같은 JSON 파일을 쓴다.
package data

import "embed"

//go:embed *-textbook-mapping.json
var Textbooks embed.FS

// Pieces 는 쪽표의 강의를 곡·구성·판본으로 묶는 표다.
//
//go:embed pieces.json
var Pieces []byte
