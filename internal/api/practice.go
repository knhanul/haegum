package api

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/knhanul/haegum/internal/files"
	"github.com/knhanul/haegum/internal/musicxml"
	"github.com/knhanul/haegum/internal/store"
)

const (
	maxScoreFile = 100 << 20
	maxRecording = 200 << 20
	maxOMRPage   = 30 << 20
)

// practiceRoutes 는 곡, 개인 악보, 연습 기록, 녹음, 변환 작업이다. 모두 세션의 사용자 ID 로만 찾는다.
func (s *Server) practiceRoutes(on func(string, handler)) {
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
	trashed := func(r *http.Request) bool { return q(r, "trashed") == "1" }
	limit := func(r *http.Request, def int) int {
		if n, err := strconv.Atoi(q(r, "limit")); err == nil && n > 0 && n <= 2000 {
			return n
		}
		return def
	}

	on("GET /pieces", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Pieces(r.Context(), uid, trashed(r))
		return ok(w, v, err)
	})
	on("POST /pieces", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.PieceInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		id, err := s.db.CreatePiece(r.Context(), uid, in)
		if err != nil {
			return err
		}
		v, err := s.db.Piece(r.Context(), uid, id)
		return made(w, v, err)
	})
	on("GET /pieces/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Piece(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("PATCH /pieces/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.PieceInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		return done(w, s.db.UpdatePiece(r.Context(), uid, r.PathValue("id"), in))
	})
	for path, fn := range map[string]func(*http.Request, string, bool) error{
		"/pieces/{id}": func(r *http.Request, uid string, t bool) error {
			return s.db.TrashPiece(r.Context(), uid, r.PathValue("id"), t)
		},
		"/scores/{id}": func(r *http.Request, uid string, t bool) error {
			return s.db.TrashScore(r.Context(), uid, r.PathValue("id"), t)
		},
		"/docs/{id}": func(r *http.Request, uid string, t bool) error {
			return s.db.TrashDoc(r.Context(), uid, r.PathValue("id"), t)
		},
		"/recordings/{id}": func(r *http.Request, uid string, t bool) error {
			return s.db.TrashRecording(r.Context(), uid, r.PathValue("id"), t)
		},
	} {
		on("DELETE "+path, func(w http.ResponseWriter, r *http.Request, uid string) error { return done(w, fn(r, uid, true)) })
		on("POST "+path+"/restore", func(w http.ResponseWriter, r *http.Request, uid string) error { return done(w, fn(r, uid, false)) })
	}
	on("DELETE /trash/{kind}/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		list, err := s.db.Purge(r.Context(), uid, r.PathValue("kind"), r.PathValue("id"))
		if err != nil {
			return err
		}
		for _, id := range list {
			if err := s.files.Remove(id); err != nil { // 기록은 이미 지웠다. 남은 파일은 files-check 가 찾는다
				slog.Error("file remove failed", "error", err)
			}
		}
		return done(w, nil)
	})

	on("POST /scores", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.ScoreInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		id, err := s.createScore(r, uid, in)
		if err != nil {
			return err
		}
		v, err := s.db.Score(r.Context(), uid, id)
		return made(w, v, err)
	})
	on("GET /scores/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Score(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("PATCH /scores/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.ScoreInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if err := s.db.UpdateScore(r.Context(), uid, r.PathValue("id"), in); err != nil {
			return err
		}
		v, err := s.db.Score(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("POST /scores/{id}/split", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Title   string   `json:"title"`
			FileIDs []string `json:"file_ids"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		id, err := s.db.SplitScore(r.Context(), uid, r.PathValue("id"), in.Title, in.FileIDs)
		return made(w, map[string]string{"piece_id": id}, err)
	})
	on("GET /scores/{id}/versions", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Versions(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("POST /scores/{id}/versions", s.addVersion)
	on("PATCH /versions/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Current  *bool   `json:"current"`
			Reviewed *bool   `json:"reviewed"`
			Label    *string `json:"label"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.SetVersion(r.Context(), uid, r.PathValue("id"), in.Current, in.Reviewed, in.Label)
		return ok(w, v, err)
	})
	on("GET /versions/{id}/xml", func(w http.ResponseWriter, r *http.Request, uid string) error {
		b, err := s.db.VersionXML(r.Context(), uid, r.PathValue("id"))
		if err != nil {
			return err
		}
		h := w.Header()
		h.Set("Content-Type", "application/vnd.recordare.musicxml+xml; charset=utf-8")
		h.Set("Cache-Control", "private, no-store")
		if name := q(r, "download"); name != "" {
			h.Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
		}
		w.Write(b)
		return nil
	})
	on("GET /scores/{id}/annotations", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Annotations(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("PUT /scores/{id}/annotations", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Put    []store.Annotation `json:"put"`
			Delete []string           `json:"delete"`
		}
		if err := readBig(w, r, &in, 4<<20); err != nil {
			return err
		}
		return done(w, s.db.SaveAnnotations(r.Context(), uid, r.PathValue("id"), in.Put, in.Delete))
	})

	on("GET /lessons/{id}/links", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.LessonLinks(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	saveLink := func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.LinkInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		id, err := s.db.SaveLink(r.Context(), uid, r.PathValue("id"), in)
		return ok(w, map[string]string{"id": id}, err)
	}
	on("GET /clips", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Clips(r.Context(), uid)
		return ok(w, v, err)
	})
	on("POST /links", saveLink)
	on("PUT /links/{id}", saveLink)
	on("DELETE /links/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.DeleteLink(r.Context(), uid, r.PathValue("id")))
	})

	// 강의별 악보 한꺼번에 넣기. apply 가 없으면 결과만 미리 보여 준다
	on("POST /lesson-scores/import", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			CourseID string               `json:"course_id"`
			Files    []store.LessonFile   `json:"files"`
			Choices  []store.LessonChoice `json:"choices"`
			Apply    bool                 `json:"apply"`
		}
		if err := readBig(w, r, &in, 96<<20); err != nil {
			return err
		}
		v, err := s.db.ImportLessonScores(r.Context(), uid, in.CourseID, in.Files, in.Choices, in.Apply)
		return ok(w, map[string]any{"applied": in.Apply && err == nil, "rows": v}, err)
	})

	on("POST /files", s.upload)
	on("GET /files/{id}/content", s.download)
	on("POST /files/{id}/relink", s.relink)

	on("GET /docs", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Docs(r.Context(), uid, q(r, "kind"), q(r, "piece_id"), q(r, "score_id"), trashed(r))
		return ok(w, v, err)
	})
	on("POST /docs", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.DocInput
		if err := readBig(w, r, &in, 2<<20); err != nil {
			return err
		}
		v, err := s.db.CreateDoc(r.Context(), uid, in)
		return made(w, v, err)
	})
	on("GET /docs/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Doc(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("PUT /docs/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.DocInput
		if err := readBig(w, r, &in, 2<<20); err != nil {
			return err
		}
		v, err := s.db.UpdateDoc(r.Context(), uid, r.PathValue("id"), in)
		if errors.Is(err, store.ErrConflict) {
			cur, err := s.db.Doc(r.Context(), uid, r.PathValue("id"))
			if err != nil {
				return err
			}
			writeJSON(w, 409, map[string]any{"error": apiError{"version_conflict", "다른 화면에서 먼저 저장했습니다."}, "current": cur})
			return nil
		}
		return ok(w, v, err)
	})
	on("GET /docs/{id}/history", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.DocHistory(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})

	on("PUT /practice/sessions/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.SessionInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.SavePractice(r.Context(), uid, r.PathValue("id"), in)
		return ok(w, v, err)
	})
	on("GET /practice/sessions", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.PracticeSessions(r.Context(), uid, q(r, "piece_id"), limit(r, 100))
		return ok(w, v, err)
	})
	on("GET /practice/stats", func(w http.ResponseWriter, r *http.Request, uid string) error {
		from, e1 := strconv.ParseInt(q(r, "from"), 10, 64)
		to, e2 := strconv.ParseInt(q(r, "to"), 10, 64)
		if e1 != nil || e2 != nil || to <= from {
			return &store.InputError{Msg: "기간이 올바르지 않습니다"}
		}
		v, err := s.db.PracticeStats(r.Context(), uid, from, to)
		return ok(w, v, err)
	})
	on("POST /practice/pitch", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.PitchResult
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		id, err := s.db.AddPitchResult(r.Context(), uid, in)
		return made(w, map[string]string{"id": id}, err)
	})
	on("GET /practice/pitch", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.PitchResults(r.Context(), uid, q(r, "piece_id"), limit(r, 50))
		return ok(w, v, err)
	})

	on("GET /recordings", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Recordings(r.Context(), uid, q(r, "piece_id"), trashed(r))
		return ok(w, v, err)
	})
	on("GET /recordings/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Recording(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("POST /recordings", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.RecordingInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.AddRecording(r.Context(), uid, in)
		return made(w, v, err)
	})
	on("PATCH /recordings/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.RecordingInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.UpdateRecording(r.Context(), uid, r.PathValue("id"), in)
		return ok(w, v, err)
	})

	on("GET /conversions", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Jobs(r.Context(), uid)
		return ok(w, v, err)
	})
	on("GET /conversions/status", func(w http.ResponseWriter, r *http.Request, uid string) error {
		queued, running, err := s.db.QueueCounts(r.Context())
		return ok(w, map[string]any{"enabled": s.cfg.WorkerToken != "", "online": s.workerSeen.Load() > time.Now().Add(-2*time.Minute).UnixMilli(), "last_seen": s.workerSeen.Load(), "queued": queued, "running": running}, err)
	})
	on("GET /conversions/find", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.FindJob(r.Context(), uid, q(r, "score_id"), q(r, "key"))
		return ok(w, v, err)
	})
	on("POST /conversions", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.JobInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, created, err := s.db.CreateJob(r.Context(), uid, in)
		if err == nil && !created {
			return ok(w, v, nil)
		}
		return made(w, v, err)
	})
	on("GET /conversions/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		if err := s.db.ExpireJobs(r.Context()); err != nil {
			return err
		}
		v, err := s.db.Job(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("POST /conversions/{id}/cancel", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.CancelJob(r.Context(), uid, r.PathValue("id")))
	})
	on("POST /conversions/{id}/retry", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.RetryJob(r.Context(), uid, r.PathValue("id")))
	})
}

