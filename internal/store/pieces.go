package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
)

// 개인 자료의 모든 조회와 변경은 userID 를 조건에 넣는다. 공용(교재) 행은 owner_id 가 NULL 이다.

type PieceState struct {
	Favorite    bool            `json:"favorite"`
	Practicing  bool            `json:"practicing"`
	Rating      int             `json:"rating"`
	Goal        string          `json:"goal"`
	State       json.RawMessage `json:"state"`
	PracticedAt *int64          `json:"practiced_at"`
}

type Piece struct {
	ID       string          `json:"id"`
	Shared   bool            `json:"shared"`
	Title    string          `json:"title"`
	Composer string          `json:"composer"`
	Form     string          `json:"form"`
	Genre    string          `json:"genre"`
	Level    string          `json:"level"`
	Jangdan  string          `json:"jangdan"`
	Tags     json.RawMessage `json:"tags"`
	Trashed  *int64          `json:"trashed_at,omitempty"`
	PieceState
	Notations   string `json:"notations"`    // staff,jeonggan
	SectionJang string `json:"section_jang"` // 구성에 쓰인 장단
	ScoreCount  int    `json:"score_count"`
	LessonCount int    `json:"lesson_count"`
	Playable    int    `json:"playable"`   // 연주할 수 있는 변환본이 있는 악보 수
	Unreviewed  int    `json:"unreviewed"` // 검토하지 않은 자동 변환본 수
	Converting  int    `json:"converting"`
	JeongganN   int    `json:"jeonggan_count"`
	Instruments string `json:"instruments"` // haegum,cello. 악기를 적지 않은 악보는 해금이다
	Sort        int    `json:"-"`
}

const pieceSelect = `
SELECT p.id, p.owner_id IS NULL, p.title, p.composer, p.form, p.genre, p.level, p.jangdan, p.tags_json, p.trashed_at,
       coalesce(s.favorite, 0), coalesce(s.practicing, 0), coalesce(s.rating, 0), coalesce(s.goal, ''), coalesce(s.state_json, '{}'), s.practiced_at,
       coalesce((SELECT group_concat(DISTINCT x.notation) FROM scores x WHERE x.piece_id = p.id AND x.trashed_at IS NULL AND (x.owner_id IS NULL OR x.owner_id = ?1)), ''),
       coalesce((SELECT group_concat(DISTINCT x.jangdan) FROM piece_sections x WHERE x.piece_id = p.id AND x.jangdan <> ''), ''),
       (SELECT count(*) FROM scores x WHERE x.piece_id = p.id AND x.trashed_at IS NULL AND (x.owner_id IS NULL OR x.owner_id = ?1)),
       (SELECT count(DISTINCT lesson_id) FROM lesson_score_links x WHERE x.piece_id = p.id AND (x.user_id IS NULL OR x.user_id = ?1)),
       (SELECT count(*) FROM score_versions v JOIN scores x ON x.id = v.score_id WHERE x.piece_id = p.id AND x.trashed_at IS NULL AND v.owner_id = ?1 AND v.is_current = 1),
       (SELECT count(*) FROM score_versions v JOIN scores x ON x.id = v.score_id WHERE x.piece_id = p.id AND x.trashed_at IS NULL AND v.owner_id = ?1 AND v.is_current = 1 AND v.reviewed = 0),
       (SELECT count(*) FROM conversion_jobs j JOIN scores x ON x.id = j.score_id WHERE x.piece_id = p.id AND j.user_id = ?1 AND j.state IN ('queued', 'running'))
       + (SELECT count(*) FROM engine_jobs j JOIN scores x ON x.id = j.score_id WHERE x.piece_id = p.id AND j.user_id = ?1 AND j.kind = 'import' AND j.state IN ('queued', 'running')),
       (SELECT count(*) FROM user_docs u JOIN scores x ON x.id = u.score_id WHERE x.piece_id = p.id AND u.user_id = ?1 AND u.kind = 'jeonggan' AND u.trashed_at IS NULL),
       coalesce((SELECT group_concat(DISTINCT coalesce(nullif(x.instrument, ''), 'haegum')) FROM scores x WHERE x.piece_id = p.id AND x.trashed_at IS NULL AND (x.owner_id IS NULL OR x.owner_id = ?1)), '')
  FROM pieces p LEFT JOIN piece_states s ON s.piece_id = p.id AND s.user_id = ?1
 WHERE (p.owner_id IS NULL OR p.owner_id = ?1)`

