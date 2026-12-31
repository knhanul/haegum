package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"github.com/knhanul/haegum/internal/notation"
)

// 판본 색인: 분석, 기호의 자리, 글자 줄. 원본에서 언제든 다시 만들 수 있다.

type indexInput struct {
	Original *notation.Doc // MuseScore 원본. 있으면 기호를 원본에서 읽는다
	Settings string
	Engine   string
}

// indexVersion 은 판본을 분석해 색인을 새로 쓴다. 사람이 정한 줄 역할은 같은 자리에서 이어받는다.
func (d *DB) indexVersion(ctx context.Context, tx *sql.Tx, versionID string, xml []byte, in indexInput) (*notation.Analysis, *notation.Report, error) {
	doc, err := notation.ParseXML(xml)
	if err != nil {
		return nil, nil, badInput("악보를 분석하지 못했습니다")
	}
	src := doc
	report, reportText := (*notation.Report)(nil), ""
	ids := map[string]string{}
	if in.Original != nil {
		src = in.Original
		report, ids = notation.Compare(in.Original, doc)
		b, _ := json.Marshal(report)
		reportText = string(b)
	}
	a := notation.Analyze(src)
	if in.Original != nil { // 음표를 쓰는 화면은 변환본을 보므로 파트 수가 다르면 변환본의 분석을 쓴다
		if x := notation.Analyze(doc); len(x.Parts) != len(a.Parts) {
			for i := range x.Parts {
				if i < len(a.Parts) {
					x.Parts[i].Hidden, x.Parts[i].Muted = a.Parts[i].Hidden, a.Parts[i].Muted
				}
			}
			a = x
		}
	}
	var parent *string
	if err := tx.QueryRowContext(ctx, `SELECT parent_id FROM score_versions WHERE id = ?`, versionID).Scan(&parent); err != nil {
		return nil, nil, err
	}
	b, _ := json.Marshal(a)
	if _, err := tx.ExecContext(ctx, `INSERT INTO version_index VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (version_id) DO UPDATE SET analysis_json = excluded.analysis_json, report_json = CASE WHEN excluded.report_json = '' THEN version_index.report_json ELSE excluded.report_json END, built_at = excluded.built_at`,
		versionID, string(b), reportText, in.Settings, in.Engine, d.now()); err != nil {
		return nil, nil, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM symbols WHERE version_id = ?`, versionID); err != nil {
		return nil, nil, err
	}
	ins, err := tx.PrepareContext(ctx, `INSERT INTO symbols VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return nil, nil, err
	}
	defer ins.Close()
	seq := 0
	for _, e := range src.Events {
		note := e.ID
		if in.Original != nil {
			note = ids[e.ID]
		}
		for _, s := range e.Syms {
			seq++
			if _, err := ins.ExecContext(ctx, versionID, seq, e.Part, e.Staff, e.Voice, e.Measure, e.At.N, e.At.D, e.Chord, e.Grace, e.ID, note, e.Midi, s.Line, s.Raw); err != nil {
				return nil, nil, err
			}
		}
	}
	keep := map[string]bool{}
	for _, l := range a.Lines {
		stats, _ := json.Marshal(l)
		if _, err := tx.ExecContext(ctx, `INSERT INTO symbol_lines (version_id, part, line, shape, hint, stats_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
			ON CONFLICT (version_id, part, line) DO UPDATE SET shape = excluded.shape, hint = excluded.hint, stats_json = excluded.stats_json`, versionID, l.Part, l.Line, l.Shape, l.Hint, string(stats)); err != nil {
			return nil, nil, err
		}
		keep[lineKey(l.Part, l.Line)] = true
		if parent != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE symbol_lines SET (role, system_id, confirmed_at) = (SELECT role, system_id, confirmed_at FROM symbol_lines p WHERE p.version_id = ?1 AND p.part = ?3 AND p.line = ?4)
				WHERE version_id = ?2 AND part = ?3 AND line = ?4 AND confirmed_at IS NULL AND EXISTS (SELECT 1 FROM symbol_lines p WHERE p.version_id = ?1 AND p.part = ?3 AND p.line = ?4 AND p.confirmed_at IS NOT NULL)`, *parent, versionID, l.Part, l.Line); err != nil {
				return nil, nil, err
			}
		}
	}
	old, err := queryAll(ctx, tx, func(r *sql.Rows) (l LineKey, err error) { return l, r.Scan(&l.Part, &l.Line) }, `SELECT part, line FROM symbol_lines WHERE version_id = ?`, versionID)
	if err != nil {
		return nil, nil, err
	}
	for _, l := range old {
		if !keep[lineKey(l.Part, l.Line)] {
			if _, err := tx.ExecContext(ctx, `DELETE FROM symbol_lines WHERE version_id = ? AND part = ? AND line = ?`, versionID, l.Part, l.Line); err != nil {
				return nil, nil, err
			}
		}
	}
	return a, report, nil
}

type LineKey struct {
	Part int    `json:"part"`
	Line string `json:"line"`
}

func lineKey(part int, line string) string { return string(rune('0'+part)) + "/" + line }

// VersionInfo 는 판본의 분석과 변환 비교 결과다.
type VersionInfo struct {
	VersionID string          `json:"version_id"`
	Analysis  json.RawMessage `json:"analysis"`
	Report    json.RawMessage `json:"report"`
	Settings  string          `json:"settings"`
	Engine    string          `json:"engine"`
	Lines     []*SymbolLine   `json:"lines"`
	Parts     json.RawMessage `json:"parts"`
}

// EnsureIndex 는 3.0 전에 만든 판본처럼 색인이 없으면 만든다.
func (d *DB) EnsureIndex(ctx context.Context, userID, versionID string) error {
	var n int
	if err := d.QueryRowContext(ctx, `SELECT count(*) FROM version_index WHERE version_id = ?`, versionID).Scan(&n); err != nil || n > 0 {
		return err
	}
	xml, err := d.VersionXML(ctx, userID, versionID)
	if err != nil {
		return err
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		_, _, err := d.indexVersion(ctx, tx, versionID, xml, indexInput{})
		return err
	})
}

func (d *DB) VersionInfo(ctx context.Context, userID, versionID string) (*VersionInfo, error) {
	if err := d.EnsureIndex(ctx, userID, versionID); err != nil {
		return nil, err
	}
	v := &VersionInfo{VersionID: versionID}
	var a, rep, parts string
	err := d.QueryRowContext(ctx, `SELECT i.analysis_json, i.report_json, i.settings, i.engine, s.parts_json FROM version_index i JOIN score_versions v ON v.id = i.version_id JOIN scores s ON s.id = v.score_id WHERE i.version_id = ? AND v.owner_id = ?`, versionID, userID).Scan(&a, &rep, &v.Settings, &v.Engine, &parts)
	if err == sql.ErrNoRows {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if rep == "" {
		rep = "null"
	}
	v.Analysis, v.Report, v.Parts = json.RawMessage(a), json.RawMessage(rep), json.RawMessage(parts)
	v.Lines, err = queryAll(ctx, d, scanLine, lineSelect+` WHERE l.version_id = ? ORDER BY l.part, l.line`, versionID)
	return v, err
}

// SetParts 는 사용자가 고른 연습 파트와 켜 둘 반주를 저장한다.
func (d *DB) SetParts(ctx context.Context, userID, scoreID string, raw json.RawMessage) error {
	if err := checkJSON(raw, 8192); err != nil {
		return err
	}
	if err := visibleScore(ctx, d, userID, scoreID); err != nil {
		return err
	}
	return mustChange(d.ExecContext(ctx, `UPDATE scores SET parts_json = ?, updated_at = ? WHERE id = ?`, string(raw), d.now(), scoreID))
}

// ScoreFacts 는 도서관의 음역·난이도 검색에 쓰는 요약이다. Title 은 곡 이름으로 알아볼 수 있는 이름이다.
type ScoreFacts struct {
	PieceID    string          `json:"piece_id"`
	ScoreID    string          `json:"score_id"`
	VersionID  string          `json:"version_id"`
	Title      string          `json:"title"`
	SrcFormat  string          `json:"src_format"`
	Instrument string          `json:"instrument"`
	Arranged   bool            `json:"arranged"` // 이 앱에서 편곡해 만든 악보
	Analysis   json.RawMessage `json:"analysis"`
	Unknown    int             `json:"unknown_lines"`
	Marked     int             `json:"marked"`
}

func (d *DB) Facts(ctx context.Context, userID string) ([]*ScoreFacts, error) {
	return queryAll(ctx, d, func(r *sql.Rows) (*ScoreFacts, error) {
		f, a := &ScoreFacts{}, ""
		err := r.Scan(&f.PieceID, &f.ScoreID, &f.VersionID, &f.Title, &f.SrcFormat, &f.Instrument, &f.Arranged, &a, &f.Unknown, &f.Marked)
		f.Analysis = json.RawMessage(a)
		return f, err
	}, `SELECT s.piece_id, s.id, v.id,
		CASE WHEN (s.arranged_from IS NOT NULL OR s.arrange_json <> '{}') OR instr(s.title, p.title) > 0 THEN s.title
			WHEN (SELECT count(*) FROM scores o JOIN score_versions w ON w.score_id = o.id AND w.is_current = 1 WHERE o.piece_id = s.piece_id AND NOT (o.arranged_from IS NOT NULL OR o.arrange_json <> '{}') AND o.trashed_at IS NULL) > 1 THEN p.title || ', ' || s.title
			ELSE p.title END,
		s.src_format, coalesce(nullif(s.instrument, ''), 'haegum'), (s.arranged_from IS NOT NULL OR s.arrange_json <> '{}'), i.analysis_json,
		(SELECT count(*) FROM symbol_lines l WHERE l.version_id = v.id AND l.confirmed_at IS NULL AND l.hint = 'symbol'),
		(SELECT count(*) FROM fingerings f WHERE f.version_id = v.id AND f.user_id = ?1)
		FROM score_versions v JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id JOIN version_index i ON i.version_id = v.id
		WHERE v.owner_id = ?1 AND v.is_current = 1 AND s.trashed_at IS NULL ORDER BY s.sort_order, s.created_at`, userID)
}

// likeEscape 는 LIKE 의 특수 글자를 막는다.
func likeEscape(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}