func readBig(w http.ResponseWriter, r *http.Request, v any, max int64) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, max))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil || dec.More() {
		return &store.InputError{Msg: "요청 형식이 올바르지 않거나 너무 큽니다"}
	}
	return nil
}

// createScore 는 MusicXML 이면 첫 판까지 만든다. 악보를 읽지 못하면 아무것도 남기지 않는다.
func (s *Server) createScore(r *http.Request, uid string, in store.ScoreInput) (string, error) {
	var xml []byte
	if in.Format == "musicxml" {
		if len(in.Files) != 1 {
			return "", &store.InputError{Msg: "MusicXML 은 한 번에 한 파일씩 등록해 주세요"}
		}
		f, err := s.db.File(r.Context(), uid, in.Files[0].FileID)
		if err != nil {
			return "", err
		}
		h, err := s.files.Open(f.ID)
		if err != nil {
			return "", err
		}
		defer h.Close()
		raw, err := io.ReadAll(io.LimitReader(h, maxScoreFile))
		if err != nil {
			return "", err
		}
		if raw, err = musicxml.Extract(raw); err == nil {
			xml, err = musicxml.Normalize(raw)
		}
		if err != nil {
			return "", &store.InputError{Msg: err.Error()}
		}
	}
	id, err := s.db.CreateScore(r.Context(), uid, in)
	if err == nil && xml != nil {
		_, err = s.db.AddVersion(r.Context(), uid, id, store.VersionInput{XML: xml, Origin: "import", Label: "가져온 원본", Reviewed: true, Current: true})
	}
	return id, err
}

