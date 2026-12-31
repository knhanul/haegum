package api_test

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/knhanul/haegum/internal/api"
	"github.com/knhanul/haegum/internal/auth"
	"github.com/knhanul/haegum/internal/config"
	"github.com/knhanul/haegum/internal/files"
	"github.com/knhanul/haegum/internal/media"
	"github.com/knhanul/haegum/internal/nunitest"
	"github.com/knhanul/haegum/internal/omr"
	"github.com/knhanul/haegum/internal/scoretest"
	"github.com/knhanul/haegum/internal/store"
)

// 실제 MuseScore 로 돌리려면: MSCORE_BIN=... MSCORE_LIB=... go test -run Workshop ./internal/api
func (e *env) worker(token string) context.CancelFunc {
	ctx, stop := context.WithCancel(context.Background())
	bin, lib := os.Getenv("MSCORE_BIN"), os.Getenv("MSCORE_LIB")
	if bin == "" {
		self, _ := os.Executable()
		bin = filepath.Join(e.t.TempDir(), "mscore")
		os.WriteFile(bin, []byte("#!/bin/sh\nexec "+self+" fake-mscore \"$@\"\n"), 0o755)
		os.Setenv("OMR_SANDBOX", "off") // 가짜 변환기는 상자 밖 폴더에 있다
	}
	w := &omr.Worker{Server: e.app.URL, Token: token, Name: "w", Bin: "true", Timeout: time.Minute, Poll: 20 * time.Millisecond, Client: http.DefaultClient, MScore: bin, MScoreLib: lib, EngineTimeout: time.Minute}
	done := make(chan bool)
	go func() { w.Run(ctx); close(done) }()
	return func() { stop(); <-done }
}

type batchView struct {
	Batch struct {
		ID, State, Message string
		Counts             map[string]int
	}
	Items []*store.Item
}

func (e *env) settle(id string, limit time.Duration) (v batchView) {
	e.t.Helper()
	for end := time.Now().Add(limit); time.Now().Before(end); time.Sleep(60 * time.Millisecond) {
		v = batchView{}
		e.json("GET", "/imports/"+id, nil, 200, &v)
		if v.Batch.State == "done" {
			return v
		}
	}
	e.t.Fatalf("등록이 끝나지 않음: %+v", v.Batch)
	return
}

func states(list []*store.Item) map[string]int {
	m := map[string]int{}
	for _, i := range list {
		m[i.State]++
	}
	return m
}

func post(path string) string { return strings.ReplaceAll(path, " ", "%20") }

