package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/files"
	"github.com/knhanul/haegum/internal/media"
	"github.com/knhanul/haegum/internal/nunitest"
	"github.com/knhanul/haegum/internal/omr"
	"github.com/knhanul/haegum/internal/store"
)

func (e *env) raw(method, path string, body []byte, want int, headers ...string) []byte {
	e.t.Helper()
	req, _ := http.NewRequest(method, e.app.URL+"/api/v1"+path, bytes.NewReader(body))
	req.Header.Set("Origin", e.app.URL)
	req.Header.Set("X-CSRF-Token", e.csrf)
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := e.client.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		e.t.Fatalf("%s %s = %d, want %d: %s", method, path, res.StatusCode, want, out)
	}
	return out
}

func (e *env) uploadFile(kind, name string, body []byte) string {
	var f struct{ ID string }
	json.Unmarshal(e.raw("POST", "/files?kind="+kind+"&name="+name, body, 201), &f)
	return f.ID
}

func fixture(t *testing.T, name string) []byte {
	b, err := os.ReadFile("../../e2e/fixtures/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

var png = append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 200)...)

// 소유자가 만든 모든 개인 자료를 다른 관리자가 어떤 방법으로도 읽거나 바꾸지 못해야 한다.
func TestPersonalDataIsolation(t *testing.T) {
	e := setup(t)
	e.login()
	var piece, score struct {
		ID        string  `json:"id"`
		VersionID *string `json:"version_id"`
	}
	e.json("POST", "/pieces", map[string]any{"title": "내 곡", "tags": []string{"연습"}}, 201, &piece)
	xml := e.uploadFile("score", "a.musicxml", fixture(t, "practice.musicxml"))
	e.json("POST", "/scores", map[string]any{"piece_id": piece.ID, "title": "원본", "format": "musicxml", "files": []any{map[string]any{"file_id": xml}}}, 201, &score)
	if score.VersionID == nil {
		t.Fatal("첫 판이 없다")
	}
	rec := e.uploadFile("recording", "r.webm", append([]byte("\x1aE\xdf\xa3"), make([]byte, 5000)...))
	var r, d, l struct{ ID string }
	e.json("POST", "/recordings", map[string]any{"file_id": rec, "title": "첫 녹음", "duration_ms": 1000}, 201, &r)
	e.json("POST", "/recordings", map[string]any{"file_id": rec, "title": "첫 녹음", "duration_ms": 1000}, 201, &l) // 다시 보내도 하나
	if l.ID != r.ID {
		t.Fatal("같은 녹음이 두 번 저장됨")
	}
	e.json("POST", "/docs", map[string]any{"kind": "tuning", "name": "산조", "data": map[string]any{"a": 1}}, 201, &d)
	e.json("PUT", "/practice/sessions/session-1", map[string]any{"activity": "score", "piece_id": piece.ID, "spans": [][2]int64{{time.Now().UnixMilli() - 5000, time.Now().UnixMilli()}}}, 200, nil)
	page := e.uploadFile("omr", "p.png", png)
	var job struct{ ID, State string }
	req := map[string]any{"score_id": score.ID, "key": "key-1234", "pages": []any{map[string]any{"file_id": page}}}
	e.json("POST", "/conversions", req, 201, &job)
	e.json("POST", "/conversions", req, 200, nil) // 같은 요청은 다시 만들지 않는다

	if res, body := e.do("GET", "/api/v1/files/"+rec+"/content", nil, "Range", "bytes=0-3"); res.StatusCode != 206 || string(body) != "\x1aE\xdf\xa3" {
		t.Fatal("녹음 Range", res.StatusCode)
	}
	if res, _ := e.do("HEAD", "/api/v1/files/"+rec+"/content", nil); res.StatusCode != 200 || res.ContentLength != 5004 {
		t.Fatal("녹음 HEAD", res.StatusCode, res.ContentLength)
	}

	e.newBrowser()
	e.idp.Subject = nunitest.Admin
	e.login()
	for _, c := range [][2]string{
		{"GET", "/pieces/" + piece.ID}, {"PATCH", "/pieces/" + piece.ID}, {"DELETE", "/pieces/" + piece.ID}, {"POST", "/pieces/" + piece.ID + "/restore"},
		{"GET", "/scores/" + score.ID}, {"DELETE", "/scores/" + score.ID}, {"GET", "/scores/" + score.ID + "/versions"}, {"GET", "/scores/" + score.ID + "/annotations"},
		{"GET", "/versions/" + *score.VersionID + "/xml"}, {"PATCH", "/versions/" + *score.VersionID},
		{"GET", "/files/" + rec + "/content"}, {"HEAD", "/files/" + rec + "/content"}, {"GET", "/recordings/" + r.ID}, {"PATCH", "/recordings/" + r.ID}, {"DELETE", "/recordings/" + r.ID},
		{"GET", "/docs/" + d.ID}, {"PUT", "/docs/" + d.ID}, {"DELETE", "/docs/" + d.ID}, {"GET", "/conversions/" + job.ID}, {"POST", "/conversions/" + job.ID + "/cancel"}, {"DELETE", "/trash/recording/" + r.ID},
	} {
		var body any
		if c[0] != "GET" && c[0] != "HEAD" {
			body = map[string]any{}
		}
		if res, raw := e.do(c[0], "/api/v1"+c[1], body); res.StatusCode != 404 {
			t.Errorf("다른 사람: %s %s = %d %s", c[0], c[1], res.StatusCode, raw)
		}
	}
	if res, _ := e.do("GET", "/api/v1/files/"+rec+"/content", nil, "Range", "bytes=0-3"); res.StatusCode != 404 {
		t.Error("다른 사람 Range", res.StatusCode)
	}
	for _, p := range []string{"/pieces", "/recordings", "/docs", "/practice/sessions", "/conversions"} {
		var list []any
		if e.json("GET", p, nil, 200, &list); len(list) != 0 {
			t.Errorf("%s 에 남의 자료 %d개", p, len(list))
		}
	}
	e.json("POST", "/recordings", map[string]any{"file_id": rec, "title": "훔침", "duration_ms": 1}, 400, nil)
	e.json("PUT", "/practice/sessions/session-1", map[string]any{"activity": "x"}, 404, nil)
	e.newBrowser()
	if res, _ := e.do("GET", "/api/v1/files/"+rec+"/content", nil); res.StatusCode != 401 {
		t.Error("로그인 없이", res.StatusCode)
	}
}