func (s *Server) addVersion(w http.ResponseWriter, r *http.Request, uid string) error {
	var in struct {
		XML      string  `json:"xml"`
		ParentID *string `json:"parent_id"`
		Origin   string  `json:"origin"`
		Label    string  `json:"label"`
		Reviewed bool    `json:"reviewed"`
	}
	if err := readBig(w, r, &in, 3*musicxml.MaxXML/2); err != nil {
		return err
	}
	if in.Origin != "edit" && in.Origin != "restore" && in.Origin != "midi" && in.Origin != "import" {
		return &store.InputError{Msg: "판의 출처가 올바르지 않습니다"}
	}
	xml, err := musicxml.Normalize([]byte(in.XML))
	if err != nil {
		return &store.InputError{Msg: err.Error()}
	}
	v, err := s.db.AddVersion(r.Context(), uid, r.PathValue("id"), store.VersionInput{XML: xml, ParentID: in.ParentID, Origin: in.Origin, Label: in.Label, Reviewed: in.Reviewed, Current: true})
	conflict := errors.Is(err, store.ErrConflict)
	if err != nil && !conflict {
		return err
	}
	// 겹쳐도 새 판은 저장돼 있다. 어느 판을 쓸지만 화면에서 고른다
	writeJSON(w, 201, map[string]any{"version": v, "conflict": conflict})
	return nil
}

// ---- 파일 ----

