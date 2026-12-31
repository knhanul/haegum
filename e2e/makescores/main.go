// makescores 는 브라우저 시험과 시연에 쓸 악보를 짓는다. 실제 곡은 들어 있지 않다.
//
//	go run ./e2e/makescores <폴더> <개수>
package main

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strconv"

	"github.com/knhanul/haegum/internal/scoretest"
)

func main() {
	if len(os.Args) != 3 {
		log.Fatal("쓰는 법: makescores <폴더> <개수>")
	}
	dir := os.Args[1]
	n, err := strconv.Atoi(os.Args[2])
	if err != nil {
		log.Fatal(err)
	}
	put := func(name string, b []byte) {
		p := filepath.Join(dir, name)
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, b, 0o644); err != nil {
			log.Fatal(err)
		}
	}
	folders := []string{"가요", "민요", "교재"}
	for i := range n {
		o := scoretest.Options{Bars: 24, Marks: i%6 != 5, Lyrics: i%4 != 3, Swap: i%7 == 3, Hidden: i % 4}
		s := scoretest.Make(int64(i+1), fmt.Sprintf("시험용 가락 %d", i+1), o)
		put(fmt.Sprintf("%s/시험용 가락 %02d.mscz", folders[i%3], i+1), s.Paired())
		put(fmt.Sprintf("xml/%02d.musicxml", i+1), s.XML())
	}
	put("표본/시험용 87마디.mscz", scoretest.Sample().Paired())
	put("xml/sample.musicxml", scoretest.Sample().XML())
	put("새 악보/빈 악보.mscz", scoretest.Make(777, "운지를 찾을 새 악보", scoretest.Options{Bars: 24, Lyrics: true}).Paired())
	put("xml/new.musicxml", scoretest.Make(777, "운지를 찾을 새 악보", scoretest.Options{Bars: 24, Lyrics: true}).XML())
}
