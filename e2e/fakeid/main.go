// fakeid 는 브라우저 시험에서만 쓰는 가짜 누니 ID 서버다. 운영 이미지에는 들어가지 않는다.
package main

import (
	"log"
	"net/http"
	"os"

	"github.com/knhanul/haegum/internal/nunitest"
)

func main() {
	addr, origin := os.Args[1], os.Args[2]
	listen := addr
	if len(os.Args) > 3 { // 컨테이너 안에서는 듣는 주소가 다르다
		listen = os.Args[3]
	}
	f := nunitest.New("http://"+addr, "nuni-music-web", os.Getenv("NUNI_ID_CLIENT_SECRET"), origin)
	f.Subject = "" // 소유자와 다른 회원을 고르는 화면을 보여 준다
	log.Fatal(http.ListenAndServe(listen, f))
}
