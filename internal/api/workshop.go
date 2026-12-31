package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/text/encoding/korean"

	"github.com/knhanul/haegum/internal/files"
	"github.com/knhanul/haegum/internal/media"
	"github.com/knhanul/haegum/internal/musicxml"
	"github.com/knhanul/haegum/internal/store"
)

const (
	maxZipUpload  = 400 << 20
	maxZipFiles   = 1000
	maxZipContent = 800 << 20
)

type importState struct {
	wake       chan struct{}
	engine     atomic.Value // 마지막으로 연결한 변환기의 버전
	engineSeen atomic.Int64
	scanning   sync.Mutex
}

func (s *Server) engineName() string {
	if v, _ := s.engine.Load().(string); v != "" {
		return v
	}
	return "musescore"
}
func (s *Server) poke() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *Server) workshopRoutes(on func(string, handler)) {
	ok := func(w http.ResponseWriter, v any, err error) error {
		if err == nil {
			writeJSON(w, 200, v)
		}
		return err
	}
	made := func(w http.ResponseWriter, v any, err error) error {
		if err == nil {
			writeJSON(w, 201, v)
		}
		return err
	}
	done := func(w http.ResponseWriter, err error) error {
		if err == nil {
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(204)
		}
		return err
	}
	q := func(r *http.Request, k string) string { return r.URL.Query().Get(k) }
	id := func(r *http.Request) string { return r.PathValue("id") }

	// ---- 일괄 등록 ----
	on("GET /imports", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Batches(r.Context(), uid)
		return ok(w, v, err)
	})
	on("POST /imports", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Name   string  `json:"name"`
			Folder *string `json:"folder"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if in.Folder == nil {
			v, err := s.db.CreateBatch(r.Context(), uid, in.Name, "upload", "")
			return made(w, v, err)
		}
		if _, _, err := s.scores.Folders(r.Context(), *in.Folder, acceptScore); err != nil {
			return err
		}
		v, err := s.db.CreateBatch(r.Context(), uid, in.Name, "nas", *in.Folder)
		if err == nil {
			go s.scanFolder(uid, v.ID, *in.Folder, false)
		}
		return made(w, v, err)
	})
	on("GET /imports/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		b, err := s.db.Batch(r.Context(), uid, id(r))
		if err != nil {
			return err
		}
		items, err := s.db.Items(r.Context(), uid, id(r))
		return ok(w, map[string]any{"batch": b, "items": items}, err)
	})
	on("DELETE /imports/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.DeleteBatch(r.Context(), uid, id(r)))
	})
	on("PATCH /imports/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Instrument string `json:"instrument"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		return done(w, s.db.SetBatchInstrument(r.Context(), uid, id(r), in.Instrument))
	})
	on("POST /imports/{id}/files", s.importUpload)
	on("PATCH /imports/{id}/items", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.ItemPatch
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		return done(w, s.db.PatchItems(r.Context(), uid, id(r), in))
	})
	on("POST /imports/{id}/{action}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var err error
		switch r.PathValue("action") {
		case "start", "resume":
			err = s.db.StartBatch(r.Context(), uid, id(r))
		case "pause":
			err = s.db.PauseBatch(r.Context(), uid, id(r))
		case "retry":
			_, err = s.db.RetryBatch(r.Context(), uid, id(r))
		default:
			err = store.ErrNotFound
		}
		s.poke()
		return done(w, err)
	})
	on("GET /imports/{id}/report.csv", func(w http.ResponseWriter, r *http.Request, uid string) error {
		b, err := s.db.Batch(r.Context(), uid, id(r))
		if err != nil {
			return err
		}
		items, err := s.db.Items(r.Context(), uid, id(r))
		if err != nil {
			return err
		}
		verdict := map[string]string{"new": "신규", "same": "같은 파일", "edition": "판본 후보", "error": "읽기 실패"}
		state := map[string]string{"preview": "고르는 중", "waiting": "대기", "converting": "변환 중", "review": "확인 필요", "ready": "사용 가능", "failed": "실패", "skipped": "건너뜀"}
		rows := [][]string{{"파일", "형식", "크기", "곡 이름", "마디", "판정", "상태", "사유"}}
		for _, i := range items {
			rows = append(rows, []string{store.SafeCell(i.Path), i.Format, strconv.FormatInt(i.Size, 10), store.SafeCell(i.Title), strconv.Itoa(i.Measures), verdict[i.Verdict], state[i.State], store.SafeCell(first(i.Error, i.Reason))})
		}
		return writeCSV(w, b.Name+" 결과.csv", rows)
	})

	// ---- NAS 폴더 ----
	on("GET /score-folders", func(w http.ResponseWriter, r *http.Request, uid string) error {
		names, n, err := s.scores.Folders(r.Context(), q(r, "path"), acceptScore)
		return ok(w, map[string]any{"folders": names, "scores": n}, err)
	})
	on("GET /watches", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Watches(r.Context(), uid)
		return ok(w, v, err)
	})
	on("POST /watches", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Folder  string `json:"folder"`
			Enabled bool   `json:"enabled"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if _, _, err := s.scores.Folders(r.Context(), in.Folder, acceptScore); err != nil {
			return err
		}
		v, err := s.db.SaveWatch(r.Context(), uid, in.Folder, in.Enabled)
		return ok(w, v, err)
	})
	on("DELETE /watches/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.DeleteWatch(r.Context(), uid, id(r)))
	})
	on("POST /watches/scan", func(w http.ResponseWriter, r *http.Request, uid string) error {
		go s.watchOnce(uid)
		return done(w, nil)
	})
	on("GET /sources", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Sources(r.Context(), uid, q(r, "score_id"))
		return ok(w, v, err)
	})

	// ---- 분석, 내보내기, 편곡 ----
	on("GET /facts", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Facts(r.Context(), uid)
		return ok(w, v, err)
	})
	on("GET /versions/{id}/info", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.VersionInfo(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("PUT /scores/{id}/parts", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in json.RawMessage
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&in); err != nil {
			return &store.InputError{Msg: "요청 형식이 올바르지 않습니다"}
		}
		return done(w, s.db.SetParts(r.Context(), uid, id(r), in))
	})
	on("POST /arrangements", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.ArrangeInput
		if err := readBig(w, r, &in, 3*musicxml.MaxXML/2); err != nil {
			return err
		}
		xml, err := musicxml.Normalize([]byte(in.XML))
		if err != nil {
			return &store.InputError{Msg: err.Error()}
		}
		sid, err := s.db.Arrange(r.Context(), uid, in, xml)
		if err != nil {
			return err
		}
		v, err := s.db.Score(r.Context(), uid, sid)
		return made(w, v, err)
	})
	on("GET /arrangements/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Arrangement(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("PUT /arrangements/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.ArrangeInput
		if err := readBig(w, r, &in, 3*musicxml.MaxXML/2); err != nil {
			return err
		}
		xml, err := musicxml.Normalize([]byte(in.XML))
		if err != nil {
			return &store.InputError{Msg: err.Error()}
		}
		if err := s.db.Rearrange(r.Context(), uid, id(r), in, xml); err != nil {
			return err
		}
		v, err := s.db.Score(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("GET /backings", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Backings(r.Context(), uid, q(r, "score_id"))
		return ok(w, v, err)
	})
	on("GET /backings/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Backing(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("POST /backings", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.BackingInput
		if err := readBig(w, r, &in, 1<<20); err != nil {
			return err
		}
		v, err := s.db.AddBacking(r.Context(), uid, in)
		return made(w, v, err)
	})
	on("PATCH /backings/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.BackingInput
		if err := readBig(w, r, &in, 1<<20); err != nil {
			return err
		}
		v, err := s.db.UpdateBacking(r.Context(), uid, id(r), in)
		return ok(w, v, err)
	})
	on("DELETE /backings/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		f, err := s.db.DeleteBacking(r.Context(), uid, id(r))
		if err != nil {
			return err
		}
		if err := s.files.Remove(f); err != nil { // 기록은 이미 지웠다. 남은 파일은 files-check 가 찾는다
			slog.Error("file remove failed", "error", err)
		}
		return done(w, nil)
	})
	on("GET /exports", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Engines(r.Context(), uid, q(r, "score_id"))
		return ok(w, v, err)
	})
	on("POST /exports", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			VersionID string `json:"version_id"`
			Format    string `json:"format"`
			Settings  string `json:"settings"` // 운지 포함 같은 설정 이름. 캐시를 나눈다
			XML       string `json:"xml"`
		}
		if err := readBig(w, r, &in, 3*musicxml.MaxXML/2); err != nil {
			return err
		}
		var xml []byte
		if in.XML != "" {
			xml = []byte(in.XML)
		}
		v, err := s.db.ExportVersion(r.Context(), uid, in.VersionID, in.Format, in.Settings, s.engineName(), xml)
		return made(w, v, err)
	})
	on("POST /songbooks", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Name     string   `json:"name"`
			Versions []string `json:"version_ids"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.Songbook(r.Context(), uid, in.Name, in.Versions, s.engineName())
		return made(w, v, err)
	})
	on("GET /exports/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Engine(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("POST /exports/{id}/retry", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.RetryEngine(r.Context(), uid, id(r)))
	})
	on("DELETE /exports/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.CancelEngine(r.Context(), uid, id(r)))
	})
	on("GET /engine", func(w http.ResponseWriter, r *http.Request, uid string) error {
		queued, running, err := s.db.EngineCounts(r.Context())
		return ok(w, map[string]any{"online": s.engineSeen.Load() > time.Now().Add(-2*time.Minute).UnixMilli(), "engine": s.engineName(), "last_seen": s.engineSeen.Load(), "queued": queued, "running": running, "formats": store.ExportFormats}, err)
	})

	// ---- 운지 사전 ----
	on("GET /fingering/systems", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Systems(r.Context(), uid)
		return ok(w, v, err)
	})
	saveSystem := func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.SystemInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.SaveSystem(r.Context(), uid, id(r), in)
		return ok(w, v, err)
	}
	on("POST /fingering/systems", saveSystem)
	on("PUT /fingering/systems/{id}", saveSystem)
	on("GET /fingering/systems/{id}/symbols", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Meanings(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("PUT /fingering/systems/{id}/symbols", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.Meaning
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		return done(w, s.db.SaveMeaning(r.Context(), uid, id(r), in))
	})
	on("GET /fingering/systems/{id}/symbols.csv", func(w http.ResponseWriter, r *http.Request, uid string) error {
		rows, err := s.db.DictCSV(r.Context(), uid, id(r))
		if err != nil {
			return err
		}
		return writeCSV(w, "내 기호표.csv", rows)
	})
	on("GET /fingering/systems/{id}/chart", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Chart(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("PUT /fingering/systems/{id}/chart", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Rows []store.ChartRow `json:"rows"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.SaveChart(r.Context(), uid, id(r), in.Rows)
		return ok(w, v, err)
	})
	on("GET /fingering/systems/{id}/cases", func(w http.ResponseWriter, r *http.Request, uid string) error {
		midi, _ := strconv.Atoi(q(r, "midi"))
		v, err := s.db.Cases(r.Context(), uid, id(r), q(r, "raw"), midi, 300)
		return ok(w, v, err)
	})
	on("GET /fingering/systems/{id}/evaluation", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Evaluate(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("GET /fingering/groups", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.LineGroups(r.Context(), uid)
		return ok(w, v, err)
	})
	on("POST /fingering/assign", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.AssignInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		n, err := s.db.AssignLines(r.Context(), uid, in)
		return ok(w, map[string]int{"assigned": n}, err)
	})
	on("POST /fingering/rebuild", func(w http.ResponseWriter, r *http.Request, uid string) error {
		n, err := s.db.RebuildDict(r.Context(), uid)
		return ok(w, map[string]int{"cases": n}, err)
	})
	on("GET /fingering/layers/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Layer(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("POST /fingering/preview", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.PreviewInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.PreviewFingers(r.Context(), uid, in)
		return ok(w, v, err)
	})
	conflict := func(w http.ResponseWriter, v *store.FingerResult, err error) error {
		if errors.Is(err, store.ErrConflict) && v != nil && len(v.Conflicts) > 0 {
			writeJSON(w, 409, map[string]any{"error": apiError{"fingering_conflict", "그 사이 다른 화면에서 고친 음이 있어 적용하지 않았습니다."}, "conflicts": v.Conflicts})
			return nil
		}
		return ok(w, v, err)
	}
	on("POST /fingering/apply", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.ApplyInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.ApplyFingers(r.Context(), uid, in)
		return conflict(w, v, err)
	})
	on("POST /fingering/edit", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.EditInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.EditFingers(r.Context(), uid, in)
		return conflict(w, v, err)
	})
	on("POST /fingering/reject", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.RejectInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		return done(w, s.db.Reject(r.Context(), uid, in))
	})
	on("POST /fingering/batches/{id}/undo", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.UndoBatch(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("GET /fingering/history", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.FingerHistory(r.Context(), uid)
		return ok(w, v, err)
	})
	on("GET /fingering/reviews", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.FingerReviews(r.Context(), uid)
		return ok(w, v, err)
	})
	on("GET /fingering/backup", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.BackupDict(r.Context(), uid)
		if err != nil {
			return err
		}
		w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape("해금 운지 사전 "+time.Now().Format("2006-01-02")+".json"))
		return ok(w, v, nil)
	})
	on("POST /fingering/restore", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Backup store.DictBackup `json:"backup"`
			Apply  bool             `json:"apply"`
		}
		if err := readBig(w, r, &in, 64<<20); err != nil {
			return err
		}
		v, err := s.db.RestoreDict(r.Context(), uid, &in.Backup, in.Apply)
		return ok(w, v, err)
	})

	// ---- 공연 순서와 필기 ----
	on("GET /setlists", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Setlists(r.Context(), uid)
		return ok(w, v, err)
	})
	saveSet := func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.Setlist
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.SaveSetlist(r.Context(), uid, id(r), in)
		return ok(w, v, err)
	}
	on("POST /setlists", saveSet)
	on("PUT /setlists/{id}", saveSet)
	on("DELETE /setlists/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.DeleteSetlist(r.Context(), uid, id(r)))
	})
	on("GET /scores/{id}/ink", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Inks(r.Context(), uid, id(r))
		return ok(w, v, err)
	})
	on("PUT /scores/{id}/ink", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.Ink
		if err := readBig(w, r, &in, 2<<20); err != nil {
			return err
		}
		v, err := s.db.SaveInk(r.Context(), uid, id(r), in)
		return ok(w, map[string]int{"version": v}, err)
	})
}

func first(list ...string) string {
	for _, s := range list {
		if s != "" {
			return s
		}
	}
	return ""
}

func writeCSV(w http.ResponseWriter, name string, rows [][]string) error {
	h := w.Header()
	h.Set("Content-Type", "text/csv; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
	io.WriteString(w, "\ufeff") // 엑셀이 한글을 바로 읽는다
	return csv.NewWriter(w).WriteAll(rows)
}

func acceptScore(name string) bool { return store.ScoreFormat(name) != "" }

// ---- 등록할 파일 받기 ----

// importUpload 는 파일 하나나 ZIP 하나를 묶음에 넣는다. 읽지 못한 파일도 이유와 함께 목록에 남긴다.
func (s *Server) importUpload(w http.ResponseWriter, r *http.Request, uid string) error {
	batch, name := r.PathValue("id"), r.URL.Query().Get("path")
	if name == "" || len(name) > 1000 {
		return &store.InputError{Msg: "파일 이름이 필요합니다"}
	}
	if _, err := s.db.Batch(r.Context(), uid, batch); err != nil {
		return err
	}
	isZip := strings.EqualFold(path.Ext(name), ".zip")
	limit := int64(maxScoreFile)
	if isZip {
		limit = maxZipUpload
	}
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(30 * time.Minute))
	if !isZip {
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
		if err != nil {
			return files.ErrTooLarge
		}
		it, err := s.takeFile(r.Context(), uid, batch, name, body, 0)
		if err != nil {
			return err
		}
		writeJSON(w, 201, []*store.Item{it})
		return nil
	}
	// ZIP 은 메모리에 다 올리지 않고 임시 파일로 받아 하나씩 꺼낸다
	tmp, err := s.files.Temp()
	if err != nil {
		return err
	}
	defer tmp.Close()
	size, err := io.Copy(tmp, http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		return files.ErrTooLarge
	}
	z, err := zip.NewReader(tmp, size)
	if err != nil {
		return &store.InputError{Msg: "ZIP 파일을 열 수 없습니다"}
	}
	if len(z.File) > maxZipFiles*2 {
		return &store.InputError{Msg: "ZIP 안의 파일이 너무 많습니다"}
	}
	out, total := []*store.Item{}, int64(0)
	for _, e := range z.File {
		n := strings.ReplaceAll(e.Name, `\`, "/")
		if e.NonUTF8 { // 한글 윈도우에서 묶은 ZIP
			if k, err := korean.EUCKR.NewDecoder().String(n); err == nil {
				n = k
			}
		}
		if e.FileInfo().IsDir() || strings.HasPrefix(path.Base(n), ".") || strings.HasPrefix(n, "__MACOSX/") || !acceptScore(n) {
			continue
		}
		if strings.Contains(n, "..") || path.IsAbs(n) {
			return &store.InputError{Msg: "ZIP 안의 경로가 올바르지 않습니다"}
		}
		if len(out) >= maxZipFiles {
			return &store.InputError{Msg: fmt.Sprintf("한 번에 %d개까지 넣을 수 있습니다", maxZipFiles)}
		}
		var body []byte
		f, err := e.Open()
		if err == nil {
			body, err = io.ReadAll(io.LimitReader(f, maxScoreFile+1)) // 머리말의 크기는 믿지 않는다
			f.Close()
		}
		if err != nil || len(body) > maxScoreFile {
			it, err := s.db.AddItem(r.Context(), uid, batch, store.NewItem{Path: n, Format: store.ScoreFormat(n), Err: "압축을 풀지 못했습니다"})
			if err != nil {
				return err
			}
			out = append(out, it)
			continue
		}
		if total += int64(len(body)); total > maxZipContent {
			return &store.InputError{Msg: "압축을 푼 크기가 너무 큽니다"}
		}
		it, err := s.takeFile(r.Context(), uid, batch, n, body, e.Modified.UnixMilli())
		if err != nil {
			return err
		}
		out = append(out, it)
	}
	if len(out) == 0 {
		return &store.InputError{Msg: "ZIP 안에 악보 파일이 없습니다"}
	}
	writeJSON(w, 201, out)
	return nil
}

var scoreMime = map[string]string{"mscz": "application/x-musescore", "mscx": "application/x-musescore+xml", "musicxml": "application/vnd.recordare.musicxml+xml", "mxl": "application/vnd.recordare.musicxml", "pdf": "application/pdf", "jpg": "image/jpeg", "png": "image/png", "mid": "audio/midi"}

// takeFile 은 파일 하나를 읽어 보고 판정해 묶음에 넣는다. 이미 있는 내용이면 다시 저장하지 않는다.
func (s *Server) takeFile(ctx context.Context, uid, batch, name string, body []byte, mtime int64) (*store.Item, error) {
	in := store.NewItem{Path: name, Format: store.ScoreFormat(name), Size: int64(len(body)), Mtime: mtime, SHA256: files.Sum(body)}
	var err error
	if in.Format == "" {
		in.Err = "지원하지 않는 형식입니다"
	} else if in.Peek, err = store.Peek(in.Format, body); err != nil {
		in.Err = err.Error()
	}
	it, err := s.db.AddItem(ctx, uid, batch, in)
	if err != nil || it.State != "preview" {
		return it, err
	}
	f, err := s.saveBytes(ctx, uid, "score", path.Base(name), scoreMime[in.Format], bytes.NewReader(body), maxScoreFile)
	if err != nil {
		s.db.DropItem(ctx, it.ID)
		return nil, err
	}
	it.FileID = &f.ID
	return it, s.db.SetItemFile(ctx, it.ID, f.ID)
}

func (s *Server) saveBytes(ctx context.Context, uid, kind, name, mime string, r io.Reader, max int64) (*store.FileRow, error) {
	used, err := s.db.FilesUsed(ctx)
	if err != nil {
		return nil, err
	}
	fid, err := s.db.BeginFile(ctx, uid, kind, name, mime)
	if err != nil {
		return nil, err
	}
	size, sum, err := s.files.Save(ctx, fid, r, max, used)
	if err != nil {
		s.db.DropFile(s.bg, fid)
		return nil, err
	}
	return s.db.FinishFile(ctx, fid, size, sum)
}

// ---- 뒤에서 하는 일 ----

// runImports 는 시작한 묶음을 파일 하나씩 등록한다. 서버가 꺼졌다 켜지면 남은 파일부터 이어서 한다.
func (s *Server) runImports() {
	watch := time.NewTicker(10 * time.Minute)
	defer watch.Stop()
	for {
		busy := s.importOne()
		if busy {
			continue
		}
		select {
		case <-s.bg.Done():
			return
		case <-watch.C:
			go s.watchOnce("")
		case <-s.wake:
		case <-time.After(3 * time.Second):
		}
	}
}

func (s *Server) importOne() bool {
	uid, it, err := s.db.NextItem(s.bg)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			err = s.db.SettleBatches(s.bg)
		}
		if err != nil && s.bg.Err() == nil {
			slog.Error("import failed", "error", err)
		}
		return false
	}
	body, err := s.readFile(it.FileID)
	if err == nil {
		err = s.db.Register(s.bg, uid, it, body)
	}
	if s.bg.Err() != nil {
		return false
	}
	if errors.Is(err, files.ErrOffline) || errors.Is(err, files.ErrFull) {
		s.db.SetBatch(s.bg, it.BatchID, "paused", "개인 파일 저장소를 쓸 수 없어 멈췄습니다. 연결과 남은 공간을 확인한 뒤 이어서 진행해 주세요")
		return false
	}
	if err != nil {
		msg := "등록하지 못했습니다"
		var in *store.InputError
		if errors.As(err, &in) {
			msg = in.Msg
		} else {
			slog.Error("register failed", "item", it.ID, "error", err)
		}
		if err := s.db.FailItem(s.bg, it.ID, msg); err != nil {
			return false
		}
	}
	return true
}

func (s *Server) readFile(fid *string) ([]byte, error) {
	if fid == nil {
		return nil, &store.InputError{Msg: "저장해 둔 파일이 정리되었습니다. 다시 올려 주세요"}
	}
	f, err := s.files.Open(*fid)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, maxScoreFile+1))
}

func nasMessage(err error) string {
	var se *media.StorageError
	if errors.As(err, &se) {
		return storageMessages[se.State]
	}
	if errors.Is(err, media.ErrFileMissing) {
		return "폴더를 찾을 수 없습니다."
	}
	return "NAS 를 읽는 중 오류가 났습니다."
}

// scanFolder 는 NAS 폴더를 훑어 새로 생겼거나 바뀐 파일을 묶음에 넣는다. 끝까지 훑었을 때만 사라진 파일을 표시한다.
func (s *Server) scanFolder(uid, batch, folder string, auto bool) (added int, err error) {
	s.scanning.Lock()
	defer s.scanning.Unlock()
	fail := func(err error) (int, error) {
		s.db.SetBatch(s.bg, batch, "failed", nasMessage(err))
		return added, err
	}
	list, err := s.scores.ScanScores(s.bg, folder, acceptScore)
	if err != nil {
		return fail(err)
	}
	old, err := s.db.NASSources(s.bg, uid, folder)
	if err != nil {
		return fail(err)
	}
	seen := map[string]bool{}
	for _, f := range list {
		seen[f.Path] = true
		if o := old[f.Path]; o != nil && o.Size == f.Size && o.Mtime == f.MtimeMS && o.ScoreID != nil {
			if auto {
				continue // 자동 감시는 바뀐 것만 본다
			}
		}
		body, err := s.scores.ReadScore(s.bg, f.Path)
		if err != nil {
			var se *media.StorageError
			if errors.As(err, &se) {
				return fail(err) // 연결이 끊긴 것이지 파일이 없어진 것이 아니다
			}
			if _, err := s.db.AddItem(s.bg, uid, batch, store.NewItem{Path: f.Path, Format: store.ScoreFormat(f.Path), Size: f.Size, Mtime: f.MtimeMS, Err: "파일을 읽지 못했습니다"}); err != nil {
				return fail(err)
			}
			continue
		}
		it, err := s.takeFile(s.bg, uid, batch, f.Path, body, f.MtimeMS)
		if err != nil {
			return fail(err)
		}
		if it.State == "preview" {
			added++
		}
	}
	missing, moved, err := s.db.SettleSources(s.bg, uid, folder, seen)
	if err != nil {
		return fail(err)
	}
	msg := ""
	if missing > 0 {
		msg += fmt.Sprintf("전에 등록한 원본 %d개가 보이지 않습니다. 악보는 그대로 있습니다. ", missing)
	}
	if moved > 0 {
		msg += fmt.Sprintf("이름이나 자리가 바뀐 원본 %d개를 다시 이었습니다.", moved)
	}
	return added, s.db.SetBatch(s.bg, batch, "preview", strings.TrimSpace(msg))
}

// watchOnce 는 감시하는 폴더를 훑고 새 파일이 있으면 바로 등록한다.
func (s *Server) watchOnce(uid string) {
	list, err := s.db.Watches(s.bg, uid)
	if err != nil {
		return
	}
	for _, w := range list {
		if !w.Enabled {
			continue
		}
		b, err := s.db.CreateBatch(s.bg, w.UserID, "자동 감시 "+first(strings.Trim(w.Folder, "/."), "전체 폴더"), "watch", w.Folder)
		if err != nil {
			return
		}
		n, err := s.scanFolder(w.UserID, b.ID, w.Folder, true)
		msg := fmt.Sprintf("새 파일 %d개", n)
		switch {
		case err != nil:
			msg = nasMessage(err)
			s.db.DeleteBatch(s.bg, w.UserID, b.ID)
		case n == 0:
			if v, e := s.db.Batch(s.bg, w.UserID, b.ID); e == nil && v.Message != "" {
				msg = v.Message
			}
			s.db.DeleteBatch(s.bg, w.UserID, b.ID)
		default:
			s.db.StartBatch(s.bg, w.UserID, b.ID)
			s.poke()
		}
		s.db.WatchScanned(s.bg, w.ID, msg)
	}
}

// ---- 변환기 ----

func (s *Server) engineRoutes(on func(string, func(http.ResponseWriter, *http.Request, string) error)) {
	id := func(r *http.Request) string { return r.PathValue("id") }
	on("POST /engine/claim", func(w http.ResponseWriter, r *http.Request, worker string) error {
		var in struct {
			Engine string `json:"engine"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if in.Engine == "" || len(in.Engine) > 100 {
			return &store.InputError{Msg: "변환기 버전이 필요합니다"}
		}
		s.engine.Store(in.Engine)
		s.engineSeen.Store(time.Now().UnixMilli())
		if s.files.Room() != nil { // 저장할 곳이 없으면 일을 주지 않고 기다린다
			w.WriteHeader(204)
			return nil
		}
		c, err := s.db.ClaimEngine(r.Context(), worker, in.Engine)
		if errors.Is(err, store.ErrNotFound) {
			w.WriteHeader(204)
			return nil
		}
		if err != nil {
			return err
		}
		writeJSON(w, 200, c)
		return nil
	})
	on("GET /engine/{id}/input/{n}", func(w http.ResponseWriter, r *http.Request, worker string) error {
		n, _ := strconv.Atoi(r.PathValue("n"))
		fid, body, err := s.db.EngineSource(r.Context(), worker, id(r), n)
		if err != nil {
			return err
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		if fid == "" {
			_, err = w.Write(body)
			return err
		}
		f, err := s.files.Open(fid)
		if err != nil {
			return err
		}
		defer f.Close()
		_, err = io.Copy(w, f)
		return err
	})
	on("POST /engine/{id}/beat", func(w http.ResponseWriter, r *http.Request, worker string) error {
		var in struct {
			Message string `json:"message"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		s.engineSeen.Store(time.Now().UnixMilli())
		keep, err := s.db.BeatEngine(r.Context(), worker, id(r), in.Message)
		if err != nil {
			return err
		}
		writeJSON(w, 200, map[string]bool{"continue": keep})
		return nil
	})
	on("POST /engine/{id}/fail", func(w http.ResponseWriter, r *http.Request, worker string) error {
		var in struct {
			Message string `json:"message"`
			Log     string `json:"log"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if len(in.Message) > 500 {
			in.Message = in.Message[:500]
		}
		if err := s.db.FailEngine(r.Context(), worker, id(r), in.Message, in.Log); err != nil {
			return err
		}
		w.WriteHeader(204)
		return nil
	})
	// 결과는 여러 조각으로 온다: out(만든 파일), reopen(MSCZ 를 다시 연 MusicXML), log
	on("PUT /engine/{id}/result", func(w http.ResponseWriter, r *http.Request, worker string) error {
		http.NewResponseController(w).SetReadDeadline(time.Now().Add(10 * time.Minute))
		if err := r.ParseMultipartForm(32 << 20); err != nil {
			return &store.InputError{Msg: "결과 형식이 올바르지 않습니다"}
		}
		defer r.MultipartForm.RemoveAll()
		part := func(k string, max int64) ([]byte, error) {
			f, _, err := r.FormFile(k)
			if err != nil {
				return nil, nil
			}
			defer f.Close()
			b, err := io.ReadAll(io.LimitReader(f, max+1))
			if int64(len(b)) > max {
				err = files.ErrTooLarge
			}
			return b, err
		}
		uid, j, err := s.db.EngineOwner(r.Context(), worker, id(r))
		if err != nil {
			return err
		}
		log := r.FormValue("log")
		if j.Kind == "import" {
			xml, err := part("out", musicxml.MaxXML)
			if err == nil {
				xml, err = musicxml.Normalize(xml)
			}
			if err != nil {
				return s.db.FailEngine(r.Context(), worker, id(r), "변환한 악보를 읽지 못했습니다", log)
			}
			fid, _, err := s.db.EngineSource(r.Context(), worker, id(r), 0)
			if err != nil {
				return err
			}
			orig, err := s.readFile(&fid)
			if err != nil {
				return err
			}
			if err := s.db.FinishImport(r.Context(), worker, id(r), xml, orig, log); err != nil {
				return err
			}
			s.poke()
			w.WriteHeader(204)
			return nil
		}
		reopen, err := part("reopen", musicxml.MaxXML)
		if err != nil {
			return err
		}
		f, h, err := r.FormFile("out")
		if err != nil {
			return s.db.FailEngine(r.Context(), worker, id(r), "만든 파일을 받지 못했습니다", log)
		}
		defer f.Close()
		name, mime := j.Name, store.ExportFormats[j.Format]
		if path.Ext(h.Filename) == ".zip" { // 여러 쪽 그림은 묶어서 온다
			name, mime = strings.TrimSuffix(name, path.Ext(name))+".zip", "application/zip"
		}
		// 다시 만들 수 있는 파일이라 백업하지 않는 종류로 둔다
		row, err := s.saveBytes(r.Context(), uid, "omr", name, mime, f, maxRecording)
		if err != nil {
			return err
		}
		if err := s.db.FinishExport(r.Context(), worker, id(r), row.ID, reopen, log); err != nil {
			return err
		}
		w.WriteHeader(204)
		return nil
	})
}