func TestVersionsConflictAndTrash(t *testing.T) {
	e := setup(t)
	e.login()
	var p, s struct {
		ID        string  `json:"id"`
		VersionID *string `json:"version_id"`
		No        *int    `json:"version_no"`
	}
	e.json("POST", "/pieces", map[string]any{"title": "곡"}, 201, &p)
	f := e.uploadFile("score", "a.xml", fixture(t, "single.musicxml"))
	e.json("POST", "/scores", map[string]any{"piece_id": p.ID, "title": "원본", "format": "musicxml", "files": []any{map[string]any{"file_id": f}}}, 201, &s)
	first := *s.VersionID
	xml := string(e.raw("GET", "/versions/"+first+"/xml", nil, 200))
	if strings.Contains(xml, "DOCTYPE") || !strings.Contains(xml, `<note id="n1">`) {
		t.Fatal(xml[:300])
	}
	var out struct {
		Version  struct{ ID string }
		Conflict bool
	}
	save := map[string]any{"xml": strings.Replace(xml, "<step>B</step>", "<step>C</step>", 1), "parent_id": first, "origin": "edit"}
	e.json("POST", "/scores/"+s.ID+"/versions", save, 201, &out)
	if out.Conflict {
		t.Fatal("첫 저장이 충돌")
	}
	// 옛 판에서 고친 저장도 잃지 않고 새 판으로 남긴다
	e.json("POST", "/scores/"+s.ID+"/versions", save, 201, &out)
	if !out.Conflict {
		t.Fatal("충돌을 알리지 않음")
	}
	var vs []struct {
		ID      string
		Current bool
	}
	if e.json("GET", "/scores/"+s.ID+"/versions", nil, 200, &vs); len(vs) != 3 || vs[0].Current || !vs[1].Current {
		t.Fatalf("%+v", vs)
	}
	e.json("POST", "/scores/"+s.ID+"/versions", map[string]any{"xml": `<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><score-partwise><part/></score-partwise>`, "origin": "edit"}, 400, nil)

	e.raw("DELETE", "/pieces/"+p.ID, []byte("{}"), 204)
	var list []any
	if e.json("GET", "/pieces?trashed=1", nil, 200, &list); len(list) != 1 {
		t.Fatal("휴지통")
	}
	e.raw("POST", "/pieces/"+p.ID+"/restore", []byte("{}"), 204)
	e.json("DELETE", "/trash/piece/"+p.ID, map[string]any{}, 404, nil) // 휴지통에 없으면 영구 삭제할 수 없다
	e.raw("DELETE", "/pieces/"+p.ID, []byte("{}"), 204)
	e.raw("DELETE", "/trash/piece/"+p.ID, []byte("{}"), 204)
	if _, err := os.Stat(filepath.Join(e.cfg.FilesDir, f[:2], f)); !os.IsNotExist(err) {
		t.Fatal("파일이 남음", err)
	}
}

