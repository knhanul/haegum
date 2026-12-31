package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"sort"
	"strings"

	"github.com/knhanul/haegum/internal/fingering"
	"github.com/knhanul/haegum/internal/notation"
)

// 표기 체계와 기호의 뜻. 글자는 원문 그대로 두고, 확인한 칸만 뜻으로 쓴다.

type System struct {
	ID       string          `json:"id"`
	Name     string          `json:"name"`
	Kind     string          `json:"kind"`
	Tuning   json.RawMessage `json:"tuning"`
	Rev      int64           `json:"rev"`
	Songs    int             `json:"songs"`
	Cases    int             `json:"cases"`
	Meanings int             `json:"meanings"`
}

const systemSelect = `SELECT s.id, s.name, s.kind, s.tuning_json, s.rev, (SELECT count(DISTINCT piece_id) FROM dict_cases c WHERE c.system_id = s.id), (SELECT count(*) FROM dict_cases c WHERE c.system_id = s.id), (SELECT count(*) FROM symbol_meanings m WHERE m.system_id = s.id) FROM symbol_systems s`

func scanSystem(r *sql.Rows) (*System, error) {
	s, t := &System{}, ""
	err := r.Scan(&s.ID, &s.Name, &s.Kind, &t, &s.Rev, &s.Songs, &s.Cases, &s.Meanings)
	s.Tuning = json.RawMessage(t)
	return s, err
}

func (d *DB) Systems(ctx context.Context, userID string) ([]*System, error) {
	return queryAll(ctx, d, scanSystem, systemSelect+` WHERE s.user_id = ? ORDER BY s.created_at`, userID)
}
func (d *DB) System(ctx context.Context, userID, id string) (*System, error) {
	return queryOne(ctx, d, scanSystem, systemSelect+` WHERE s.user_id = ? AND s.id = ?`, userID, id)
}

type SystemInput struct {
	Name   string          `json:"name"`
	Kind   string          `json:"kind"`
	Tuning json.RawMessage `json:"tuning"`
}

func (d *DB) SaveSystem(ctx context.Context, userID, id string, in SystemInput) (*System, error) {
	if err := cleanText("표기 체계 이름", &in.Name, true, 100); err != nil {
		return nil, err
	}
	if in.Kind != "textbook" && in.Kind != "teacher" && in.Kind != "personal" {
		return nil, badInput("표기 체계 종류가 올바르지 않습니다")
	}
	if len(in.Tuning) == 0 {
		in.Tuning = json.RawMessage("{}")
	}
	if err := checkJSON(in.Tuning, 4096); err != nil {
		return nil, err
	}
	now := d.now()
	var n int
	if err := d.QueryRowContext(ctx, `SELECT count(*) FROM symbol_systems WHERE user_id = ? AND name = ? AND id <> ?`, userID, in.Name, id).Scan(&n); err != nil {
		return nil, err
	}
	if n > 0 {
		return nil, badInput("같은 이름의 표기 체계가 있습니다")
	}
	if id == "" {
		id = newID()
		if _, err := d.ExecContext(ctx, `INSERT INTO symbol_systems (id, user_id, name, kind, tuning_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, id, userID, in.Name, in.Kind, string(in.Tuning), now, now); err != nil {
			return nil, err
		}
	} else {
		err := d.tx(ctx, func(tx *sql.Tx) error {
			var old string
			if err := tx.QueryRowContext(ctx, `SELECT tuning_json FROM symbol_systems WHERE id = ? AND user_id = ?`, id, userID).Scan(&old); err != nil {
				if err == sql.ErrNoRows {
					return ErrNotFound
				}
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE symbol_systems SET name = ?, kind = ?, tuning_json = ?, rev = rev + 1, updated_at = ? WHERE id = ?`, in.Name, in.Kind, string(in.Tuning), now, id); err != nil {
				return err
			}
			if !sameTuning(old, string(in.Tuning)) { // 조율이 바뀌면 추천을 받아 넣은 운지는 다시 확인한다. 직접 잠근 것은 그대로 둔다
				_, err := tx.ExecContext(ctx, `UPDATE fingerings SET state = 'review' WHERE system_id = ? AND source = 'apply' AND locked = 0`, id)
				return err
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return d.System(ctx, userID, id)
}

func sameTuning(a, b string) bool {
	var x, y struct {
		Inner, Outer float64
	}
	json.Unmarshal([]byte(a), &x)
	json.Unmarshal([]byte(b), &y)
	return x == y
}

type Meaning struct {
	Raw     string          `json:"raw"`
	Alias   string          `json:"alias"`
	Data    json.RawMessage `json:"data"` // position string finger bow technique text, 확인한 칸만
	SameAs  string          `json:"same_as"`
	Version int             `json:"version"`
	Count   int             `json:"count"` // 나온 횟수
	Songs   int             `json:"songs"`
	Class   string          `json:"class"`
	Known   bool            `json:"known"`
}

// Meanings 는 이 체계로 확인한 줄에 나온 기호 전부다. 뜻을 적지 않은 기호도 빠뜨리지 않는다.
func (d *DB) Meanings(ctx context.Context, userID, systemID string) ([]*Meaning, error) {
	if _, err := d.System(ctx, userID, systemID); err != nil {
		return nil, err
	}
	list, err := queryAll(ctx, d, func(r *sql.Rows) (*Meaning, error) {
		m, data := &Meaning{}, ""
		err := r.Scan(&m.Raw, &m.Alias, &data, &m.SameAs, &m.Version, &m.Count, &m.Songs, &m.Known)
		m.Data, m.Class = json.RawMessage(data), notation.Class(m.Raw)
		return m, err
	}, `WITH used AS (
		SELECT x.raw, count(*) n, count(DISTINCT s.piece_id) songs FROM symbols x JOIN symbol_lines l ON l.version_id = x.version_id AND l.part = x.part AND l.line = x.line JOIN score_versions v ON v.id = x.version_id JOIN scores s ON s.id = v.score_id
		 WHERE l.system_id = ?1 AND l.confirmed_at IS NOT NULL AND l.role IN ('fingering', 'bow', 'other') AND v.is_current = 1 AND s.trashed_at IS NULL GROUP BY x.raw
		UNION ALL SELECT f.raw, count(*), 0 FROM fingerings f WHERE f.system_id = ?1 GROUP BY f.raw
		UNION ALL SELECT raw, 0, 0 FROM symbol_meanings WHERE system_id = ?1)
		SELECT u.raw, coalesce(m.alias, ''), coalesce(m.data_json, '{}'), coalesce(m.same_as, ''), coalesce(m.version, 0), sum(u.n), max(u.songs), m.raw IS NOT NULL AND m.data_json <> '{}' FROM used u LEFT JOIN symbol_meanings m ON m.system_id = ?1 AND m.raw = u.raw GROUP BY u.raw ORDER BY sum(u.n) DESC, u.raw`, systemID)
	return list, err
}

func (d *DB) SaveMeaning(ctx context.Context, userID, systemID string, in Meaning) error {
	if _, err := d.System(ctx, userID, systemID); err != nil {
		return err
	}
	if in.Raw == "" || len(in.Raw) > 200 {
		return badInput("기호가 올바르지 않습니다")
	}
	if err := cleanText("찾기용 이름", &in.Alias, false, 100); err != nil {
		return err
	}
	if len(in.Data) == 0 {
		in.Data = json.RawMessage("{}")
	}
	if err := checkJSON(in.Data, 4096); err != nil {
		return err
	}
	if in.SameAs == in.Raw {
		in.SameAs = ""
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		var v int
		if err := tx.QueryRowContext(ctx, `SELECT coalesce((SELECT version FROM symbol_meanings WHERE system_id = ? AND raw = ?), 0)`, systemID, in.Raw).Scan(&v); err != nil {
			return err
		}
		if v != in.Version {
			return ErrConflict
		}
		now := d.now()
		if _, err := tx.ExecContext(ctx, `INSERT INTO symbol_meaning_history SELECT system_id, raw, version, data_json, ? FROM symbol_meanings WHERE system_id = ? AND raw = ?`, now, systemID, in.Raw); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO symbol_meanings VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT (system_id, raw) DO UPDATE SET alias = excluded.alias, data_json = excluded.data_json, same_as = excluded.same_as, version = symbol_meanings.version + 1, updated_at = excluded.updated_at`,
			systemID, in.Raw, in.Alias, string(in.Data), in.SameAs, now); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE symbol_systems SET rev = rev + 1, updated_at = ? WHERE id = ?`, now, systemID)
		return err
	})
}

