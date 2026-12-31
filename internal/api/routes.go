package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/knhanul/haegum/internal/auth"
	"github.com/knhanul/haegum/internal/files"
	"github.com/knhanul/haegum/internal/library"
	"github.com/knhanul/haegum/internal/media"
	"github.com/knhanul/haegum/internal/store"
)

func (s *Server) routes(m *http.ServeMux) {
	const v1 = "/api/v1"
	on := func(pattern string, fn handler) {
		method, path := pattern[:indexSpace(pattern)], pattern[indexSpace(pattern)+1:]
		m.HandleFunc(method+" "+v1+path, h(fn))
	}
	ok := func(w http.ResponseWriter, v any, err error) error {
		if err == nil {
			writeJSON(w, 200, v)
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
	all := func(r *http.Request) bool { return r.URL.Query().Get("include_disabled") == "1" }

	on("GET /auth/me", func(w http.ResponseWriter, r *http.Request, uid string) error {
		sess := auth.From(r.Context())
		return ok(w, map[string]any{"nickname": sess.Nickname, "user_key": files.Sum([]byte("offline:" + uid))[:24], "csrf_token": sess.CSRF, "expires_at": sess.ExpiresAt}, nil)
	})
	on("POST /auth/logout", func(w http.ResponseWriter, r *http.Request, uid string) error {
		s.links.DropLogin(auth.From(r.Context()).Key())
		to, err := s.auth.Logout(w, r, auth.From(r.Context()))
		return ok(w, map[string]string{"redirect": to}, err)
	})

	on("GET /dashboard", s.dashboard)
	on("GET /courses", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Courses(r.Context(), uid, all(r))
		return ok(w, v, err)
	})
	on("GET /courses/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Course(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("GET /courses/{id}/lessons", func(w http.ResponseWriter, r *http.Request, uid string) error {
		if _, err := s.db.Course(r.Context(), uid, r.PathValue("id")); err != nil {
			return err
		}
		v, err := s.db.CourseLessons(r.Context(), uid, r.PathValue("id"), all(r))
		return ok(w, v, err)
	})
	on("GET /lessons/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Lesson(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("GET /lessons/{id}/documents", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.LessonDocuments(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("GET /lessons/{id}/progress", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.ProgressOf(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("PUT /lessons/{id}/progress", s.saveProgress)
	on("GET /progress", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Lessons(r.Context(), uid)
		return ok(w, v, err)
	})

	// GET 패턴은 HEAD 도 받는다
	on("GET /videos/{id}/stream", s.serveMedia(s.db.PlayableVideo, "video/mp4"))
	on("GET /videos/{id}/hls/{file}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		m, err := s.db.PlayableVideo(r.Context(), r.PathValue("id"))
		if err != nil {
			return err
		}
		f, known := media.MobileFile(m.ID, m.Size, m.MtimeMS, r.PathValue("file"))
		if !known {
			return store.ErrNotFound
		}
		return s.stream.Serve(w, r, f)
	})
	on("GET /documents/{id}/content", s.serveMedia(s.db.DocumentRef, "application/pdf"))
	on("PUT /documents/{id}/page-count", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			PageCount int `json:"page_count"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		return done(w, s.db.SetPageCount(r.Context(), r.PathValue("id"), in.PageCount))
	})
	on("GET /scores", func(w http.ResponseWriter, r *http.Request, uid string) error {
		if r.URL.Query().Get("trashed") == "1" {
			v, err := s.db.TrashedScores(r.Context(), uid)
			return ok(w, v, err)
		}
		v, err := s.db.Scores(r.Context(), uid)
		return ok(w, v, err)
	})
	on("PUT /lesson-documents/{id}/position", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Page int `json:"page"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		return done(w, s.db.SaveDocumentPosition(r.Context(), uid, r.PathValue("id"), in.Page))
	})

	on("GET /notes", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Notes(r.Context(), uid, 2000)
		return ok(w, v, err)
	})
	on("GET /lessons/{id}/notes", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.LessonNotes(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("POST /lessons/{id}/notes", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.NoteInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.CreateNote(r.Context(), uid, r.PathValue("id"), in)
		if err == nil {
			writeJSON(w, 201, v)
		}
		return err
	})
	on("PATCH /notes/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.NoteInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.UpdateNote(r.Context(), uid, r.PathValue("id"), in)
		return ok(w, v, err)
	})
	on("DELETE /notes/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		return done(w, s.db.DeleteNote(r.Context(), uid, r.PathValue("id")))
	})

	on("GET /settings", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Settings(r.Context(), uid)
		return ok(w, v, err)
	})
	on("PUT /settings", func(w http.ResponseWriter, r *http.Request, uid string) error {
		v, err := s.db.Settings(r.Context(), uid) // 보내지 않은 값은 그대로 둔다
		if err != nil {
			return err
		}
		if err := readJSON(w, r, &v); err != nil {
			return err
		}
		return ok(w, v, s.db.SaveSettings(r.Context(), uid, v))
	})

	on("GET /admin/storage/status", s.storageStatus)
	on("GET /admin/storage/files", func(w http.ResponseWriter, r *http.Request, uid string) error {
		kind := r.URL.Query().Get("kind")
		if kind != "" && kind != "video" && kind != "document" {
			return &store.InputError{Msg: "kind 는 video 또는 document 입니다"}
		}
		v, err := s.db.AdminFiles(r.Context(), kind)
		return ok(w, v, err)
	})
	on("POST /admin/scans", s.startScan)
	on("GET /admin/scans/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		run, err := s.db.Scan(r.Context(), r.PathValue("id"))
		if err != nil {
			return err
		}
		return ok(w, scanView(run), nil)
	})
	on("POST /admin/scans/{id}/apply", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Decisions []store.Decision `json:"decisions"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		v, err := s.db.ApplyScan(r.Context(), r.PathValue("id"), in.Decisions)
		if err == nil {
			err = s.db.SyncPieces(r.Context())
		}
		return ok(w, v, err)
	})
	on("POST /admin/courses", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.CourseInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		id, err := s.db.CreateCourse(r.Context(), in)
		if err != nil {
			return err
		}
		v, err := s.db.Course(r.Context(), uid, id)
		if err == nil {
			writeJSON(w, 201, v)
		}
		return err
	})
	on("PATCH /admin/courses/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.CourseInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if err := s.db.UpdateCourse(r.Context(), r.PathValue("id"), in); err != nil {
			return err
		}
		if err := s.db.SyncPieces(r.Context()); err != nil {
			return err
		}
		v, err := s.db.Course(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("PATCH /admin/lessons/{id}", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in store.LessonInput
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if err := s.db.UpdateLesson(r.Context(), r.PathValue("id"), in); err != nil {
			return err
		}
		if err := s.db.SyncPieces(r.Context()); err != nil {
			return err
		}
		v, err := s.db.Lesson(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("PUT /admin/lessons/{id}/documents", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			Documents []store.DocumentInput `json:"documents"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if err := s.db.SetLessonDocuments(r.Context(), r.PathValue("id"), in.Documents); err != nil {
			return err
		}
		if err := s.db.SyncPieces(r.Context()); err != nil {
			return err
		}
		v, err := s.db.LessonDocuments(r.Context(), uid, r.PathValue("id"))
		return ok(w, v, err)
	})
	on("POST /admin/document-mappings/import", func(w http.ResponseWriter, r *http.Request, uid string) error {
		var in struct {
			CourseID   string `json:"course_id"`
			DocumentID string `json:"document_id"`
			Format     string `json:"format"`
			Content    string `json:"content"`
			Apply      bool   `json:"apply"`
		}
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		rows, err := store.ParseMapping(in.Format, in.Content)
		if err != nil {
			return err
		}
		res, applied, err := s.db.ImportMapping(r.Context(), in.CourseID, in.DocumentID, rows, in.Apply)
		if err == nil && applied {
			err = s.db.SyncPieces(r.Context())
		}
		return ok(w, map[string]any{"applied": applied, "rows": res}, err)
	})

	s.practiceRoutes(on)
	s.workshopRoutes(on)
	s.linkRoutes(on)

	m.HandleFunc("/api/", h(func(w http.ResponseWriter, r *http.Request, uid string) error { return store.ErrNotFound }))
	m.HandleFunc("/assets/", s.static)
	m.HandleFunc("/pdfjs/", s.static)
	m.HandleFunc("/audio/", s.static)
	m.HandleFunc("/worklets/", s.static)
	m.HandleFunc("GET /offline.json", s.static) // 인터넷 없이 볼 때 필요한 앱 파일 목록
	m.HandleFunc("/", s.app)
}