// sniff 는 이름이 아니라 내용으로 형식을 정한다. 받지 않는 형식은 빈 문자열이다.
func sniff(kind string, b []byte) string {
	has := func(off int, s string) bool { return len(b) >= off+len(s) && string(b[off:off+len(s)]) == s }
	if kind == "recording" || kind == "sample" {
		switch {
		case has(0, "\x1aE\xdf\xa3"):
			return "audio/webm"
		case has(0, "OggS"):
			return "audio/ogg"
		case has(4, "ftyp"):
			return "audio/mp4"
		case has(0, "RIFF") && has(8, "WAVE"):
			return "audio/wav"
		case has(0, "ID3"), len(b) > 1 && b[0] == 0xff && b[1]&0xe0 == 0xe0:
			return "audio/mpeg"
		}
		return ""
	}
	switch {
	case has(0, "\x89PNG\r\n\x1a\n"):
		return "image/png"
	case has(0, "\xff\xd8\xff"):
		return "image/jpeg"
	case kind == "omr":
		return ""
	case has(0, "%PDF-"):
		return "application/pdf"
	case has(0, "MThd"):
		return "audio/midi"
	case musicxml.IsZip(b):
		return "application/vnd.recordare.musicxml"
	}
	if t := strings.ToLower(string(b)); strings.HasPrefix(strings.TrimLeft(t, "\ufeff \r\n\t"), "<") && !strings.Contains(t, "<html") && !strings.Contains(t, "<svg") {
		return "application/vnd.recordare.musicxml+xml"
	}
	return ""
}

var kindLimit = map[string]int64{"score": maxScoreFile, "recording": maxRecording, "omr": maxOMRPage, "sample": 5 << 20}

func (s *Server) upload(w http.ResponseWriter, r *http.Request, uid string) error {
	kind, name := r.URL.Query().Get("kind"), r.URL.Query().Get("name")
	max, okKind := kindLimit[kind]
	if !okKind {
		return &store.InputError{Msg: "파일 종류가 올바르지 않습니다"}
	}
	f, err := s.receive(w, r, uid, kind, name, max)
	if err != nil {
		return err
	}
	writeJSON(w, 201, f)
	return nil
}

func (s *Server) receive(w http.ResponseWriter, r *http.Request, uid, kind, name string, max int64) (*store.FileRow, error) {
	if r.ContentLength > max {
		return nil, files.ErrTooLarge
	}
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(30 * time.Minute))
	head := make([]byte, 512)
	n, err := io.ReadFull(r.Body, head)
	if err != nil && err != io.ErrUnexpectedEOF {
		return nil, &store.InputError{Msg: "빈 파일은 올릴 수 없습니다"}
	}
	mime := sniff(kind, head[:n])
	if r.URL.Query().Get("video") == "1" && (mime == "audio/webm" || mime == "audio/mp4") {
		mime = "video" + mime[len("audio"):] // 담는 그릇이 같아 앞머리만으로는 영상인지 알 수 없다
	}
	if mime == "" {
		if n > 12 && string(head[4:8]) == "ftyp" {
			return nil, &store.InputError{Msg: "HEIC 사진은 열 수 없습니다. JPG 로 바꾸어 올려 주세요"}
		}
		return nil, &store.InputError{Msg: "지원하지 않는 파일입니다"}
	}
	used, err := s.db.FilesUsed(r.Context())
	if err != nil {
		return nil, err
	}
	if err := s.files.Ready(); err != nil {
		return nil, err
	}
	id, err := s.db.BeginFile(r.Context(), uid, kind, name, mime)
	if err != nil {
		return nil, err
	}
	size, sum, err := s.files.Save(r.Context(), id, io.MultiReader(strings.NewReader(string(head[:n])), r.Body), max, used)
	if err != nil {
		s.db.DropFile(s.bg, id)
		return nil, err
	}
	// 여기서 멈추면 pending 으로 남고 다음 정리 때 파일과 함께 지운다
	return s.db.FinishFile(r.Context(), id, size, sum)
}

func (s *Server) download(w http.ResponseWriter, r *http.Request, uid string) error {
	f, err := s.db.File(r.Context(), uid, r.PathValue("id"))
	if err != nil {
		return err
	}
	h, err := s.files.Open(f.ID)
	if errors.Is(err, files.ErrMissing) {
		s.db.SetFileState(r.Context(), f.ID, "missing")
	}
	if err != nil {
		return err
	}
	defer h.Close()
	hd := w.Header()
	hd.Set("Content-Type", f.Mime)
	disp := "inline"
	if r.URL.Query().Get("download") == "1" || !strings.HasPrefix(f.Mime, "image/") && !strings.HasPrefix(f.Mime, "audio/") && !strings.HasPrefix(f.Mime, "video/") && f.Mime != "application/pdf" {
		disp = "attachment"
	}
	hd.Set("Content-Disposition", disp+"; filename*=UTF-8''"+url.PathEscape(f.Name))
	hd.Set("Cache-Control", "private, no-store")
	hd.Set("Etag", fmt.Sprintf(`"%s"`, f.SHA256))
	http.ServeContent(w, r, "", time.UnixMilli(f.CreatedAt), h)
	return nil
}