func scanPiece(r *sql.Rows) (*Piece, error) {
	p := &Piece{}
	var tags, state string
	err := r.Scan(&p.ID, &p.Shared, &p.Title, &p.Composer, &p.Form, &p.Genre, &p.Level, &p.Jangdan, &tags, &p.Trashed,
		&p.Favorite, &p.Practicing, &p.Rating, &p.Goal, &state, &p.PracticedAt, &p.Notations, &p.SectionJang, &p.ScoreCount, &p.LessonCount, &p.Playable, &p.Unreviewed, &p.Converting, &p.JeongganN, &p.Instruments)
	p.Tags, p.State = json.RawMessage(tags), json.RawMessage(state)
	return p, err
}

func (d *DB) Pieces(ctx context.Context, userID string, trashed bool) ([]*Piece, error) {
	where := ` AND p.trashed_at IS NULL`
	if trashed {
		where = ` AND p.trashed_at IS NOT NULL`
	}
	return queryAll(ctx, d, scanPiece, pieceSelect+where+` ORDER BY p.owner_id IS NULL, p.sort_order, p.title`, userID)
}

type Section struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Jangdan string `json:"jangdan"`
}

type ScoreFile struct {
	FileID string          `json:"file_id"`
	Name   string          `json:"name"`
	Mime   string          `json:"mime"`
	Size   int64           `json:"size_bytes"`
	State  string          `json:"state"`
	View   json.RawMessage `json:"view"`
}

type Score struct {
	ID         string       `json:"id"`
	PieceID    string       `json:"piece_id"`
	PieceTitle string       `json:"piece_title"`
	SectionID  *string      `json:"section_id"`
	Shared     bool         `json:"shared"`
	Title      string       `json:"title"`
	Edition    string       `json:"edition"`
	Format     string       `json:"format"`
	Notation   string       `json:"notation"`
	DocumentID *string      `json:"document_id"`
	PageCount  *int         `json:"page_count"`
	StartPage  *int         `json:"start_page"`
	EndPage    *int         `json:"end_page"`
	VersionID  *string      `json:"version_id"`
	VersionNo  *int         `json:"version_no"`
	Reviewed   *bool        `json:"reviewed"`
	Trashed    *int64       `json:"trashed_at,omitempty"`
	Files      []*ScoreFile `json:"files"`
	Job        *Job         `json:"job"`

	SrcFormat    string          `json:"src_format"` // mscz 처럼 변환기를 거친 원본
	Instrument   string          `json:"instrument"`
	ArrangedFrom *string         `json:"arranged_from"`
	Arrange      json.RawMessage `json:"arrange"`
	Parts        json.RawMessage `json:"parts"`
	Origin       *string         `json:"origin"` // 지금 판을 만든 방법
	Engine       *EngineJob      `json:"engine"` // 마지막 원본 변환
}

const scoreSelect = `
SELECT s.id, s.piece_id, p.title, s.section_id, s.owner_id IS NULL, s.title, s.edition, s.format, s.notation, s.document_id, m.page_count, s.start_page, s.end_page, v.id, v.no, v.reviewed, s.trashed_at, s.src_format, coalesce(nullif(s.instrument, ''), 'haegum'), s.arranged_from, json_remove(s.arrange_json, '$.spec'), s.parts_json, v.origin
  FROM scores s JOIN pieces p ON p.id = s.piece_id
  LEFT JOIN media_files m ON m.id = s.document_id
  LEFT JOIN score_versions v ON v.score_id = s.id AND v.owner_id = ?1 AND v.is_current = 1
 WHERE (s.owner_id IS NULL OR s.owner_id = ?1) AND (p.owner_id IS NULL OR p.owner_id = ?1)`