func indexSpace(s string) int {
	for i := range s {
		if s[i] == ' ' {
			return i
		}
	}
	panic("route pattern without method: " + s)
}

func (s *Server) dashboard(w http.ResponseWriter, r *http.Request, uid string) error {
	last, err := s.db.LastLesson(r.Context(), uid)
	if err != nil {
		return err
	}
	courses, err := s.db.Courses(r.Context(), uid, false)
	if err != nil {
		return err
	}
	notes, err := s.db.Notes(r.Context(), uid, 5)
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"last_lesson": last, "courses": courses, "recent_notes": notes})
	return nil
}

func (s *Server) saveProgress(w http.ResponseWriter, r *http.Request, uid string) error {
	var in store.ProgressInput
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	p, err := s.db.SaveProgress(r.Context(), uid, r.PathValue("id"), in)
	if errors.Is(err, store.ErrConflict) {
		// 다른 기기가 먼저 저장했다. 최신 상태를 함께 돌려주어 화면이 다시 판단하게 한다
		cur, err := s.db.ProgressOf(r.Context(), uid, r.PathValue("id"))
		if err != nil {
			return err
		}
		writeJSON(w, 409, map[string]any{"error": apiError{"version_conflict", "다른 기기에서 먼저 저장했습니다."}, "current": cur})
		return nil
	}
	if err != nil {
		return err
	}
	writeJSON(w, 200, p)
	return nil
}