func TestDocConflictKeepsBoth(t *testing.T) {
	e := setup(t)
	e.login()
	var d struct {
		ID      string
		Version int
	}
	e.json("POST", "/docs", map[string]any{"kind": "jeonggan", "name": "정간", "data": map[string]any{"v": 1}}, 201, &d)
	e.json("PUT", "/docs/"+d.ID, map[string]any{"base_version": 1, "data": map[string]any{"v": 2}}, 200, nil)
	var c struct{ Current struct{ Version int } }
	e.json("PUT", "/docs/"+d.ID, map[string]any{"base_version": 1, "data": map[string]any{"v": 3}}, 409, &c)
	if c.Current.Version != 2 {
		t.Fatal(c)
	}
	var h []struct{ Data map[string]int }
	if e.json("GET", "/docs/"+d.ID+"/history", nil, 200, &h); len(h) != 1 || h[0].Data["v"] != 1 {
		t.Fatal(h)
	}
}

func TestUploadLimits(t *testing.T) {
	e := setup(t, func(c *config.Config) { c.FilesQuota = 1 << 20 })
	e.login()
	e.raw("POST", "/files?kind=score&name=a.exe", []byte("MZ...."), 400)
	e.raw("POST", "/files?kind=score&name=a.html", []byte("<html><script>1</script></html>"), 400)
	e.raw("POST", "/files?kind=score&name=big.pdf", append([]byte("%PDF-1.4"), make([]byte, 2<<20)...), 507)
	left, _ := filepath.Glob(filepath.Join(e.cfg.FilesDir, "*", "*"))
	if len(left) != 0 {
		t.Fatal("실패한 파일이 남음", left)
	}
	os.RemoveAll(e.cfg.FilesDir) // 저장소가 사라지면 빈 자리에 새로 쓰지 않는다
	e.raw("POST", "/files?kind=score&name=a.pdf", []byte("%PDF-1.4 x"), 503)
	if _, err := os.Stat(e.cfg.FilesDir); !os.IsNotExist(err) {
		t.Fatal("끊긴 저장소에 폴더를 만듦")
	}
}