// 만든 악보 150개와 일부러 섞은 중복, 손상, 다른 형식을 한 묶음으로 등록하고 상태의 합이 맞는지 본다.
func TestWorkshopBulkImport(t *testing.T) {
	token := strings.Repeat("w", 40)
	n := 24
	if v, _ := strconv.Atoi(os.Getenv("WORKSHOP_N")); v > 0 {
		n = v
	}
	e := setup(t, func(c *config.Config) { c.WorkerToken = token; c.FilesQuota = 1 << 30 })
	e.login()
	songs := map[string][]byte{}
	for i := range n {
		s := scoretest.Make(int64(i+1), fmt.Sprintf("시험곡 %03d", i+1), scoretest.Options{Bars: 8, Marks: i%3 > 0, Lyrics: i%2 == 0, Swap: i%5 == 1, Hidden: i % 4})
		songs[fmt.Sprintf("악보/시험곡 %03d.mscz", i+1)] = s.Paired()
	}
	songs["사본/다른 이름.mscz"] = songs["악보/시험곡 001.mscz"] // 같은 내용
	songs["깨짐/손상.mscz"] = []byte("PK\x03\x04 broken")
	songs["읽기.txt"] = []byte("악보가 아님")
	songs["../밖.mscz"] = nil
	delete(songs, "../밖.mscz")
	songs["xml/직접.musicxml"] = scoretest.Make(900, "바로 읽는 곡", scoretest.Options{Bars: 6, Marks: true}).XML()

	var b struct{ ID string }
	e.json("POST", "/imports", map[string]any{"name": "첫 등록"}, 201, &b)
	var got []*store.Item
	json.Unmarshal(e.raw("POST", "/imports/"+b.ID+"/files?path=all.zip", scoretest.Zip(songs), 201), &got)
	if len(got) != n+3 { // txt 는 목록에 넣지 않는다
		t.Fatal("ZIP 항목 수", len(got))
	}
	verdict := map[string]int{}
	for _, i := range got {
		verdict[i.Verdict]++
	}
	if verdict["same"] != 1 || verdict["error"] != 1 || verdict["new"] != n+1 {
		t.Fatal("판정", verdict)
	}
	e.raw("POST", "/imports/"+b.ID+"/start", []byte("{}"), 204)
	stop := e.worker(token)
	// 도는 중에 멈췄다가 작업기도 새로 띄운다
	time.Sleep(300 * time.Millisecond)
	e.raw("POST", "/imports/"+b.ID+"/pause", []byte("{}"), 204)
	stop()
	stop = e.worker(token)
	defer func() { stop() }()
	e.raw("POST", "/imports/"+b.ID+"/resume", []byte("{}"), 204)
	v := e.settle(b.ID, 4*time.Minute)
	sum := states(v.Items)
	t.Log("끝난 뒤", sum)
	for _, i := range v.Items {
		if i.State == "failed" {
			t.Log("실패:", i.Path, i.Error)
		}
		if i.State == "failed" && i.Error == "" {
			t.Error("실패 이유가 없음", i.Path)
		}
	}
	if sum["ready"]+sum["review"] != n+1 || sum["failed"] != 1 || sum["skipped"] != 1 {
		t.Fatal("상태 합", sum)
	}
	var pieces []struct{ ID string }
	if e.json("GET", "/pieces", nil, 200, &pieces); len(pieces) != n+1 {
		t.Fatal("곡 수", len(pieces))
	}
	rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(e.raw("GET", "/imports/"+b.ID+"/report.csv", nil, 200)), "\ufeff"))).ReadAll()
	if err != nil || len(rows) != n+4 {
		t.Fatal("결과 표", len(rows), err)
	}
	// 똑같은 묶음을 다시 올려도 늘지 않는다
	var again struct{ ID string }
	e.json("POST", "/imports", map[string]any{"name": "다시"}, 201, &again)
	json.Unmarshal(e.raw("POST", "/imports/"+again.ID+"/files?path=all.zip", scoretest.Zip(songs), 201), &got)
	for _, i := range got {
		if i.Verdict == "new" {
			t.Fatal("다시 올렸는데 새 악보로 봄", i.Path)
		}
	}
	if e.json("GET", "/pieces", nil, 200, &pieces); len(pieces) != n+1 {
		t.Fatal("다시 올린 뒤 곡 수", len(pieces))
	}
	var facts []*store.ScoreFacts
	if e.json("GET", "/facts", nil, 200, &facts); len(facts) != n+1 {
		t.Fatal("분석", len(facts))
	}
	// 내보내기: 처음에는 만들고, 같은 설정이면 다시 만들지 않는다
	var s struct {
		VersionID string `json:"version_id"`
	}
	for _, i := range v.Items {
		if i.State != "failed" && i.ScoreID != nil && i.Format == "mscz" {
			e.json("GET", "/scores/"+*i.ScoreID, nil, 200, &s)
			break
		}
	}
	type job struct {
		ID, State, Message string
		File               *struct{ ID string }
		OutFile            *string `json:"file_id"`
		Report             struct {
			OK      bool
			Notes   [2]int
			Matched int
		}
	}
	export := func(body map[string]any) (j job) {
		t.Helper()
		e.json("POST", "/exports", body, 201, &j)
		for range 600 {
			if e.json("GET", "/exports/"+j.ID, nil, 200, &j); j.State == "done" || j.State == "failed" {
				return j
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatal("내보내기가 끝나지 않음", j)
		return
	}
	for _, f := range []string{"pdf", "mscz"} {
		j := export(map[string]any{"version_id": s.VersionID, "format": f})
		if j.State != "done" || j.OutFile == nil {
			t.Fatal(f, j)
		}
		if f == "mscz" && (!j.Report.OK || j.Report.Notes[0] == 0) {
			t.Fatal("다시 연 보고", string(e.raw("GET", "/exports/"+j.ID, nil, 200)))
		}
		e.raw("GET", "/files/"+*j.OutFile+"/content", nil, 200)
		if k := export(map[string]any{"version_id": s.VersionID, "format": f}); k.ID != j.ID {
			t.Fatal("같은 설정인데 다시 만듦")
		}
	}
}

// NAS 폴더: 새 파일, 이름 바꿈, 내용 바뀜, 사라짐, 연결 끊김을 구분한다.
func TestWorkshopNAS(t *testing.T) {
	token := strings.Repeat("w", 40)
	source := config.LocalSource
	e := setup(t, func(c *config.Config) { c.WorkerToken = token; c.FilesQuota = 1 << 30; c.MediaSource = source })
	e.login()
	put := func(p string, b []byte) {
		p = filepath.Join(e.media, p)
		os.MkdirAll(filepath.Dir(p), 0o755)
		os.WriteFile(p, b, 0o644)
	}
	a, b := scoretest.Make(1, "가", scoretest.Options{Bars: 6}).XML(), scoretest.Make(2, "나", scoretest.Options{Bars: 6}).XML()
	put("악보/가.musicxml", a)
	put("악보/하위/나.musicxml", b)
	scan := func() batchView {
		t.Helper()
		var x struct{ ID string }
		e.json("POST", "/imports", map[string]any{"name": "NAS", "folder": "악보"}, 201, &x)
		for range 100 {
			var v batchView
			e.json("GET", "/imports/"+x.ID, nil, 200, &v)
			if v.Batch.State != "scanning" {
				return v
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatal("스캔이 끝나지 않음")
		return batchView{}
	}
	v := scan()
	if v.Batch.State != "preview" || len(v.Items) != 2 {
		t.Fatalf("%+v %d", v.Batch, len(v.Items))
	}
	e.raw("POST", "/imports/"+v.Batch.ID+"/start", []byte("{}"), 204)
	e.settle(v.Batch.ID, 10*time.Second)
	os.Rename(filepath.Join(e.media, "악보/가.musicxml"), filepath.Join(e.media, "악보/가 새이름.musicxml"))
	os.Remove(filepath.Join(e.media, "악보/하위/나.musicxml"))
	v = scan()
	for _, i := range v.Items {
		if i.Verdict != "same" {
			t.Fatal("이름만 바뀐 파일", i.Path, i.Verdict)
		}
	}
	if !strings.Contains(v.Batch.Message, "보이지 않습니다") || !strings.Contains(v.Batch.Message, "다시 이었습니다") {
		t.Fatal(v.Batch.Message)
	}
	var pieces []any
	if e.json("GET", "/pieces", nil, 200, &pieces); len(pieces) != 2 {
		t.Fatal("원본이 사라져도 악보는 남아야 한다", len(pieces))
	}
	put("악보/하위/나.musicxml", b)
	scan()
	var src []*store.Source
	e.json("GET", "/sources", nil, 200, &src)
	for _, s := range src {
		if s.State == "missing" {
			t.Fatal("돌아온 원본이 아직 없음으로 보임", s.Path)
		}
	}
	os.Rename(e.media, e.media+"-off") // NAS 가 끊김
	v = scan2(e)
	os.Rename(e.media+"-off", e.media)
	e.json("GET", "/sources", nil, 200, &src)
	for _, s := range src {
		if s.State == "missing" {
			t.Fatal("끊긴 것을 삭제로 봄")
		}
	}
	// 감시: 새 파일만 스스로 등록한다
	e.json("POST", "/watches", map[string]any{"folder": "악보", "enabled": true}, 200, nil)
	put("악보/다.musicxml", scoretest.Make(3, "다", scoretest.Options{Bars: 6}).XML())
	e.raw("POST", "/watches/scan", []byte("{}"), 204)
	for range 100 {
		if e.json("GET", "/pieces", nil, 200, &pieces); len(pieces) == 3 {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("감시가 새 파일을 등록하지 않음", len(pieces))
}

func scan2(e *env) batchView {
	res, _ := e.do("POST", "/api/v1/imports", map[string]any{"name": "끊김", "folder": "악보"})
	if res.StatusCode < 400 {
		e.t.Fatal("끊긴 NAS 를 열었다", res.StatusCode)
	}
	return batchView{}
}

func (e *env) importXML(name string, body []byte) (scoreID, versionID string) {
	e.t.Helper()
	var b struct{ ID string }
	e.json("POST", "/imports", map[string]any{"name": name}, 201, &b)
	e.raw("POST", "/imports/"+b.ID+"/files?path="+post(name)+".musicxml", body, 201)
	e.raw("POST", "/imports/"+b.ID+"/start", []byte("{}"), 204)
	v := e.settle(b.ID, 20*time.Second)
	if v.Items[0].ScoreID == nil {
		e.t.Fatalf("등록 실패 %+v", v.Items[0])
	}
	var s struct {
		VersionID string `json:"version_id"`
	}
	e.json("GET", "/scores/"+*v.Items[0].ScoreID, nil, 200, &s)
	return *v.Items[0].ScoreID, s.VersionID
}

// 사전: 줄 역할을 정하기 전에는 배우지 않고, 추천은 근거가 되지 않으며, 원본과 잠금은 지키고, 묶음으로 되돌린다.
func TestWorkshopDictionary(t *testing.T) {
	e := setup(t, func(c *config.Config) { c.FilesQuota = 1 << 30 })
	e.login()
	var firstVersion string
	for i := range 6 {
		_, v := e.importXML(fmt.Sprint("song", i), scoretest.Make(int64(100+i), fmt.Sprint("익힌 곡 ", i), scoretest.Options{Bars: 24, Marks: true, Lyrics: true}).XML())
		if i == 0 {
			firstVersion = v
		}
	}
	_, target := e.importXML("target", scoretest.Make(777, "새 곡", scoretest.Options{Bars: 16}).XML())
	var sys struct{ ID string }
	e.json("POST", "/fingering/systems", map[string]any{"name": "내 표기", "kind": "personal", "tuning": map[string]any{"low": 57, "high": 64}}, 200, &sys)

	type cand struct {
		Raw   string
		Songs int
		Level string
	}
	type note struct {
		ID, State, Status, Why, Hold, Current string
		Midi                                  int
		Candidates                            []cand
	}
	type preview struct {
		ID         string
		BaseRev    int64 `json:"base_rev"`
		Notes      []note
		Changes    int
		Held       int
		Protected  int
		Candidates int
	}
	look := func(v string, extra ...any) (p preview) {
		t.Helper()
		body := map[string]any{"version_id": v, "system_id": sys.ID}
		for i := 0; i < len(extra); i += 2 {
			body[extra[i].(string)] = extra[i+1]
		}
		e.json("POST", "/fingering/preview", body, 200, &p)
		return
	}
	if p := look(target); p.Changes != 0 {
		t.Fatal("역할을 정하기 전에 추천함", p.Changes)
	}
	var groups []*store.LineGroup
	e.json("GET", "/fingering/groups", nil, 200, &groups)
	lines := []any{}
	for _, g := range groups {
		if g.Hint != "symbol" {
			continue
		}
		for _, i := range g.Items {
			lines = append(lines, map[string]any{"version_id": i.VersionID, "part": i.Part, "line": i.Line})
		}
	}
	if len(lines) != 6 {
		t.Fatal("기호 줄로 짐작한 수", len(lines), len(groups))
	}
	var as struct{ Assigned int }
	e.json("POST", "/fingering/assign", map[string]any{"lines": lines, "role": "fingering", "system_id": sys.ID}, 200, &as)
	var rb struct{ Cases int }
	if e.json("POST", "/fingering/rebuild", map[string]any{}, 200, &rb); as.Assigned != 6 || rb.Cases == 0 {
		t.Fatal(as, rb)
	}
	p := look(target)
	t.Logf("음 %d, 충분 %d, 후보 %d, 보류 %d", len(p.Notes), p.Changes, p.Candidates, p.Held)
	if p.Changes == 0 || p.Held == len(p.Notes) {
		t.Fatal("추천이 없음")
	}
	right, wrong := 0, 0
	prev := -1
	for _, n := range p.Notes {
		if n.Status == "sufficient" {
			if n.Candidates[0].Raw == scoretest.Mark(prev, n.Midi) {
				right++
			} else {
				wrong++
			}
		}
		prev = n.Midi
	}
	t.Log("규칙과 견줌: 맞음", right, "다름", wrong)
	if wrong > right/10 {
		t.Fatal("충분하다고 한 추천이 자주 틀림")
	}
	apply := func(key string, p preview, body map[string]any, want int) (r struct {
		BatchID   string `json:"batch_id"`
		Applied   int
		Repeated  bool
		Conflicts []string
	}) {
		t.Helper()
		body["preview_id"], body["base_rev"], body["key"] = p.ID, p.BaseRev, key
		e.json("POST", "/fingering/apply", body, want, &r)
		return
	}
	one := apply("apply-all-1", p, map[string]any{"enough": true}, 200)
	if one.Applied != p.Changes {
		t.Fatal("적용 수", one.Applied, p.Changes)
	}
	if r := apply("apply-all-1", p, map[string]any{"enough": true}, 200); !r.Repeated || r.BatchID != one.BatchID {
		t.Fatal("같은 요청이 두 번 적용됨", r)
	}
	// 적용한 추천은 근거를 늘리지 않는다
	var after struct{ Cases int }
	if e.json("POST", "/fingering/rebuild", map[string]any{}, 200, &after); after.Cases != rb.Cases {
		t.Fatal("추천이 스스로 근거가 됨", rb.Cases, after.Cases)
	}
	// 같은 미리 보기를 다시 적용하려 하면 이미 바뀐 음이라 거절한다
	res, _ := e.do("POST", "/api/v1/fingering/apply", map[string]any{"preview_id": p.ID, "base_rev": p.BaseRev, "key": "apply-all-2", "enough": true})
	if res.StatusCode != 409 {
		t.Fatal("바뀐 뒤 적용", res.StatusCode)
	}
	// 직접 고치고 잠근 음은 되돌리기에서도 남는다
	var layer store.Layer
	e.json("GET", "/fingering/layers/"+target, nil, 200, &layer)
	id := layer.Fingers[0].NoteID
	var ed map[string]any
	e.json("POST", "/fingering/edit", map[string]any{"version_id": target, "system_id": sys.ID, "key": "edit-one-1", "edits": []any{map[string]any{"note_id": id, "raw": "직접", "locked": true, "rev": layer.Fingers[0].Rev}}}, 200, &ed)
	var un struct {
		Restored int
		Kept     int
	}
	e.json("POST", "/fingering/batches/"+one.BatchID+"/undo", map[string]any{}, 200, &un)
	e.json("GET", "/fingering/layers/"+target, nil, 200, &layer)
	if len(layer.Fingers) != 1 || layer.Fingers[0].Raw != "직접" {
		t.Fatalf("되돌린 뒤 %d개 %+v", len(layer.Fingers), un)
	}
	if p := look(target, "overwrite", true); p.Protected == 0 {
		t.Fatal("잠근 음을 보호하지 않음")
	}
	// 원본에 기호가 있는 악보는 하나도 바꾸지 않는다
	if p := look(firstVersion, "overwrite", true); p.Changes != 0 {
		t.Fatal("원본 기호를 바꾸려 함", p.Changes)
	}
	// 운지표: 사용자가 적은 음에만 초안을 넣고, 넣은 초안은 근거가 되지 않는다
	_, blank := e.importXML("blank", scoretest.Make(778, "운지표 곡", scoretest.Options{Bars: 16}).XML())
	var sheet struct{ ID string }
	e.json("POST", "/fingering/systems", map[string]any{"name": "운지표만", "kind": "teacher", "tuning": map[string]any{}}, 200, &sheet)
	var pv struct {
		preview
		Drafts int
	}
	ask := map[string]any{"version_id": blank, "system_id": sheet.ID}
	if e.json("POST", "/fingering/preview", ask, 200, &pv); pv.Drafts != 0 || pv.Held != len(pv.Notes) {
		t.Fatal("운지표가 비었는데 초안이 있음", pv.Drafts)
	}
	low, same := pv.Notes[0].Midi, 0
	for _, n := range pv.Notes {
		if n.Midi == low {
			same++
		}
	}
	var rows []store.ChartRow
	e.json("PUT", "/fingering/systems/"+sheet.ID+"/chart", map[string]any{"rows": []any{map[string]any{"midi": low, "raw": " 1 ", "alt": "2"}, map[string]any{"midi": low + 1, "raw": ""}}}, 200, &rows)
	if len(rows) != 1 || rows[0].Raw != "1" || rows[0].Alt != "2" {
		t.Fatal("운지표", rows)
	}
	if e.json("POST", "/fingering/preview", ask, 200, &pv); pv.Drafts != same || pv.Changes != 0 {
		t.Fatal("초안 수", pv.Drafts, same, pv.Changes)
	}
	if r := apply("draft-one-1", pv.preview, map[string]any{"draft": true}, 200); r.Applied != same {
		t.Fatal("초안 적용", r.Applied, same)
	}
	if e.json("POST", "/fingering/rebuild", map[string]any{}, 200, &after); after.Cases != rb.Cases {
		t.Fatal("초안이 근거가 됨", after.Cases)
	}
	// 악기를 첼로로 바꾸면 사례에서 빠지고 해금 운지를 추천하지 않는다. 되돌리면 돌아온다
	var own struct {
		ScoreID string `json:"score_id"`
	}
	e.json("GET", "/versions/"+firstVersion+"/info", nil, 200, &own)
	var facts []*store.ScoreFacts
	e.json("GET", "/facts", nil, 200, &facts)
	for _, f := range facts {
		if f.Instrument != "haegum" || f.Arranged {
			t.Fatal("적지 않은 악기는 해금", f)
		}
		if f.VersionID == firstVersion {
			own.ScoreID = f.ScoreID
		}
	}
	e.json("PATCH", "/scores/"+own.ScoreID, map[string]any{"instrument": "cello"}, 200, nil)
	var cases []any
	e.json("GET", "/fingering/systems/"+sys.ID+"/cases?raw=", nil, 200, &cases)
	if res, _ := e.do("POST", "/api/v1/fingering/preview", map[string]any{"version_id": firstVersion, "system_id": sys.ID}); res.StatusCode != 400 {
		t.Fatal("첼로 악보에 해금 운지를 추천함", res.StatusCode)
	}
	if e.json("POST", "/fingering/rebuild", map[string]any{}, 200, &after); after.Cases >= rb.Cases {
		t.Fatal("첼로 악보가 해금 사례에 남음", after.Cases)
	}
	e.json("PATCH", "/scores/"+own.ScoreID, map[string]any{"instrument": "나쁜 값"}, 400, nil)
	e.json("PATCH", "/scores/"+own.ScoreID, map[string]any{"instrument": "haegum"}, 200, nil)
	if e.json("POST", "/fingering/rebuild", map[string]any{}, 200, &after); after.Cases != rb.Cases {
		t.Fatal("해금으로 되돌린 뒤 사례", after.Cases)
	}
	// 백업을 다른 사람이 볼 수 없고, 본인은 미리 보고 되살린다
	raw := e.raw("GET", "/fingering/backup", nil, 200)
	var rep map[string]any
	e.json("POST", "/fingering/restore", map[string]any{"backup": json.RawMessage(raw), "apply": false}, 200, &rep)
	t.Log("복원 미리 보기", rep)
	e.json("POST", "/fingering/restore", map[string]any{"backup": json.RawMessage(raw), "apply": true}, 200, &rep)
	if e.json("POST", "/fingering/rebuild", map[string]any{}, 200, &after); after.Cases != rb.Cases {
		t.Fatal("복원 뒤 근거 수", rb.Cases, after.Cases)
	}
	var ev map[string]any
	e.json("GET", "/fingering/systems/"+sys.ID+"/evaluation", nil, 200, &ev)
	t.Log("평가", ev)

	e.newBrowser()
	e.idp.Subject = nunitest.Admin
	e.login()
	for _, c := range [][2]string{{"GET", "/fingering/layers/" + target}, {"GET", "/versions/" + target + "/info"}, {"GET", "/fingering/systems/" + sys.ID + "/symbols"}, {"GET", "/fingering/systems/" + sys.ID + "/chart"}, {"GET", "/fingering/systems/" + sys.ID + "/cases"}, {"GET", "/fingering/systems/" + sys.ID + "/evaluation"}, {"POST", "/fingering/batches/" + one.BatchID + "/undo"}} {
		var body any
		if c[0] == "POST" {
			body = map[string]any{}
		}
		if res, raw := e.do(c[0], "/api/v1"+c[1], body); res.StatusCode != 404 {
			t.Errorf("다른 사람: %s %s = %d %s", c[0], c[1], res.StatusCode, raw)
		}
	}
	for _, p := range []string{"/fingering/systems", "/fingering/groups", "/fingering/history", "/imports", "/facts", "/sources", "/setlists", "/exports"} {
		var list []any
		if e.json("GET", p, nil, 200, &list); len(list) != 0 {
			t.Errorf("%s 에 남의 자료 %d개", p, len(list))
		}
	}
}

func TestWorkshopArrangeSetlistInk(t *testing.T) {
	e := setup(t, func(c *config.Config) { c.FilesQuota = 1 << 30 })
	e.login()
	sid, vid := e.importXML("a", scoretest.Make(5, "편곡할 곡", scoretest.Options{Bars: 8, Marks: true}).XML())
	low := scoretest.Make(5, "편곡할 곡", scoretest.Options{Bars: 8})
	for i := range low.Parts[0].Bars {
		for j := range low.Parts[0].Bars[i] {
			if n := &low.Parts[0].Bars[i][j]; n.Pitch > 0 {
				n.Pitch -= 12
				if n.Grace > 0 {
					n.Grace -= 12
				}
			}
		}
	}
	var c struct {
		ID           string
		PieceID      string `json:"piece_id"`
		Instrument   string
		ArrangedFrom string `json:"arranged_from"`
		VersionID    string `json:"version_id"`
	}
	e.json("POST", "/arrangements", map[string]any{"version_id": vid, "title": "첼로", "instrument": "cello", "shift": -12, "settings": map[string]any{"clef": "F4"}, "xml": string(low.XML())}, 201, &c)
	if c.ArrangedFrom != vid || c.Instrument != "cello" {
		t.Fatalf("%+v", c)
	}
	var info store.VersionInfo
	e.json("GET", "/versions/"+c.VersionID+"/info", nil, 200, &info)
	var an struct{ Parts []struct{ Low, High int } }
	json.Unmarshal(info.Analysis, &an)
	if p := an.Parts[0]; p.Low != 47 || p.High != 69 {
		t.Fatal("첼로 음역", p.Low, p.High)
	}
	// 저장한 편곡을 다시 열어 고치면 같은 악보에 새 판이 쌓이고, 그사이 바뀐 판은 덮지 않는다
	var arr store.Arrangement
	var d2 store.Score
	e.json("GET", "/arrangements/"+c.ID, nil, 200, &arr)
	if arr.VersionID != vid || arr.SourceScore != sid || arr.Edited || arr.Current == nil || *arr.Current != c.VersionID {
		t.Fatalf("%+v", arr)
	}
	again := map[string]any{"version_id": vid, "title": "첼로 고침", "instrument": "cello", "shift": -24, "settings": map[string]any{"clef": "T", "spec": map[string]any{"key": 1}}, "xml": string(low.XML()), "parent_id": c.VersionID}
	e.json("PUT", "/arrangements/"+c.ID, again, 200, &d2)
	e.json("PUT", "/arrangements/"+c.ID, again, 409, nil)
	e.json("PUT", "/arrangements/"+sid, again, 404, nil)
	if d2.ID != c.ID || d2.VersionID == nil || *d2.VersionID == c.VersionID || *d2.VersionNo != 2 || strings.Contains(string(d2.Arrange), "spec") {
		t.Fatalf("%+v", d2)
	}
	e.json("GET", "/arrangements/"+c.ID, nil, 200, &arr)
	if arr.Title != "첼로 고침" || !strings.Contains(string(arr.Settings), `"spec"`) {
		t.Fatalf("%+v", arr)
	}
	// 반주 음원. 같은 곡의 첼로판에서도 보이고, 지우면 파일도 사라진다
	song := e.uploadFile("recording", "반주.wav", append([]byte("RIFF\x00\x00\x00\x00WAVEfmt "), make([]byte, 600)...))
	var bk store.Backing
	in := map[string]any{"score_id": sid, "file_id": song, "name": "반주", "visits": 4, "duration_ms": 9000, "sync": []any{[]int{0, 500}, []int{2, 4500}}}
	e.json("POST", "/backings", in, 201, &bk)
	e.json("POST", "/recordings", map[string]any{"file_id": song, "title": "겹침", "duration_ms": 9000}, 400, nil)
	var list []store.Backing
	e.json("GET", "/backings?score_id="+c.ID, nil, 200, &list)
	if len(list) != 1 || list[0].ID != bk.ID || string(list[0].Sync) != "[[0,500],[2,4500]]" {
		t.Fatalf("%+v", list)
	}
	e.json("PATCH", "/backings/"+bk.ID, map[string]any{"sync": []any{[]int{2, 500}, []int{1, 4500}}}, 400, nil)
	e.json("PATCH", "/backings/"+bk.ID, map[string]any{"sync": []any{[]int{0, 700}}, "name": "새 이름"}, 200, &bk)
	if bk.Name != "새 이름" || string(bk.Sync) != "[[0,700]]" {
		t.Fatalf("%+v", bk)
	}
	e.json("DELETE", "/backings/"+bk.ID, nil, 204, nil)
	e.json("GET", "/files/"+song+"/content", nil, 404, nil)
	// 악보를 완전히 지우면 거기에 넣은 음원 파일도 함께 지운다
	song = e.uploadFile("recording", "둘째.wav", append([]byte("RIFF\x00\x00\x00\x00WAVEfmt "), make([]byte, 700)...))
	in["file_id"], in["score_id"] = song, c.ID
	e.json("POST", "/backings", in, 201, &bk)
	e.json("DELETE", "/scores/"+c.ID, nil, 204, nil)
	e.json("GET", "/backings?score_id="+sid, nil, 200, &list)
	if len(list) != 0 {
		t.Fatal("휴지통에 있는 악보의 음원이 보인다")
	}
	e.json("DELETE", "/trash/score/"+c.ID, nil, 204, nil)
	e.json("GET", "/files/"+song+"/content", nil, 404, nil)
	var set store.Setlist
	e.json("POST", "/setlists", map[string]any{"name": "봄 공연", "items": []any{map[string]any{"score_id": sid, "title": "곡"}}}, 200, &set)
	e.json("PUT", "/setlists/"+set.ID, map[string]any{"name": "봄", "items": []any{}, "version": set.Version}, 200, nil)
	e.json("PUT", "/setlists/"+set.ID, map[string]any{"name": "늦음", "items": []any{}, "version": set.Version}, 409, nil)
	ink := map[string]any{"layer": "bars", "page": 0, "version": 0, "strokes": []any{map[string]any{"p": []float64{.1, .2, .3, .4}, "c": "red", "w": .002}}}
	e.json("PUT", "/scores/"+sid+"/ink", ink, 200, nil)
	e.json("PUT", "/scores/"+sid+"/ink", ink, 409, nil)
}

func TestLinkSocket(t *testing.T) {
	e := setup(t)
	e.login()
	pc, pcCSRF := e.client, e.csrf
	type info struct{ ID, Code string }
	var room, joined info
	e.json("POST", "/remotes", map[string]any{"name": "거실 PC"}, 201, &room)
	e.newBrowser()
	e.login()
	phone, phoneCSRF := e.client, e.csrf
	e.json("POST", "/remotes/join", map[string]any{"code": "00000000", "name": "폰"}, 400, nil)
	e.json("POST", "/remotes/join", map[string]any{"code": room.Code, "name": "폰"}, 200, &joined)
	e.json("POST", "/remotes/join", map[string]any{"code": room.Code, "name": "폰"}, 400, nil) // 한 번만
	dial := func(c *http.Client, as, origin string) (*websocket.Conn, *http.Response, error) {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return websocket.Dial(ctx, e.app.URL+"/api/v1/remotes/"+room.ID+"/socket?as="+as, &websocket.DialOptions{HTTPClient: c, HTTPHeader: http.Header{"Origin": {origin}}})
	}
	if _, res, err := dial(phone, "phone", "https://evil.example"); err == nil || res == nil || res.StatusCode != 403 {
		t.Fatal("다른 출처의 소켓", err)
	}
	a, _, err := dial(pc, "pc", e.app.URL)
	if err != nil {
		t.Fatal(err)
	}
	b, _, err := dial(phone, "phone", e.app.URL)
	if err != nil {
		t.Fatal(err)
	}
	type msg struct {
		T, ID, Why string
		V, Seq     int64
		Online     bool
		Data       json.RawMessage
	}
	read := func(c *websocket.Conn, kind string) (m msg) {
		t.Helper()
		for {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			_, raw, err := c.Read(ctx)
			cancel()
			if err != nil {
				t.Fatal(kind, err)
			}
			m = msg{}
			json.Unmarshal(raw, &m)
			if m.T == kind {
				return
			}
		}
	}
	send := func(c *websocket.Conn, v map[string]any) {
		raw, _ := json.Marshal(v)
		c.Write(context.Background(), websocket.MessageText, raw)
	}
	read(a, "hello")
	read(b, "hello")
	send(a, map[string]any{"t": "state", "n": 1, "round": 3, "data": map[string]any{"tempo": 60}})
	if m := read(b, "state"); m.V != 1 {
		t.Fatal(m)
	}
	send(b, map[string]any{"t": "cmd", "n": 1, "id": "c1", "data": "play"})
	send(b, map[string]any{"t": "cmd", "n": 1, "id": "c1-dup", "data": "play"}) // 같은 순번
	send(b, map[string]any{"t": "cmd", "n": 2, "id": "c1", "data": "play"})     // 같은 명령
	send(b, map[string]any{"t": "pitch", "n": 3, "round": 2, "data": 1})        // 지난 회차
	send(b, map[string]any{"t": "cmd", "n": 4, "id": "c2", "data": "stop"})
	if m := read(a, "cmd"); m.ID != "c1" {
		t.Fatal(m)
	}
	if m := read(a, "cmd"); m.ID != "c2" {
		t.Fatal("중복 명령이 지나감", m)
	}
	a.Close(websocket.StatusNormalClosure, "")
	for {
		if m := read(b, "online"); !m.Online {
			break
		}
	}
	send(b, map[string]any{"t": "cmd", "n": 5, "id": "c3", "data": "play"})
	if m := read(b, "nack"); m.Why != "offline" {
		t.Fatal(m)
	}
	a, _, err = dial(pc, "pc", e.app.URL)
	if err != nil {
		t.Fatal(err)
	}
	if m := read(a, "hello"); m.V != 1 {
		t.Fatal("다시 붙은 PC", m)
	}
	// 휴대폰이 로그아웃하면 그 소켓은 닫히고 다시 붙지 못한다
	e.client, e.csrf = phone, phoneCSRF
	e.json("POST", "/auth/logout", map[string]any{}, 200, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	for err == nil {
		_, _, err = b.Read(ctx)
	}
	if ctx.Err() != nil {
		t.Fatal("로그아웃해도 소켓이 남음")
	}
	// 다른 사람은 번호를 알아도 들어오지 못한다
	e.client, e.csrf = pc, pcCSRF
	e.json("POST", "/remotes", map[string]any{"name": "PC"}, 201, &room)
	e.newBrowser()
	e.idp.Subject = nunitest.Admin
	e.login()
	for range 6 {
		e.json("POST", "/remotes/join", map[string]any{"code": room.Code, "name": "남"}, 400, nil)
	}
	e.json("POST", "/remotes/join", map[string]any{"code": room.Code, "name": "남"}, 429, nil)
}

// 서버가 등록 도중에 꺼졌다 켜져도 처음부터 다시 하지 않고 이어서 끝낸다.
func TestWorkshopRestart(t *testing.T) {
	e := setup(t, func(c *config.Config) { c.FilesQuota = 1 << 30 })
	e.login()
	var b struct{ ID string }
	e.json("POST", "/imports", map[string]any{"name": "끊김"}, 201, &b)
	for i := range 12 {
		e.raw("POST", fmt.Sprintf("/imports/%s/files?path=%d.musicxml", b.ID, i), scoretest.Make(int64(300+i), fmt.Sprint("곡", i), scoretest.Options{Bars: 8}).XML(), 201)
	}
	dir := e.cfg.DataDir
	e.db.ExecContext(context.Background(), "PRAGMA wal_checkpoint")
	e.raw("POST", "/imports/"+b.ID+"/start", []byte("{}"), 204)
	time.Sleep(30 * time.Millisecond)
	e.db.Close() // 갑자기 꺼짐
	ctx, cancel := context.WithCancel(context.Background())
	db, err := store.Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cancel(); db.Close() })
	a, _ := auth.New(e.cfg, db)
	fst, _ := files.New(e.cfg, media.CheckWritable)
	h := api.New(ctx, e.cfg, db, a, media.NewStorage(e.cfg), fst, nil)
	e.app.Config.Handler = h
	v := e.settle(b.ID, 20*time.Second)
	if s := states(v.Items); s["ready"] != 12 {
		t.Fatal(s)
	}
	var pieces []any
	if e.json("GET", "/pieces", nil, 200, &pieces); len(pieces) != 12 {
		t.Fatal("곡 수", len(pieces))
	}
}