func (s *Server) serveMedia(find func(context.Context, string) (*store.MediaRef, error), contentType string) handler {
	return func(w http.ResponseWriter, r *http.Request, uid string) error {
		m, err := find(r.Context(), r.PathValue("id"))
		if err != nil {
			return err
		}
		return s.stream.Serve(w, r, media.File{ID: m.ID, Path: m.Path, ContentType: contentType, Size: m.Size, MtimeMS: m.MtimeMS})
	}
}

func (s *Server) storageStatus(w http.ResponseWriter, r *http.Request, uid string) error {
	st := s.storage.Check(r.Context())
	attempt, success, err := s.db.LatestScans(r.Context())
	if err != nil {
		return err
	}
	counts, err := s.db.MediaStatusCounts(r.Context())
	if err != nil {
		return err
	}
	writeJSON(w, 200, map[string]any{"storage": st, "message": storageMessages[st.State], "last_scan": attempt, "last_successful_scan": success, "media": counts})
	return nil
}

func (s *Server) startScan(w http.ResponseWriter, r *http.Request, uid string) error {
	id, err := s.db.StartScan(r.Context())
	if err != nil {
		return err
	}
	go func() {
		files, err := s.storage.Scan(s.bg)
		ctx, cancel := context.WithTimeout(context.WithoutCancel(s.bg), 30*time.Second)
		defer cancel()
		if err == nil {
			err = s.db.FinishScan(ctx, id, files)
		}
		if err == nil {
			return
		}
		msg := "스캔을 마치지 못했습니다."
		var se *media.StorageError
		if errors.As(err, &se) {
			msg = storageMessages[se.State]
		} else if errors.Is(err, media.ErrBusy) {
			msg = "앞선 NAS 작업이 아직 끝나지 않았습니다. 잠시 후 다시 시도해 주세요."
		} else {
			slog.Error("scan failed", "error", err)
		}
		if err := s.db.FailScan(ctx, id, msg); err != nil {
			slog.Error("scan state save failed", "error", err)
		}
	}()
	writeJSON(w, 202, map[string]string{"id": id})
	return nil
}

type scanItem struct {
	library.Item
	Kind string        `json:"kind"`
	Size int64         `json:"size_bytes"`
	File *library.File `json:"file,omitempty"` // Item.File 을 가려 원본 경로가 나가지 않게 한다
}

func scanView(run *store.ScanRun) any {
	items := make([]scanItem, len(run.Items))
	for i, it := range run.Items {
		items[i] = scanItem{Item: it, Kind: it.File.Kind, Size: it.File.Size}
	}
	return struct {
		*store.ScanRun
		Items []scanItem `json:"items"`
	}{run, items}
}