// ---- 글자 줄의 역할 ----

type SymbolLine struct {
	VersionID string          `json:"version_id"`
	Part      int             `json:"part"`
	Line      string          `json:"line"`
	Shape     string          `json:"shape"`
	Hint      string          `json:"hint"`
	Stats     json.RawMessage `json:"stats"`
	Role      string          `json:"role"`
	SystemID  *string         `json:"system_id"`
	Confirmed bool            `json:"confirmed"`
	Spans     []*Span         `json:"spans,omitempty"`
}
type Span struct {
	ID   string `json:"id"`
	From int    `json:"from"`
	To   int    `json:"to"`
	Role string `json:"role"`
}

const lineSelect = `SELECT l.version_id, l.part, l.line, l.shape, l.hint, l.stats_json, l.role, l.system_id, l.confirmed_at IS NOT NULL FROM symbol_lines l`

func scanLine(r *sql.Rows) (*SymbolLine, error) {
	l, s := &SymbolLine{}, ""
	err := r.Scan(&l.VersionID, &l.Part, &l.Line, &l.Shape, &l.Hint, &s, &l.Role, &l.SystemID, &l.Confirmed)
	l.Stats = json.RawMessage(s)
	return l, err
}

// LineGroup 은 표기 유형이 같은 곡의 묶음이다.
type LineGroup struct {
	Shape     string                `json:"shape"`
	Hint      string                `json:"hint"`
	Songs     int                   `json:"songs"`
	Count     int                   `json:"count"`
	Confirmed int                   `json:"confirmed"`
	Top       []notation.TokenCount `json:"top"`
	Items     []*GroupItem          `json:"items"`
}
type GroupItem struct {
	SymbolLine
	PieceID string `json:"piece_id"`
	Title   string `json:"title"`
	ScoreID string `json:"score_id"`
	Scanned bool   `json:"scanned"` // 사람이 아직 확인하지 않은 인식본
}