// 진짜 작업기 코드로 대기, 처리, 실패, 시간 초과, 취소, 열쇠 검사를 확인한다. 인식 프로그램만 셸 스크립트로 바꾼다.
func TestConversionWorker(t *testing.T) {
	t.Setenv("OMR_SANDBOX", "off") // 가짜 인식기는 상자 밖 폴더에 있다
	token := strings.Repeat("w", 40)
	e := setup(t, func(c *config.Config) { c.WorkerToken = token })
	e.login()
	var p, s struct{ ID string }
	e.json("POST", "/pieces", map[string]any{"title": "곡"}, 201, &p)
	e.json("POST", "/scores", map[string]any{"piece_id": p.ID, "title": "사진", "format": "image"}, 201, &s)
	bin := filepath.Join(t.TempDir(), "omr.sh")
	xml, _ := filepath.Abs("../../e2e/fixtures/single.musicxml")
	os.WriteFile(bin, []byte("#!/bin/sh\nout=$5\nmkdir -p $out\ncase $(wc -c < $6) in\n 209) sleep 60;;\n 210) exit 3;;\n *) cp "+xml+" $out/page.mxl;;\nesac\n"), 0o755)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	run := func(tok string) context.CancelFunc {
		c, stop := context.WithCancel(ctx)
		w := &omr.Worker{Server: e.app.URL, Token: tok, Name: "w", Bin: bin, Timeout: 700 * time.Millisecond, Poll: 20 * time.Millisecond, Client: http.DefaultClient}
		go w.Run(c)
		return stop
	}
	start := func(key string, sizes ...int) string {
		var pages []any
		for _, n := range sizes {
			pages = append(pages, map[string]any{"file_id": e.uploadFile("omr", "p.png", append(png[:8:8], make([]byte, n-8)...))})
		}
		var j struct{ ID string }
		e.json("POST", "/conversions", map[string]any{"score_id": s.ID, "key": key, "pages": pages}, 201, &j)
		return j.ID
	}
	type job struct {
		State, Message string
		VersionID      *string `json:"version_id"`
	}
	wait := func(id, state string) (j job) {
		t.Helper()
		for range 200 {
			if e.json("GET", "/conversions/"+id, nil, 200, &j); j.State == state {
				return j
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("%s 를 기다리다 끝남: %+v", state, j)
		return
	}
	bad := run("wrong-token")
	id := start("two-pages", 300, 301)
	time.Sleep(100 * time.Millisecond)
	bad()
	wait(id, "queued")
	stop := run(token)
	j := wait(id, "review")
	merged := string(e.raw("GET", "/versions/"+*j.VersionID+"/xml", nil, 200))
	if n := strings.Count(merged, "<measure "); n != 16 {
		t.Fatal("두 쪽을 이은 마디 수", n)
	}
	if j := wait(start("bad-page", 210), "failed"); j.Message == "" {
		t.Fatal("이유가 없음")
	}
	slow := start("slow-page", 209)
	if j := wait(slow, "failed"); !strings.Contains(j.Message, "안에 끝나지 않아") {
		t.Fatal(j)
	}
	e.raw("POST", "/conversions/"+slow+"/retry", []byte("{}"), 204)
	wait(slow, "running")
	e.raw("POST", "/conversions/"+slow+"/cancel", []byte("{}"), 204)
	wait(slow, "cancelled")
	stop()
	// 작업기가 말없이 사라지면 기한 뒤 다시 줄을 서고, 두 번째도 사라지면 실패로 끝난다
	time.Sleep(50 * time.Millisecond)
	lost := start("lost-worker", 305)
	base := time.Now()
	for i := range 2 {
		if c, err := e.db.ClaimJob(ctx, fmt.Sprint("gone", i)); err != nil || c.JobID != lost {
			t.Fatal(i, c, err)
		}
		e.db.Now = func() time.Time { return base.Add(time.Duration(i+1) * 5 * time.Minute) }
	}
	if _, err := e.db.ClaimJob(ctx, "again"); err != store.ErrNotFound {
		t.Fatal(err)
	}
	e.db.Now = time.Now
	wait(lost, "failed")
}

func TestPracticeTimeIsNotDoubleCounted(t *testing.T) {
	e := setup(t)
	e.login()
	kst := time.FixedZone("KST", 9*3600)
	// 자정을 가로지르는 20분: 두 날짜에 10분씩
	mid := time.Date(2026, 12, 27, 0, 0, 0, 0, kst)
	e.db.Now = func() time.Time { return mid.Add(time.Hour) }
	defer func() { e.db.Now = time.Now }()
	e.db.Exec(`UPDATE sessions SET expires_at = ?`, mid.Add(48*time.Hour).UnixMilli())
	m := int64(60_000)
	at := mid.UnixMilli()
	put := func(id string, want int64, spans ...[2]int64) {
		t.Helper()
		var s struct {
			Active int64 `json:"active_ms"`
		}
		if e.json("PUT", "/practice/sessions/"+id, map[string]any{"activity": "score", "bpm": 60, "spans": spans}, 200, &s); s.Active != want {
			t.Fatalf("%s 활동 %d, want %d", id, s.Active, want)
		}
	}
	put("tab-one-1", 20*m, [2]int64{at - 10*m, at + 10*m})
	put("tab-one-1", 20*m, [2]int64{at - 10*m, at + 10*m}) // 다시 보낸 요청
	put("tab-two-2", 5*m, [2]int64{at - 5*m, at + 15*m})   // 다른 탭과 15분 겹침
	e.json("PUT", "/practice/sessions/tab-two-2", map[string]any{"activity": "score", "spans": [][2]int64{{at, at + 9*3600_000}}}, 400, nil)
	var st struct {
		Days []struct {
			Day string
			MS  int64
		}
	}
	e.json("GET", fmt.Sprintf("/practice/stats?from=%d&to=%d", at-24*60*m, at+24*60*m), nil, 200, &st)
	if len(st.Days) != 2 || st.Days[0].Day != "2026-12-26" || st.Days[0].MS != 10*m || st.Days[1].MS != 15*m {
		t.Fatalf("%+v", st.Days)
	}
}

func TestBackupIncludesPersonalFiles(t *testing.T) {
	e := setup(t)
	e.login()
	ctx := context.Background()
	id := e.uploadFile("score", "a.pdf", []byte("%PDF-1.4 내 악보"))
	fst, _ := files.New(e.cfg, media.CheckWritable)
	dir := t.TempDir()
	db := filepath.Join(e.cfg.DataDir, store.DBFile)
	out, err := store.Backup(ctx, db, dir, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if n, err := fst.Backup(ctx, out); n != 1 || err != nil {
		t.Fatal(n, err)
	}
	rows, _ := e.db.ReadyFiles(ctx)
	os.WriteFile(filepath.Join(e.cfg.FilesDir, id[:2], "00000000-orphan"), []byte("x"), 0o600)
	os.Remove(fst.Path(id))
	if a, err := fst.Audit(rows); err != nil || len(a.Missing) != 1 || len(a.Orphans) != 1 {
		t.Fatalf("%+v %v", a, err)
	}
	e.raw("GET", "/files/"+id+"/content", nil, 404)
	if n, err := fst.Restore(out); n != 1 || err != nil {
		t.Fatal(n, err)
	}
	e.raw("GET", "/files/"+id+"/content", nil, 200)
	// 새 폴더로 옮기기
	to := filepath.Join(t.TempDir(), "new")
	if n, err := fst.MoveTo(to, rows); n != 1 || err != nil {
		t.Fatal(n, err)
	}
	// 백업이 상하면 알아낸다
	os.WriteFile(filepath.Join(dir, "files", id[:2], id), []byte("깨짐"), 0o600)
	if _, err := files.VerifyBackup(out); err == nil {
		t.Fatal("손상을 찾지 못함")
	}
	// 같은 내용이면 다시 연결, 다르면 거절
	os.Remove(fst.Path(id))
	e.raw("POST", "/files/"+id+"/relink", []byte("%PDF-1.4 다른 것"), 400)
	e.raw("POST", "/files/"+id+"/relink", []byte("%PDF-1.4 내 악보"), 204)
	e.raw("GET", "/files/"+id+"/content", nil, 200)
}

func TestMicrophonePolicy(t *testing.T) {
	e := setup(t)
	res, _ := e.do("GET", "/login", nil)
	if p := res.Header.Get("Permissions-Policy"); !strings.Contains(p, "microphone=(self)") || !strings.Contains(p, "camera=(self)") {
		t.Fatal(p)
	}
}

// 강의별 악보는 미리 본 뒤 넣고, 연주 구간을 정하면 내 목록에만 보인다.
func TestLessonScoresAndClips(t *testing.T) {
	e := setup(t)
	e.login()
	l := e.oneLesson(600_000)
	body := func(apply bool) map[string]any {
		return map[string]any{"course_id": l.CourseID, "apply": apply, "files": []any{map[string]any{"name": "첫 곡.musicxml", "data": fixture(t, "practice.musicxml")}},
			"choices": []any{map[string]any{"name": "첫 곡.musicxml", "lesson_ids": []string{l.ID}}}}
	}
	var out struct {
		Applied bool
		Rows    []struct {
			State   string `json:"state"`
			PieceID string `json:"piece_id"`
			ScoreID string `json:"score_id"`
		}
	}
	e.json("POST", "/lesson-scores/import", body(false), 200, &out)
	if out.Applied || len(out.Rows) != 1 || out.Rows[0].State != "new" {
		t.Fatalf("%+v", out)
	}
	var clips []struct{ ID string }
	e.json("GET", "/lessons/"+l.ID+"/links", nil, 200, &clips)
	if len(clips) != 0 {
		t.Fatal("미리보기가 남음")
	}
	e.json("POST", "/lesson-scores/import", body(true), 200, &out)
	if !out.Applied {
		t.Fatalf("%+v", out)
	}
	link := map[string]any{"lesson_id": l.ID, "piece_id": out.Rows[0].PieceID, "score_id": out.Rows[0].ScoreID, "start_ms": 1000, "end_ms": 9000, "anchor": map[string]any{"play": true, "sync": [][2]int{{0, 1200}}}}
	e.json("POST", "/links", link, 200, nil)
	delete(link, "anchor") // 설명 구간은 연주 구간이 아니다
	e.json("POST", "/links", link, 200, nil)
	e.json("GET", "/clips", nil, 200, &clips)
	if len(clips) != 1 {
		t.Fatal("연주 구간", len(clips))
	}
	e.json("POST", "/lesson-scores/import", map[string]any{"course_id": "없음", "files": []any{}}, 400, nil)
}