func scanScore(r *sql.Rows) (*Score, error) {
	s := &Score{Files: []*ScoreFile{}}
	var arrange, parts string
	err := r.Scan(&s.ID, &s.PieceID, &s.PieceTitle, &s.SectionID, &s.Shared, &s.Title, &s.Edition, &s.Format, &s.Notation, &s.DocumentID, &s.PageCount, &s.StartPage, &s.EndPage, &s.VersionID, &s.VersionNo, &s.Reviewed, &s.Trashed,
		&s.SrcFormat, &s.Instrument, &s.ArrangedFrom, &arrange, &parts, &s.Origin)
	s.Arrange, s.Parts = json.RawMessage(arrange), json.RawMessage(parts)
	return s, err
}

func (d *DB) fillScore(ctx context.Context, userID string, s *Score) (err error) {
	s.Files, err = queryAll(ctx, d, func(r *sql.Rows) (*ScoreFile, error) {
		f, view := &ScoreFile{}, ""
		err := r.Scan(&f.FileID, &f.Name, &f.Mime, &f.Size, &f.State, &view)
		f.View = json.RawMessage(view)
		return f, err
	}, `SELECT f.id, f.name, f.mime, f.size_bytes, f.state, x.view_json FROM score_files x JOIN files f ON f.id = x.file_id WHERE x.score_id = ? AND f.owner_id = ? ORDER BY x.sort_order`, s.ID, userID)
	if err != nil {
		return err
	}
	s.Job, err = queryOne(ctx, d, scanJob, jobSelect+` WHERE score_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, s.ID, userID)
	if err == ErrNotFound {
		s.Job, err = nil, nil
	}
	if err != nil || s.SrcFormat == "" {
		return err
	}
	s.Engine, err = queryOne(ctx, d, scanEngine, engineSelect+` WHERE score_id = ? AND user_id = ? AND kind = 'import' ORDER BY created_at DESC LIMIT 1`, s.ID, userID)
	if err == ErrNotFound {
		s.Engine, err = nil, nil
	}
	return err
}

// TrashedScores 는 휴지통에 있는 내 악보다.
func (d *DB) TrashedScores(ctx context.Context, userID string) ([]*Score, error) {
	return queryAll(ctx, d, scanScore, scoreSelect+` AND s.trashed_at IS NOT NULL ORDER BY s.trashed_at DESC`, userID)
}

func (d *DB) Score(ctx context.Context, userID, id string) (*Score, error) {
	s, err := queryOne(ctx, d, scanScore, scoreSelect+` AND s.id = ?2`, userID, id)
	if err != nil {
		return nil, err
	}
	return s, d.fillScore(ctx, userID, s)
}

type Link struct {
	ID         string          `json:"id"`
	Own        bool            `json:"own"`
	LessonID   string          `json:"lesson_id"`
	LessonName string          `json:"lesson_title"`
	LessonNo   *int            `json:"lesson_no"`
	LessonType string          `json:"lesson_type"`
	Course     string          `json:"course_title"`
	VideoID    *string         `json:"video_id"`
	PieceID    string          `json:"piece_id"`
	PieceTitle string          `json:"piece_title"`
	SectionID  *string         `json:"section_id"`
	ScoreID    *string         `json:"score_id"`
	StartMS    *int64          `json:"start_ms"`
	EndMS      *int64          `json:"end_ms"`
	Anchor     json.RawMessage `json:"anchor"`
	Label      string          `json:"label"`
}

const linkSelect = `
SELECT k.id, k.user_id IS NOT NULL, k.lesson_id, l.title, l.lesson_no, l.lesson_type, c.title, l.video_id, k.piece_id, p.title, k.section_id, k.score_id, k.start_ms, k.end_ms, k.anchor_json, k.label
  FROM lesson_score_links k JOIN lessons l ON l.id = k.lesson_id JOIN courses c ON c.id = l.course_id JOIN pieces p ON p.id = k.piece_id
 WHERE (k.user_id IS NULL OR k.user_id = ?1) AND (p.owner_id IS NULL OR p.owner_id = ?1) AND p.trashed_at IS NULL AND l.enabled = 1 AND c.enabled = 1
   -- 교재에서 온 연결과 악보를 가져오며 생긴 연결이 같은 강의를 가리키면 악보까지 이어진 쪽만 보인다
   AND NOT (k.user_id IS NULL AND k.start_ms IS NULL AND EXISTS (SELECT 1 FROM lesson_score_links o WHERE o.user_id = ?1 AND o.lesson_id = k.lesson_id AND o.piece_id = k.piece_id AND o.section_id IS k.section_id AND o.start_ms IS NULL AND o.label = ''))`

func scanLink(r *sql.Rows) (*Link, error) {
	k, a := &Link{}, ""
	err := r.Scan(&k.ID, &k.Own, &k.LessonID, &k.LessonName, &k.LessonNo, &k.LessonType, &k.Course, &k.VideoID, &k.PieceID, &k.PieceTitle, &k.SectionID, &k.ScoreID, &k.StartMS, &k.EndMS, &a, &k.Label)
	k.Anchor = json.RawMessage(a)
	return k, err
}

func (d *DB) LessonLinks(ctx context.Context, userID, lessonID string) ([]*Link, error) {
	return queryAll(ctx, d, scanLink, linkSelect+` AND k.lesson_id = ?2 ORDER BY k.start_ms IS NULL, k.start_ms, k.created_at`, userID, lessonID)
}

// Clips 는 내가 시작과 끝을 정한 연주 구간이다.
func (d *DB) Clips(ctx context.Context, userID string) ([]*Link, error) {
	return queryAll(ctx, d, scanLink, linkSelect+` AND k.user_id = ?1 AND k.start_ms IS NOT NULL AND k.end_ms IS NOT NULL AND json_extract(k.anchor_json, '$.play') ORDER BY c.sort_order, l.sort_order, l.sort_key, k.start_ms`, userID)
}

type PieceDetail struct {
	*Piece
	Sections []*Section `json:"sections"`
	Scores   []*Score   `json:"scores"`
	Links    []*Link    `json:"links"`
}

func (d *DB) Piece(ctx context.Context, userID, id string) (*PieceDetail, error) {
	p, err := queryOne(ctx, d, scanPiece, pieceSelect+` AND p.id = ?2`, userID, id)
	if err != nil {
		return nil, err
	}
	out := &PieceDetail{Piece: p}
	if out.Sections, err = queryAll(ctx, d, func(r *sql.Rows) (*Section, error) {
		s := &Section{}
		return s, r.Scan(&s.ID, &s.Title, &s.Jangdan)
	}, `SELECT id, title, jangdan FROM piece_sections WHERE piece_id = ? ORDER BY sort_order`, id); err != nil {
		return nil, err
	}
	if out.Scores, err = queryAll(ctx, d, scanScore, scoreSelect+` AND s.piece_id = ?2 ORDER BY s.sort_order, s.created_at`, userID, id); err != nil {
		return nil, err
	}
	for _, s := range out.Scores {
		if err := d.fillScore(ctx, userID, s); err != nil {
			return nil, err
		}
	}
	out.Links, err = queryAll(ctx, d, scanLink, linkSelect+` AND k.piece_id = ?2 ORDER BY k.start_ms IS NULL, l.sort_order, l.sort_key`, userID, id)
	return out, err
}

type PieceInput struct {
	Title      *string          `json:"title"`
	Composer   *string          `json:"composer"`
	Form       *string          `json:"form"`
	Genre      *string          `json:"genre"`
	Level      *string          `json:"level"`
	Jangdan    *string          `json:"jangdan"`
	Tags       *[]string        `json:"tags"`
	Favorite   *bool            `json:"favorite"`
	Practicing *bool            `json:"practicing"`
	Rating     *int             `json:"rating"`
	Goal       *string          `json:"goal"`
	State      *json.RawMessage `json:"state"`
}

func (in *PieceInput) check(create bool) error {
	if create && in.Title == nil {
		return badInput("곡 이름이 필요합니다")
	}
	for name, v := range map[string]*string{"곡 이름": in.Title, "작곡": in.Composer, "형식": in.Form, "장르": in.Genre, "난이도": in.Level, "장단": in.Jangdan} {
		if err := cleanText(name, v, name == "곡 이름", 200); err != nil {
			return err
		}
	}
	if in.Goal != nil && len(*in.Goal) > 2000 {
		return badInput("다음 목표가 너무 깁니다")
	}
	if in.Rating != nil && (*in.Rating < 0 || *in.Rating > 5) {
		return badInput("숙련도는 0~5 입니다")
	}
	if in.State != nil {
		if err := checkJSON(*in.State, 64<<10); err != nil {
			return err
		}
	}
	if in.Tags != nil {
		if len(*in.Tags) > 20 {
			return badInput("태그는 20개까지입니다")
		}
		for i := range *in.Tags {
			(*in.Tags)[i] = strings.TrimSpace((*in.Tags)[i])
		}
	}
	return nil
}

func checkJSON(raw json.RawMessage, max int) error {
	if len(raw) > max || !json.Valid(raw) || len(raw) == 0 || raw[0] != '{' {
		return badInput("저장할 내용의 형식이나 크기가 올바르지 않습니다")
	}
	return nil
}

func tagsJSON(t *[]string) any {
	if t == nil {
		return nil
	}
	b, _ := json.Marshal(*t)
	return string(b)
}

func (d *DB) CreatePiece(ctx context.Context, userID string, in PieceInput) (string, error) {
	if err := in.check(true); err != nil {
		return "", err
	}
	id, now := newID(), d.now()
	_, err := d.ExecContext(ctx, `INSERT INTO pieces (id, owner_id, title, composer, form, genre, level, jangdan, tags_json, edited, created_at, updated_at)
		VALUES (?, ?, ?, coalesce(?, ''), coalesce(?, ''), coalesce(?, ''), coalesce(?, ''), coalesce(?, ''), coalesce(?, '[]'), 1, ?, ?)`,
		id, userID, in.Title, in.Composer, in.Form, in.Genre, in.Level, in.Jangdan, tagsJSON(in.Tags), now, now)
	return id, err
}

func (d *DB) UpdatePiece(ctx context.Context, userID, id string, in PieceInput) error {
	if err := in.check(false); err != nil {
		return err
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		if err := visiblePiece(ctx, tx, userID, id); err != nil {
			return err
		}
		if in.Title != nil || in.Composer != nil || in.Form != nil || in.Genre != nil || in.Level != nil || in.Jangdan != nil || in.Tags != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE pieces SET title = coalesce(?, title), composer = coalesce(?, composer), form = coalesce(?, form), genre = coalesce(?, genre), level = coalesce(?, level),
				jangdan = coalesce(?, jangdan), tags_json = coalesce(?, tags_json), edited = 1, updated_at = ? WHERE id = ?`,
				in.Title, in.Composer, in.Form, in.Genre, in.Level, in.Jangdan, tagsJSON(in.Tags), now, id); err != nil {
				return err
			}
		}
		if in.Favorite != nil || in.Practicing != nil || in.Rating != nil || in.Goal != nil || in.State != nil {
			var state any
			var at any
			if in.State != nil {
				state, at = string(*in.State), now
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO piece_states (user_id, piece_id, favorite, practicing, rating, goal, state_json, practiced_at, updated_at)
				VALUES (?1, ?2, coalesce(?3, 0), coalesce(?4, 0), coalesce(?5, 0), coalesce(?6, ''), coalesce(?7, '{}'), ?8, ?9)
				ON CONFLICT (user_id, piece_id) DO UPDATE SET favorite = coalesce(?3, favorite), practicing = coalesce(?4, practicing), rating = coalesce(?5, rating), goal = coalesce(?6, goal),
				state_json = coalesce(?7, state_json), practiced_at = coalesce(?8, practiced_at), updated_at = ?9`,
				userID, id, in.Favorite, in.Practicing, in.Rating, in.Goal, state, at, now)
			return err
		}
		return nil
	})
}

func visiblePiece(ctx context.Context, q querier, userID, id string) error {
	var n int
	if err := q.QueryRowContext(ctx, `SELECT count(*) FROM pieces WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)`, id, userID).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func visibleScore(ctx context.Context, q querier, userID, id string) error {
	var n int
	if err := q.QueryRowContext(ctx, `SELECT count(*) FROM scores s JOIN pieces p ON p.id = s.piece_id WHERE s.id = ? AND (s.owner_id IS NULL OR s.owner_id = ?) AND (p.owner_id IS NULL OR p.owner_id = ?)`, id, userID, userID).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// 휴지통은 개인 자료에만 있다. 교재에서 만든 곡은 숨길 수 없고 이름만 고친다.
func (d *DB) TrashPiece(ctx context.Context, userID, id string, trash bool) error {
	return d.trash(ctx, "pieces", "owner_id", userID, id, trash)
}
func (d *DB) TrashScore(ctx context.Context, userID, id string, trash bool) error {
	return d.trash(ctx, "scores", "owner_id", userID, id, trash)
}
func (d *DB) TrashDoc(ctx context.Context, userID, id string, trash bool) error {
	return d.trash(ctx, "user_docs", "user_id", userID, id, trash)
}
func (d *DB) TrashRecording(ctx context.Context, userID, id string, trash bool) error {
	return d.trash(ctx, "recordings", "user_id", userID, id, trash)
}

func (d *DB) trash(ctx context.Context, table, owner, userID, id string, trash bool) error {
	var at any
	if trash {
		at = d.now()
	}
	return mustChange(d.ExecContext(ctx, `UPDATE `+table+` SET trashed_at = ? WHERE id = ? AND `+owner+` = ?`, at, id, userID))
}

type ScoreInput struct {
	PieceID    *string          `json:"piece_id"`
	SectionID  *string          `json:"section_id"`
	Title      *string          `json:"title"`
	Edition    *string          `json:"edition"`
	Format     string           `json:"format"`
	Notation   *string          `json:"notation"`
	Instrument *string          `json:"instrument"`
	Files      []ScoreFileInput `json:"files"`
}

type ScoreFileInput struct {
	FileID string          `json:"file_id"`
	View   json.RawMessage `json:"view"`
}

var (
	editions  = map[string]bool{"guide": true, "fingered": true, "plain": true, "original": true, "performance": true}
	formats   = map[string]bool{"pdf": true, "image": true, "musicxml": true, "midi": true, "blank": true}
	notations = map[string]bool{"staff": true, "jeonggan": true, "mixed": true}
)

func (in *ScoreInput) check() error {
	if err := cleanText("악보 이름", in.Title, true, 200); err != nil {
		return err
	}
	if in.Edition != nil && !editions[*in.Edition] || in.Notation != nil && !notations[*in.Notation] {
		return badInput("판본이나 악보 종류가 올바르지 않습니다")
	}
	if in.Instrument != nil && !validInstrument(*in.Instrument) {
		return badInput("악기를 확인해 주세요")
	}
	if len(in.Files) > 100 {
		return badInput("한 악보의 파일은 100개까지입니다")
	}
	for i := range in.Files {
		if len(in.Files[i].View) == 0 {
			in.Files[i].View = json.RawMessage("{}")
		}
		if err := checkJSON(in.Files[i].View, 4096); err != nil {
			return err
		}
	}
	return nil
}

// validInstrument 는 화면이 정한 악기 이름표(haegum, cello, 직접 만든 악기의 own-…)만 받는다. 빈 값은 해금이다.
func validInstrument(s string) bool {
	if len(s) > 40 {
		return false
	}
	for _, c := range s {
		if (c < 'a' || c > 'z') && (c < 'A' || c > 'Z') && (c < '0' || c > '9') && c != '-' && c != '_' {
			return false
		}
	}
	return true
}

func sectionOf(ctx context.Context, tx *sql.Tx, piece string, section *string) error {
	if section == nil || *section == "" {
		return nil
	}
	return exists(ctx, tx, "구성", `SELECT count(*) FROM piece_sections WHERE id = ? AND piece_id = ?`, *section, piece)
}

func setScoreFiles(ctx context.Context, tx *sql.Tx, userID, scoreID string, files []ScoreFileInput) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM score_files WHERE score_id = ?`, scoreID); err != nil {
		return err
	}
	for i, f := range files {
		if err := exists(ctx, tx, "파일", `SELECT count(*) FROM files WHERE id = ? AND owner_id = ? AND kind = 'score' AND state = 'ready'`, f.FileID, userID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO score_files VALUES (?, ?, ?, ?)`, scoreID, f.FileID, i, string(f.View)); err != nil {
			return badInput("같은 파일이 두 번 들어 있습니다")
		}
	}
	return nil
}

func (d *DB) CreateScore(ctx context.Context, userID string, in ScoreInput) (id string, err error) {
	if in.PieceID == nil || in.Title == nil || !formats[in.Format] {
		return "", badInput("곡, 악보 이름, 형식이 필요합니다")
	}
	if err := in.check(); err != nil {
		return "", err
	}
	id = newID()
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if err := visiblePiece(ctx, tx, userID, *in.PieceID); err != nil {
			return err
		}
		if err := sectionOf(ctx, tx, *in.PieceID, in.SectionID); err != nil {
			return err
		}
		now := d.now()
		if _, err := tx.ExecContext(ctx, `INSERT INTO scores (id, piece_id, section_id, owner_id, title, edition, format, notation, instrument, edited, sort_order, created_at, updated_at) VALUES (?, ?, nullif(?, ''), ?, ?, coalesce(?, 'original'), ?, coalesce(?, 'staff'), coalesce(?, ''), 1, 500, ?, ?)`,
			id, *in.PieceID, in.SectionID, userID, *in.Title, in.Edition, in.Format, in.Notation, in.Instrument, now, now); err != nil {
			return err
		}
		return setScoreFiles(ctx, tx, userID, id, in.Files)
	})
	return id, err
}

func (d *DB) UpdateScore(ctx context.Context, userID, id string, in ScoreInput) error {
	if err := in.check(); err != nil {
		return err
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		if err := visibleScore(ctx, tx, userID, id); err != nil {
			return err
		}
		var piece string
		var shared bool
		if err := tx.QueryRowContext(ctx, `SELECT piece_id, owner_id IS NULL FROM scores WHERE id = ?`, id).Scan(&piece, &shared); err != nil {
			return err
		}
		if shared && (in.PieceID != nil || in.Files != nil || in.Instrument != nil) {
			return badInput("교재 악보는 이름과 판본만 고칠 수 있습니다")
		}
		if in.PieceID != nil {
			if err := visiblePiece(ctx, tx, userID, *in.PieceID); err != nil {
				return err
			}
			piece = *in.PieceID
		}
		if err := sectionOf(ctx, tx, piece, in.SectionID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE scores SET piece_id = ?1, section_id = CASE WHEN ?2 IS NULL THEN section_id ELSE nullif(?2, '') END, title = coalesce(?3, title), edition = coalesce(?4, edition), notation = coalesce(?5, notation), instrument = coalesce(?8, instrument), edited = 1, updated_at = ?6 WHERE id = ?7`,
			piece, in.SectionID, in.Title, in.Edition, in.Notation, d.now(), id, in.Instrument); err != nil {
			return err
		}
		if in.Instrument != nil { // 해금이 아니게 되면 운지 사전의 사례에서 빠지고, 다시 해금이 되면 돌아온다
			var v string
			if err := tx.QueryRowContext(ctx, `SELECT id FROM score_versions WHERE score_id = ? AND owner_id = ? AND is_current = 1`, id, userID).Scan(&v); err == nil {
				if err := d.indexCases(ctx, tx, userID, v); err != nil {
					return err
				}
			} else if err != sql.ErrNoRows {
				return err
			}
		}
		if in.Files != nil {
			return setScoreFiles(ctx, tx, userID, id, in.Files)
		}
		return nil
	})
}