// LineGroups 는 전체 스캔 결과를 표기 유형별로 묶는다.
func (d *DB) LineGroups(ctx context.Context, userID string) ([]*LineGroup, error) {
	items, err := queryAll(ctx, d, func(r *sql.Rows) (*GroupItem, error) {
		g, s := &GroupItem{}, ""
		err := r.Scan(&g.VersionID, &g.Part, &g.Line, &g.Shape, &g.Hint, &s, &g.Role, &g.SystemID, &g.Confirmed, &g.PieceID, &g.Title, &g.ScoreID, &g.Scanned)
		g.Stats = json.RawMessage(s)
		return g, err
	}, `SELECT l.version_id, l.part, l.line, l.shape, l.hint, l.stats_json, l.role, l.system_id, l.confirmed_at IS NOT NULL, p.id, p.title, s.id, v.origin = 'omr' AND v.reviewed = 0
		FROM symbol_lines l JOIN score_versions v ON v.id = l.version_id JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id
		WHERE v.owner_id = ? AND v.is_current = 1 AND s.trashed_at IS NULL AND p.trashed_at IS NULL AND s.arranged_from IS NULL AND s.instrument IN ('', 'haegum') ORDER BY p.title, l.part, l.line`, userID)
	if err != nil {
		return nil, err
	}
	m := map[string]*LineGroup{}
	tops := map[string]map[string]int{}
	songs := map[string]map[string]bool{}
	out := []*LineGroup{}
	for _, it := range items {
		g := m[it.Shape]
		if g == nil {
			g = &LineGroup{Shape: it.Shape, Hint: it.Hint}
			m[it.Shape], tops[it.Shape], songs[it.Shape] = g, map[string]int{}, map[string]bool{}
			out = append(out, g)
		}
		var st notation.LineStat
		json.Unmarshal(it.Stats, &st)
		g.Count += st.Count
		for _, t := range st.Top {
			tops[it.Shape][t.Raw] += t.N
		}
		songs[it.Shape][it.PieceID] = true
		if it.Confirmed {
			g.Confirmed++
		}
		g.Items = append(g.Items, it)
	}
	for _, g := range out {
		g.Songs = len(songs[g.Shape])
		for r, n := range tops[g.Shape] {
			g.Top = append(g.Top, notation.TokenCount{Raw: r, N: n})
		}
		sort.Slice(g.Top, func(i, j int) bool {
			return g.Top[i].N > g.Top[j].N || g.Top[i].N == g.Top[j].N && g.Top[i].Raw < g.Top[j].Raw
		})
		if len(g.Top) > 30 {
			g.Top = g.Top[:30]
		}
	}
	rank := map[string]int{"symbol": 0, "fingering": 1, "bow": 2, "": 3, "solfege": 4, "lyric": 5}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if rank[a.Hint] != rank[b.Hint] {
			return rank[a.Hint] < rank[b.Hint]
		}
		return a.Songs > b.Songs
	})
	return out, nil
}

type AssignInput struct {
	Lines []struct {
		VersionID string `json:"version_id"`
		LineKey
	} `json:"lines"`
	Role     string  `json:"role"`
	SystemID *string `json:"system_id"`
	From     *int    `json:"from"` // 마디 구간만 다르게 정할 때
	To       *int    `json:"to"`
}

var roles = map[string]bool{"lyric": true, "solfege": true, "fingering": true, "bow": true, "other": true, "unknown": true}

// AssignLines 는 고른 줄의 역할을 한 번에 정한다. unknown 은 확인을 거둔다.
func (d *DB) AssignLines(ctx context.Context, userID string, in AssignInput) (int, error) {
	if !roles[in.Role] {
		return 0, badInput("줄의 역할이 올바르지 않습니다")
	}
	if len(in.Lines) == 0 || len(in.Lines) > 3000 {
		return 0, badInput("역할을 정할 줄을 골라 주세요")
	}
	need := in.Role == "fingering" || in.Role == "bow" || in.Role == "other"
	if need {
		if in.SystemID == nil {
			return 0, badInput("표기 체계를 골라 주세요")
		}
		if _, err := d.System(ctx, userID, *in.SystemID); err != nil {
			return 0, err
		}
	} else {
		in.SystemID = nil
	}
	n := 0
	err := d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		touched := map[string]bool{}
		for _, l := range in.Lines {
			var old *string
			err := tx.QueryRowContext(ctx, `SELECT l.system_id FROM symbol_lines l JOIN score_versions v ON v.id = l.version_id WHERE l.version_id = ? AND l.part = ? AND l.line = ? AND v.owner_id = ?`, l.VersionID, l.Part, l.Line, userID).Scan(&old)
			if err == sql.ErrNoRows {
				return ErrNotFound
			}
			if err != nil {
				return err
			}
			if old != nil {
				touched[*old] = true
			}
			if in.From != nil && in.To != nil {
				if *in.To < *in.From || *in.From < 0 {
					return badInput("마디 구간이 올바르지 않습니다")
				}
				if _, err := tx.ExecContext(ctx, `DELETE FROM symbol_spans WHERE version_id = ? AND part = ? AND line = ? AND from_m <= ? AND to_m >= ?`, l.VersionID, l.Part, l.Line, *in.To, *in.From); err != nil {
					return err
				}
				_, err = tx.ExecContext(ctx, `INSERT INTO symbol_spans VALUES (?, ?, ?, ?, ?, ?, ?)`, newID(), l.VersionID, l.Part, l.Line, *in.From, *in.To, in.Role)
			} else {
				var at *int64
				if in.Role != "unknown" {
					at = &now
				}
				_, err = tx.ExecContext(ctx, `UPDATE symbol_lines SET role = ?, system_id = ?, confirmed_at = ? WHERE version_id = ? AND part = ? AND line = ?`, in.Role, in.SystemID, at, l.VersionID, l.Part, l.Line)
			}
			if err != nil {
				return err
			}
			n++
			if err := d.refreshItem(ctx, tx, l.VersionID); err != nil {
				return err
			}
			if err := d.indexCases(ctx, tx, userID, l.VersionID); err != nil {
				return err
			}
		}
		if in.SystemID != nil {
			touched[*in.SystemID] = true
		}
		for id := range touched {
			if _, err := tx.ExecContext(ctx, `UPDATE symbol_systems SET rev = rev + 1, updated_at = ? WHERE id = ?`, now, id); err != nil {
				return err
			}
		}
		return nil
	})
	return n, err
}