// relink 는 없어진 원본을 같은 파일로 되살린다.
func (s *Server) relink(w http.ResponseWriter, r *http.Request, uid string) error {
	old, err := s.db.File(r.Context(), uid, r.PathValue("id"))
	if err != nil {
		return err
	}
	f, err := s.receive(w, r, uid, old.Kind, old.Name, kindLimit[old.Kind])
	if err != nil {
		return err
	}
	err = s.db.ReplaceFile(r.Context(), uid, old.ID, f.SHA256)
	if err == nil {
		err = s.files.Adopt(f.ID, old.ID)
	} else {
		s.files.Remove(f.ID)
	}
	s.db.DropFile(s.bg, f.ID)
	if err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

// Sweep 은 쓰다 만 파일과 쓰지 않는 파일을 치운다.
func (s *Server) sweep() {
	list, err := s.db.StaleFiles(s.bg)
	if err != nil {
		slog.Error("sweep failed", "error", err)
		return
	}
	for _, id := range list {
		if err := s.files.Remove(id); err != nil {
			return // 저장소가 끊겼으면 다음에 한다
		}
		if err := s.db.DropFile(s.bg, id); err != nil {
			slog.Error("sweep failed", "error", err)
		}
	}
}

// ---- 악보 인식기 ----

type workerState struct{ workerSeen atomic.Int64 }

// workerRoutes 는 로그인 대신 열쇠로 들어오는 인식기 전용 경로다. 맡은 작업의 그림만 읽고 결과만 쓴다.
func (s *Server) workerRoutes(m *http.ServeMux) {
	on := func(pattern string, fn func(w http.ResponseWriter, r *http.Request, worker string) error) {
		method, path, _ := strings.Cut(pattern, " ")
		m.HandleFunc(method+" /api/v1/worker"+path, func(w http.ResponseWriter, r *http.Request) {
			got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			name := r.Header.Get("X-Worker")
			if s.cfg.WorkerToken == "" || subtle.ConstantTimeCompare([]byte(got), []byte(s.cfg.WorkerToken)) != 1 || name == "" || len(name) > 100 {
				writeJSON(w, 401, map[string]apiError{"error": {"worker_token", "인식기 열쇠가 맞지 않습니다."}})
				return
			}
			s.workerSeen.Store(time.Now().UnixMilli())
			if err := fn(w, r, name); err != nil {
				writeError(w, r, err)
			}
		})
	}
	s.engineRoutes(on)
	page := func(r *http.Request) int { n, _ := strconv.Atoi(r.PathValue("page")); return n }
	on("POST /claim", func(w http.ResponseWriter, r *http.Request, worker string) error {
		c, err := s.db.ClaimJob(r.Context(), worker)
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
	on("GET /jobs/{id}/pages/{page}", func(w http.ResponseWriter, r *http.Request, worker string) error {
		id, err := s.db.JobPageFile(r.Context(), worker, r.PathValue("id"), page(r))
		if err != nil {
			return err
		}
		f, err := s.files.Open(id)
		if err != nil {
			return err
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		_, err = io.Copy(w, f)
		return err
	})
	on("POST /jobs/{id}/beat", func(w http.ResponseWriter, r *http.Request, worker string) error {
		var in struct {
			Message string `json:"message"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		keep, err := s.db.BeatJob(r.Context(), worker, r.PathValue("id"), in.Message)
		if err != nil {
			return err
		}
		writeJSON(w, 200, map[string]bool{"continue": keep})
		return nil
	})
	on("PUT /jobs/{id}/pages/{page}", func(w http.ResponseWriter, r *http.Request, worker string) error {
		msg := r.URL.Query().Get("error")
		var xml []byte
		if msg == "" {
			raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, musicxml.MaxXML))
			if err == nil {
				raw, err = musicxml.Extract(raw)
			}
			if err == nil {
				xml, err = musicxml.Normalize(raw)
			}
			if err != nil {
				msg = "인식 결과를 읽지 못했습니다"
			}
		}
		if err := s.db.SaveJobPage(r.Context(), worker, r.PathValue("id"), page(r), xml, msg); err != nil {
			return err
		}
		w.WriteHeader(204)
		return nil
	})
	on("POST /jobs/{id}/finish", func(w http.ResponseWriter, r *http.Request, worker string) error {
		var in struct {
			Log string `json:"log"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if err := s.db.FinishJob(r.Context(), worker, r.PathValue("id"), in.Log); err != nil {
			return err
		}
		w.WriteHeader(204)
		return nil
	})
}