// SplitScore 는 여러 쪽 파일을 묶은 개인 악보에서 고른 파일을 떼어 새 곡의 악보로 만든다.
func (d *DB) SplitScore(ctx context.Context, userID, id, title string, fileIDs []string) (piece string, err error) {
	if err := cleanText("곡 이름", &title, true, 200); err != nil {
		return "", err
	}
	src, err := d.Score(ctx, userID, id)
	if err != nil {
		return "", err
	}
	if src.Shared || len(fileIDs) == 0 || len(fileIDs) >= len(src.Files) {
		return "", badInput("떼어 낼 파일을 하나 이상, 전체보다 적게 골라 주세요")
	}
	piece = newID()
	err = d.tx(ctx, func(tx *sql.Tx) error {
		now, score := d.now(), newID()
		if _, err := tx.ExecContext(ctx, `INSERT INTO pieces (id, owner_id, title, edited, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`, piece, userID, title, now, now); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO scores (id, piece_id, owner_id, title, edition, format, notation, instrument, edited, sort_order, created_at, updated_at) VALUES (?, ?, ?, '원본', 'original', ?, ?, ?, 1, 500, ?, ?)`, score, piece, userID, src.Format, src.Notation, src.Instrument, now, now); err != nil {
			return err
		}
		for _, f := range fileIDs {
			if err := mustChange(tx.ExecContext(ctx, `UPDATE score_files SET score_id = ? WHERE score_id = ? AND file_id = ?`, score, id, f)); err != nil {
				return err
			}
		}
		return nil
	})
	return piece, err
}

type LinkInput struct {
	LessonID  string          `json:"lesson_id"`
	PieceID   string          `json:"piece_id"`
	SectionID *string         `json:"section_id"`
	ScoreID   *string         `json:"score_id"`
	StartMS   *int64          `json:"start_ms"`
	EndMS     *int64          `json:"end_ms"`
	Anchor    json.RawMessage `json:"anchor"`
	Label     string          `json:"label"`
}

// SaveLink 는 사용자가 지정한 강의 구간을 만들거나 고친다. id 가 비면 새로 만든다.
func (d *DB) SaveLink(ctx context.Context, userID, id string, in LinkInput) (string, error) {
	if len(in.Anchor) == 0 {
		in.Anchor = json.RawMessage("{}")
	}
	if err := checkJSON(in.Anchor, 32<<10); err != nil {
		return "", err
	}
	if err := cleanText("이름", &in.Label, false, 200); err != nil {
		return "", err
	}
	if in.StartMS != nil && *in.StartMS < 0 || in.EndMS != nil && (in.StartMS == nil || *in.EndMS <= *in.StartMS) {
		return "", badInput("강의 구간의 끝은 시작보다 뒤여야 합니다")
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if err := visiblePiece(ctx, tx, userID, in.PieceID); err != nil {
			return err
		}
		if err := exists(ctx, tx, "강의", `SELECT count(*) FROM lessons WHERE id = ?`, in.LessonID); err != nil {
			return err
		}
		if in.ScoreID != nil {
			if err := visibleScore(ctx, tx, userID, *in.ScoreID); err != nil {
				return err
			}
		}
		if err := sectionOf(ctx, tx, in.PieceID, in.SectionID); err != nil {
			return err
		}
		now := d.now()
		if id == "" {
			id = newID()
			_, err := tx.ExecContext(ctx, `INSERT INTO lesson_score_links (id, user_id, lesson_id, piece_id, section_id, score_id, start_ms, end_ms, anchor_json, label, created_at, updated_at) VALUES (?, ?, ?, ?, nullif(?, ''), ?, ?, ?, ?, ?, ?, ?)`,
				id, userID, in.LessonID, in.PieceID, in.SectionID, in.ScoreID, in.StartMS, in.EndMS, string(in.Anchor), in.Label, now, now)
			return err
		}
		return mustChange(tx.ExecContext(ctx, `UPDATE lesson_score_links SET lesson_id = ?, piece_id = ?, section_id = nullif(?, ''), score_id = ?, start_ms = ?, end_ms = ?, anchor_json = ?, label = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
			in.LessonID, in.PieceID, in.SectionID, in.ScoreID, in.StartMS, in.EndMS, string(in.Anchor), in.Label, now, id, userID))
	})
	return id, err
}

func (d *DB) DeleteLink(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `DELETE FROM lesson_score_links WHERE id = ? AND user_id = ?`, id, userID))
}