// refreshItem 은 기호 확인이 끝난 등록 파일을 사용 가능으로 바꾼다.
func (d *DB) refreshItem(ctx context.Context, tx *sql.Tx, versionID string) error {
	var reviewed bool
	if err := tx.QueryRowContext(ctx, `SELECT reviewed FROM score_versions WHERE id = ?`, versionID).Scan(&reviewed); err != nil {
		return err
	}
	st, err := itemState(ctx, tx, versionID, reviewed)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE import_items SET state = ?, updated_at = ? WHERE state IN ('review', 'ready') AND score_id = (SELECT score_id FROM score_versions WHERE id = ?)`, st, d.now(), versionID)
	return err
}

// ---- 사례 색인 ----

// indexCases 는 판본 하나의 사례를 다시 만든다. 확인한 운지 줄과 '내 사전에 반영' 한 운지만 들어간다.
// 휴지통, 지난 판, 다른 악기로 바꾼 판, 검토하지 않은 인식본은 빼고, 추천을 그대로 받아 넣은 운지도 넣지 않는다.
func (d *DB) indexCases(ctx context.Context, tx *sql.Tx, userID, versionID string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM dict_cases WHERE version_id = ?`, versionID); err != nil {
		return err
	}
	var gz []byte
	var piece, print, analysis, parts string
	err := tx.QueryRowContext(ctx, `SELECT v.xml_gz, s.piece_id, i.analysis_json, s.parts_json FROM score_versions v JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id JOIN version_index i ON i.version_id = v.id
		WHERE v.id = ? AND v.owner_id = ? AND v.is_current = 1 AND s.trashed_at IS NULL AND p.trashed_at IS NULL AND s.instrument IN ('', 'haegum') AND s.arranged_from IS NULL AND NOT (v.origin = 'omr' AND v.reviewed = 0)
		AND (EXISTS (SELECT 1 FROM symbol_lines l WHERE l.version_id = v.id AND l.confirmed_at IS NOT NULL AND l.role = 'fingering') OR EXISTS (SELECT 1 FROM symbol_spans x WHERE x.version_id = v.id AND x.role = 'fingering') OR EXISTS (SELECT 1 FROM fingerings f WHERE f.version_id = v.id AND f.learned = 1))`, versionID, userID).Scan(&gz, &piece, &analysis, &parts)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	xml, err := unpack(gz)
	if err != nil {
		return err
	}
	doc, err := notation.ParseXML(xml)
	if err != nil {
		return nil
	}
	var a notation.Analysis
	json.Unmarshal([]byte(analysis), &a)
	print = a.Print
	type mark struct{ system, raw, source string }
	at := map[string]mark{}
	list, err := originals(ctx, tx, versionID)
	if err != nil {
		return err
	}
	for _, o := range list {
		if o.Role == "fingering" && o.Confirmed && o.System != "" && !isHold(o.Raw) {
			at[o.NoteID] = mark{o.System, o.Raw, "original"}
		}
	}
	own, err := queryAll(ctx, tx, func(r *sql.Rows) (m [3]string, err error) { return m, r.Scan(&m[0], &m[1], &m[2]) }, `SELECT note_id, system_id, raw FROM fingerings WHERE user_id = ? AND version_id = ? AND learned = 1 AND state = 'ok'`, userID, versionID)
	if err != nil {
		return err
	}
	for _, m := range own {
		at[m[0]] = mark{m[1], m[2], "user"}
	}
	ins, err := tx.PrepareContext(ctx, `INSERT OR REPLACE INTO dict_cases VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer ins.Close()
	for p := range doc.Parts {
		for _, s := range fingering.Spots(doc, p) {
			m, ok := at[s.NoteID]
			if !ok {
				continue
			}
			prev := at[s.PrevID].raw
			if _, err := ins.ExecContext(ctx, m.system, versionID, s.NoteID, piece, print, s.Measure, s.Midi, s.Prev, s.Next, prev, s.Beat, s.Fifths, m.raw, m.source); err != nil {
				return err
			}
		}
	}
	return nil
}

// isHold 는 앞 운지를 이어 간다는 긴 줄처럼 보이는 글자다. 빈칸도 아니고 새 운지도 아니어서 사례로 세지 않는다.
func isHold(raw string) bool { return notation.Class(raw) == "긴줄" }

type original struct {
	NoteID    string
	Line      string
	Raw       string
	Role      string
	System    string
	Hint      string
	Confirmed bool
}

// originals 는 음표마다 원본에 적힌 글자와 그 역할이다. 구간별 역할이 있으면 그것을 따른다.
func originals(ctx context.Context, q querier, versionID string) ([]original, error) {
	return queryAll(ctx, q, func(r *sql.Rows) (o original, err error) {
		return o, r.Scan(&o.NoteID, &o.Line, &o.Raw, &o.Role, &o.System, &o.Hint, &o.Confirmed)
	}, `SELECT x.note_id, x.line, x.raw, coalesce(p.role, l.role), coalesce(l.system_id, ''), l.hint, l.confirmed_at IS NOT NULL OR p.role IS NOT NULL
		FROM symbols x JOIN symbol_lines l ON l.version_id = x.version_id AND l.part = x.part AND l.line = x.line
		LEFT JOIN symbol_spans p ON p.version_id = x.version_id AND p.part = x.part AND p.line = x.line AND x.measure BETWEEN p.from_m AND p.to_m
		WHERE x.version_id = ? AND x.note_id <> '' ORDER BY x.seq`, versionID)
}

// RebuildDict 는 원본 기호와 확인 기록에서 사례 색인을 처음부터 다시 만든다.
func (d *DB) RebuildDict(ctx context.Context, userID string) (int, error) {
	ids, err := queryAll(ctx, d, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `SELECT v.id FROM score_versions v JOIN scores s ON s.id = v.score_id WHERE v.owner_id = ? AND v.is_current = 1 AND s.trashed_at IS NULL`, userID)
	if err != nil {
		return 0, err
	}
	if _, err := d.ExecContext(ctx, `DELETE FROM dict_cases WHERE system_id IN (SELECT id FROM symbol_systems WHERE user_id = ?)`, userID); err != nil {
		return 0, err
	}
	for _, id := range ids {
		if err := d.tx(ctx, func(tx *sql.Tx) error { return d.indexCases(ctx, tx, userID, id) }); err != nil {
			return 0, err
		}
	}
	if _, err := d.ExecContext(ctx, `UPDATE symbol_systems SET rev = rev + 1, updated_at = ? WHERE user_id = ?`, d.now(), userID); err != nil {
		return 0, err
	}
	var n int
	return n, d.QueryRowContext(ctx, `SELECT count(*) FROM dict_cases WHERE system_id IN (SELECT id FROM symbol_systems WHERE user_id = ?)`, userID).Scan(&n)
}

// loadDict 는 사례를 읽어 추천할 준비를 한다. 같은 곡이거나 선율 지문이 같으면 한 출처로 묶는다.
func (d *DB) loadDict(ctx context.Context, userID, systemID string) (*fingering.Dict, error) {
	cases, err := queryAll(ctx, d, func(r *sql.Rows) (*fingering.Case, error) {
		c := &fingering.Case{}
		return c, r.Scan(&c.VersionID, &c.NoteID, &c.PieceID, &c.Origin, &c.Title, &c.Measure, &c.Midi, &c.Prev, &c.Next, &c.PrevRaw, &c.Beat, &c.Fifths, &c.Raw, &c.User)
	}, `SELECT c.version_id, c.note_id, c.piece_id, c.print, p.title, c.measure, c.midi, c.prev_iv, c.next_iv, c.prev_raw, c.beat, c.fifths, c.raw, c.source = 'user' FROM dict_cases c JOIN symbol_systems y ON y.id = c.system_id JOIN pieces p ON p.id = c.piece_id
		JOIN score_versions v ON v.id = c.version_id JOIN scores s ON s.id = v.score_id
		WHERE c.system_id = ? AND y.user_id = ? AND v.is_current = 1 AND s.trashed_at IS NULL AND p.trashed_at IS NULL`, systemID, userID)
	if err != nil {
		return nil, err
	}
	up := map[string]string{}
	var root func(string) string
	root = func(k string) string {
		if up[k] == "" || up[k] == k {
			return k
		}
		up[k] = root(up[k])
		return up[k]
	}
	for _, c := range cases {
		a, b := root("p:"+c.PieceID), "p:"+c.PieceID
		if c.Origin != "" {
			b = root("m:" + c.Origin)
		}
		if a != b {
			up[b] = a
		}
	}
	for _, c := range cases {
		c.Origin = root("p:" + c.PieceID)
	}
	dict := fingering.NewDict(cases)
	dict.Same = map[string]string{}
	pairs, err := queryAll(ctx, d, func(r *sql.Rows) (p [2]string, err error) { return p, r.Scan(&p[0], &p[1]) }, `SELECT raw, same_as FROM symbol_meanings WHERE system_id = ? AND same_as <> ''`, systemID)
	if err != nil {
		return nil, err
	}
	for _, p := range pairs {
		a, b := p[0], p[1]
		if b < a {
			a, b = b, a
		}
		dict.Same[b] = a
	}
	var tuning string
	if err := d.QueryRowContext(ctx, `SELECT tuning_json FROM symbol_systems WHERE id = ?`, systemID).Scan(&tuning); err != nil {
		return nil, err
	}
	var t struct {
		Inner, Outer int
	}
	if json.Unmarshal([]byte(tuning), &t) == nil && t.Inner > 0 && t.Outer > 0 {
		dict.Low = min(t.Inner, t.Outer)
	}
	return dict, nil
}

type CaseRow struct {
	VersionID string `json:"version_id"`
	ScoreID   string `json:"score_id"`
	PieceID   string `json:"piece_id"`
	Title     string `json:"title"`
	NoteID    string `json:"note_id"`
	Measure   int    `json:"measure"`
	Midi      int    `json:"midi"`
	Prev      *int   `json:"prev"`
	Next      *int   `json:"next"`
	PrevRaw   string `json:"prev_raw"`
	Raw       string `json:"raw"`
	Source    string `json:"source"`
}

// Cases 는 기호나 높이로 사용 사례를 찾는다.
func (d *DB) Cases(ctx context.Context, userID, systemID, raw string, midi, limit int) ([]*CaseRow, error) {
	if _, err := d.System(ctx, userID, systemID); err != nil {
		return nil, err
	}
	return queryAll(ctx, d, func(r *sql.Rows) (*CaseRow, error) {
		c := &CaseRow{}
		return c, r.Scan(&c.VersionID, &c.ScoreID, &c.PieceID, &c.Title, &c.NoteID, &c.Measure, &c.Midi, &c.Prev, &c.Next, &c.PrevRaw, &c.Raw, &c.Source)
	}, `SELECT c.version_id, s.id, c.piece_id, p.title, c.note_id, c.measure, c.midi, c.prev_iv, c.next_iv, c.prev_raw, c.raw, c.source FROM dict_cases c JOIN symbol_systems y ON y.id = c.system_id JOIN pieces p ON p.id = c.piece_id JOIN score_versions v ON v.id = c.version_id JOIN scores s ON s.id = v.score_id
		WHERE c.system_id = ?1 AND y.user_id = ?2 AND (?3 = '' OR c.raw = ?3) AND (?4 = 0 OR c.midi = ?4) ORDER BY p.title, c.measure LIMIT ?5`, systemID, userID, raw, midi, limit)
}

// Evaluate 는 한 곡씩 가리고 맞혀 본 결과다.
func (d *DB) Evaluate(ctx context.Context, userID, systemID string) (*fingering.Eval, error) {
	if _, err := d.System(ctx, userID, systemID); err != nil {
		return nil, err
	}
	dict, err := d.loadDict(ctx, userID, systemID)
	if err != nil {
		return nil, err
	}
	e := dict.Evaluate()
	// 추천으로 넣은 운지가 원본 기호가 있는 음이나, 바꾼 뒤에도 잠겨 있던 음에 닿았는지 실제 기록에서 센다
	err = d.QueryRowContext(ctx, `SELECT count(*) FROM fingerings f WHERE f.user_id = ? AND f.system_id = ? AND f.source = 'apply' AND EXISTS (
		SELECT 1 FROM symbols x JOIN symbol_lines l ON l.version_id = x.version_id AND l.part = x.part AND l.line = x.line
		WHERE x.version_id = f.version_id AND x.note_id = f.note_id AND l.role = 'fingering' AND l.confirmed_at IS NOT NULL)`, userID, systemID).Scan(&e.Overwrite)
	if err != nil {
		return nil, err
	}
	return &e, nil
}

// ---- 백업과 복원 ----

// DictBackup 은 사람이 정한 것만 담는다. 사례 색인은 원본에서 다시 만든다.
type DictBackup struct {
	Format   string         `json:"format"`
	Version  int            `json:"version"`
	SavedAt  int64          `json:"saved_at"`
	Systems  []BackupSystem `json:"systems"`
	Lines    []BackupLine   `json:"lines"`
	Personal []BackupFinger `json:"personal"`
}
type BackupSystem struct {
	Name     string          `json:"name"`
	Kind     string          `json:"kind"`
	Tuning   json.RawMessage `json:"tuning"`
	Meanings []Meaning       `json:"meanings"`
	Chart    []ChartRow      `json:"chart,omitempty"` // 3.3 부터 담는다
}
type BackupLine struct {
	SHA256 string `json:"sha256"` // 원본 파일. 다른 서버에서도 같은 악보를 찾는다
	Title  string `json:"title"`
	LineKey
	Role   string `json:"role"`
	System string `json:"system"`
}
type BackupFinger struct {
	SHA256  string `json:"sha256"`
	Title   string `json:"title"`
	NoteID  string `json:"note_id"`
	Measure int    `json:"measure"`
	Midi    int    `json:"midi"`
	Raw     string `json:"raw"`
	System  string `json:"system"`
	Locked  bool   `json:"locked"`
	Learned bool   `json:"learned"`
	Source  string `json:"source"`
}

const shaOf = `coalesce((SELECT f.sha256 FROM score_files x JOIN files f ON f.id = x.file_id WHERE x.score_id = s.id ORDER BY x.sort_order LIMIT 1), '')`

func (d *DB) BackupDict(ctx context.Context, userID string) (*DictBackup, error) {
	b := &DictBackup{Format: "nuni-music-fingering", Version: 1, SavedAt: d.now()}
	systems, err := d.Systems(ctx, userID)
	if err != nil {
		return nil, err
	}
	for _, s := range systems {
		m, err := queryAll(ctx, d, func(r *sql.Rows) (m Meaning, err error) {
			data := ""
			err = r.Scan(&m.Raw, &m.Alias, &data, &m.SameAs, &m.Version)
			m.Data, m.Known, m.Class = json.RawMessage(data), true, notation.Class(m.Raw)
			return m, err
		}, `SELECT raw, alias, data_json, same_as, version FROM symbol_meanings WHERE system_id = ? ORDER BY raw`, s.ID)
		if err != nil {
			return nil, err
		}
		chart, err := d.Chart(ctx, userID, s.ID)
		if err != nil {
			return nil, err
		}
		b.Systems = append(b.Systems, BackupSystem{s.Name, s.Kind, s.Tuning, m, chart})
	}
	b.Lines, err = queryAll(ctx, d, func(r *sql.Rows) (l BackupLine, err error) {
		return l, r.Scan(&l.SHA256, &l.Title, &l.Part, &l.Line, &l.Role, &l.System)
	}, `SELECT `+shaOf+`, p.title, l.part, l.line, l.role, coalesce(y.name, '') FROM symbol_lines l JOIN score_versions v ON v.id = l.version_id JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id LEFT JOIN symbol_systems y ON y.id = l.system_id
		WHERE v.owner_id = ? AND v.is_current = 1 AND l.confirmed_at IS NOT NULL ORDER BY p.title, l.part, l.line`, userID)
	if err != nil {
		return nil, err
	}
	b.Personal, err = queryAll(ctx, d, func(r *sql.Rows) (f BackupFinger, err error) {
		return f, r.Scan(&f.SHA256, &f.Title, &f.NoteID, &f.Measure, &f.Midi, &f.Raw, &f.System, &f.Locked, &f.Learned, &f.Source)
	}, `SELECT `+shaOf+`, p.title, g.note_id, g.measure, g.midi, g.raw, y.name, g.locked, g.learned, g.source FROM fingerings g JOIN score_versions v ON v.id = g.version_id JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id JOIN symbol_systems y ON y.id = g.system_id
		WHERE g.user_id = ? AND v.is_current = 1 AND g.state = 'ok' ORDER BY p.title, g.measure`, userID)
	return b, err
}

// RestoreReport 는 복원하기 전에 보여 주는 내용이다.
type RestoreReport struct {
	Applied   bool     `json:"applied"`
	Systems   int      `json:"systems"`   // 새로 만드는 표기 체계
	Meanings  int      `json:"meanings"`  // 새로 넣는 뜻
	Same      int      `json:"same"`      // 이미 같은 것
	Conflicts []string `json:"conflicts"` // 지금 값과 달라 그대로 두는 것
	Lost      []string `json:"lost"`      // 원본 악보를 찾지 못한 것
	Lines     int      `json:"lines"`
	Personal  int      `json:"personal"`
	Chart     int      `json:"chart"` // 새로 넣는 운지표의 음
}

// RestoreDict 는 지금 있는 값을 덮어쓰지 않는다. 다른 값은 충돌로 알려 준다.
func (d *DB) RestoreDict(ctx context.Context, userID string, b *DictBackup, apply bool) (*RestoreReport, error) {
	if b.Format != "nuni-music-fingering" || b.Version != 1 {
		return nil, badInput("운지 사전 백업 파일이 아니거나 지원하지 않는 버전입니다")
	}
	rep := &RestoreReport{Applied: apply, Conflicts: []string{}, Lost: []string{}}
	note := func(l *[]string, s string) {
		if len(*l) < 200 {
			*l = append(*l, s)
		}
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		ids := map[string]string{}
		for _, s := range b.Systems {
			var id string
			err := tx.QueryRowContext(ctx, `SELECT id FROM symbol_systems WHERE user_id = ? AND name = ?`, userID, s.Name).Scan(&id)
			if err == sql.ErrNoRows {
				id = newID()
				if s.Kind != "textbook" && s.Kind != "teacher" {
					s.Kind = "personal"
				}
				if len(s.Tuning) == 0 || checkJSON(s.Tuning, 4096) != nil {
					s.Tuning = json.RawMessage("{}")
				}
				rep.Systems++
				_, err = tx.ExecContext(ctx, `INSERT INTO symbol_systems (id, user_id, name, kind, tuning_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, id, userID, s.Name, s.Kind, string(s.Tuning), now, now)
			}
			if err != nil {
				return err
			}
			ids[s.Name] = id
			for _, c := range s.Chart {
				if c.Midi < 0 || c.Midi > 127 || !cleanMark(&c.Raw) || !cleanMark(&c.Alt) || c.Raw == "" {
					continue
				}
				old, err := queryOne(ctx, tx, scanChart, `SELECT midi, raw, alt FROM finger_charts WHERE system_id = ? AND midi = ?`, id, c.Midi)
				switch {
				case err == ErrNotFound:
					rep.Chart++
					if _, err := tx.ExecContext(ctx, `INSERT INTO finger_charts VALUES (?, ?, ?, ?, ?)`, id, c.Midi, c.Raw, c.Alt, now); err != nil {
						return err
					}
				case err != nil:
					return err
				case old == c:
					rep.Same++
				default:
					note(&rep.Conflicts, s.Name+"의 운지표에서 "+notation.Name(c.Midi)+" 운지가 지금과 다릅니다")
				}
			}
			for _, m := range s.Meanings {
				if m.Raw == "" || checkJSON(m.Data, 4096) != nil {
					continue
				}
				var data, alias, same string
				err := tx.QueryRowContext(ctx, `SELECT data_json, alias, same_as FROM symbol_meanings WHERE system_id = ? AND raw = ?`, id, m.Raw).Scan(&data, &alias, &same)
				switch {
				case err == sql.ErrNoRows:
					rep.Meanings++
					if _, err := tx.ExecContext(ctx, `INSERT INTO symbol_meanings VALUES (?, ?, ?, ?, ?, 1, ?)`, id, m.Raw, m.Alias, string(m.Data), m.SameAs, now); err != nil {
						return err
					}
				case err != nil:
					return err
				case data == string(m.Data) && alias == m.Alias && same == m.SameAs:
					rep.Same++
				default:
					note(&rep.Conflicts, s.Name+"의 ‘"+m.Raw+"’ 뜻이 지금과 다릅니다")
				}
			}
		}
		find := func(sha string) (string, error) {
			var v string
			err := tx.QueryRowContext(ctx, `SELECT v.id FROM files f JOIN score_files x ON x.file_id = f.id JOIN scores s ON s.id = x.score_id JOIN score_versions v ON v.score_id = s.id AND v.is_current = 1 WHERE f.owner_id = ? AND f.sha256 = ? AND f.sha256 <> '' AND s.trashed_at IS NULL LIMIT 1`, userID, sha).Scan(&v)
			if err == sql.ErrNoRows {
				return "", nil
			}
			return v, err
		}
		touched := map[string]bool{}
		lost := map[string]bool{}
		for _, l := range b.Lines {
			v, err := find(l.SHA256)
			if err != nil {
				return err
			}
			if v == "" {
				if !lost[l.Title] {
					lost[l.Title] = true
					note(&rep.Lost, l.Title)
				}
				continue
			}
			var role string
			var done bool
			err = tx.QueryRowContext(ctx, `SELECT role, confirmed_at IS NOT NULL FROM symbol_lines WHERE version_id = ? AND part = ? AND line = ?`, v, l.Part, l.Line).Scan(&role, &done)
			if err == sql.ErrNoRows || !roles[l.Role] {
				continue
			}
			if err != nil {
				return err
			}
			if done {
				if role == l.Role {
					rep.Same++
				} else {
					note(&rep.Conflicts, l.Title+"의 글자 줄 역할이 지금과 다릅니다")
				}
				continue
			}
			var sys *string
			if id := ids[l.System]; id != "" {
				sys = &id
			}
			rep.Lines++
			touched[v] = true
			if _, err := tx.ExecContext(ctx, `UPDATE symbol_lines SET role = ?, system_id = ?, confirmed_at = ? WHERE version_id = ? AND part = ? AND line = ?`, l.Role, sys, now, v, l.Part, l.Line); err != nil {
				return err
			}
		}
		for _, f := range b.Personal {
			v, err := find(f.SHA256)
			if err != nil {
				return err
			}
			if v == "" || ids[f.System] == "" {
				if !lost[f.Title] {
					lost[f.Title] = true
					note(&rep.Lost, f.Title)
				}
				continue
			}
			var raw string
			err = tx.QueryRowContext(ctx, `SELECT raw FROM fingerings WHERE user_id = ? AND version_id = ? AND note_id = ?`, userID, v, f.NoteID).Scan(&raw)
			if err == nil {
				if raw == f.Raw {
					rep.Same++
				} else {
					note(&rep.Conflicts, f.Title+"의 음표 운지가 지금과 다릅니다")
				}
				continue
			}
			if err != sql.ErrNoRows {
				return err
			}
			if f.Source != "manual" && f.Source != "apply" {
				f.Source = "manual"
			}
			rep.Personal++
			touched[v] = true
			rev, err := bumpLayer(ctx, tx, userID, v)
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO fingerings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?)`, userID, v, f.NoteID, ids[f.System], f.Measure, f.Midi, f.Raw, f.Source, f.Locked, f.Learned, rev, now); err != nil {
				return err
			}
		}
		if !apply {
			return errDry
		}
		for v := range touched {
			if err := d.indexCases(ctx, tx, userID, v); err != nil {
				return err
			}
			if err := d.refreshItem(ctx, tx, v); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `UPDATE symbol_systems SET rev = rev + 1, updated_at = ? WHERE user_id = ?`, now, userID)
		return err
	})
	if err == errDry {
		err = nil
	}
	return rep, err
}

// DictCSV 는 눈으로 검토할 표다. 되읽는 형식은 JSON 이다.
func (d *DB) DictCSV(ctx context.Context, userID, systemID string) (rows [][]string, err error) {
	rows = [][]string{{"기호", "찾기용 이름", "모양", "나온 횟수", "곡 수", "줄", "손가락", "포지션", "활", "주법", "설명", "바꿔 쓰는 기호"}}
	list, err := d.Meanings(ctx, userID, systemID)
	if err != nil {
		return nil, err
	}
	for _, m := range list {
		var v map[string]any
		json.Unmarshal(m.Data, &v)
		s := func(k string) string { x, _ := v[k].(string); return safeCell(x) }
		rows = append(rows, []string{safeCell(m.Raw), safeCell(m.Alias), m.Class, itoa(m.Count), itoa(m.Songs), s("string"), s("finger"), s("position"), s("bow"), s("technique"), s("text"), safeCell(m.SameAs)})
	}
	return rows, nil
}

// safeCell 은 표 계산 프로그램이 수식으로 읽지 않게 한다.
func safeCell(s string) string {
	if s != "" && strings.ContainsRune("=+-@\t", rune(s[0])) {
		return "'" + s
	}
	return s
}
