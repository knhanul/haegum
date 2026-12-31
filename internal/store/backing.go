package store

import (
	"context"
	"database/sql"
	"encoding/json"
)

// 반주 음원과 저장한 편곡 다시 열기.

type Backing struct {
	ID         string          `json:"id"`
	ScoreID    string          `json:"score_id"`
	FileID     string          `json:"file_id"`
	Name       string          `json:"name"`
	Visits     int             `json:"visits"` // 맞출 때의 연주 마디 수. 지금 악보와 다르면 다시 맞춰야 한다
	Sync       json.RawMessage `json:"sync"`
	DurationMS int64           `json:"duration_ms"`
	State      string          `json:"state"` // ready missing
	Key        int             `json:"key"`   // 이 음원을 맞춘 판이 원본에서 옮긴 반음 수
	UpdatedAt  int64           `json:"updated_at"`
}

type BackingInput struct {
	ScoreID    string          `json:"score_id"`
	FileID     string          `json:"file_id"`
	Name       *string         `json:"name"`
	Visits     *int            `json:"visits"`
	Sync       json.RawMessage `json:"sync"`
	DurationMS int64           `json:"duration_ms"`
}

const backingSelect = `SELECT b.id, b.score_id, b.file_id, b.name, b.visits, b.sync_json, b.duration_ms, f.state, CAST(coalesce(json_extract(s.arrange_json, '$.key'), 0) AS INTEGER), b.updated_at FROM score_backings b JOIN files f ON f.id = b.file_id JOIN scores s ON s.id = b.score_id`

func scanBacking(r *sql.Rows) (*Backing, error) {
	b, sync := &Backing{}, ""
	err := r.Scan(&b.ID, &b.ScoreID, &b.FileID, &b.Name, &b.Visits, &sync, &b.DurationMS, &b.State, &b.Key, &b.UpdatedAt)
	b.Sync = json.RawMessage(sync)
	return b, err
}

func (in *BackingInput) check() error {
	if err := cleanText("음원 이름", in.Name, true, 200); err != nil {
		return err
	}
	if in.Visits != nil && (*in.Visits < 1 || *in.Visits > 5001) {
		return badInput("마디 수가 올바르지 않습니다")
	}
	if len(in.Sync) == 0 {
		return nil
	}
	var pts [][2]float64
	if len(in.Sync) > 256<<10 || json.Unmarshal(in.Sync, &pts) != nil || pts == nil {
		return badInput("맞춘 자리의 형식이 올바르지 않습니다")
	}
	for i, p := range pts {
		if p[0] < 0 || p[0] > 5001 || p[1] < 0 || p[1] > 24*3600_000 || i > 0 && (p[0] <= pts[i-1][0] || p[1] <= pts[i-1][1]) {
			return badInput("맞춘 자리는 앞에서 뒤로 차례대로여야 합니다")
		}
	}
	return nil
}

// Backings 는 같은 곡의 악보가 함께 쓰는 음원을 모두 준다. 첼로판에서도 원본에 넣은 반주를 쓴다.
func (d *DB) Backings(ctx context.Context, userID, scoreID string) ([]*Backing, error) {
	if err := visibleScore(ctx, d, userID, scoreID); err != nil {
		return nil, err
	}
	return queryAll(ctx, d, scanBacking, backingSelect+` WHERE b.user_id = ? AND s.trashed_at IS NULL AND s.piece_id = (SELECT piece_id FROM scores WHERE id = ?) ORDER BY b.score_id <> ?, b.created_at`, userID, scoreID, scoreID)
}

func (d *DB) Backing(ctx context.Context, userID, id string) (*Backing, error) {
	return queryOne(ctx, d, scanBacking, backingSelect+` WHERE b.id = ? AND b.user_id = ?`, id, userID)
}

func (d *DB) AddBacking(ctx context.Context, userID string, in BackingInput) (*Backing, error) {
	if err := in.check(); err != nil {
		return nil, err
	}
	if in.Name == nil || in.Visits == nil || in.DurationMS <= 0 || in.DurationMS > 24*3600_000 {
		return nil, badInput("음원 이름과 길이가 필요합니다")
	}
	if len(in.Sync) == 0 {
		in.Sync = json.RawMessage("[]")
	}
	id, now := newID(), d.now()
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if err := visibleScore(ctx, tx, userID, in.ScoreID); err != nil {
			return err
		}
		if err := exists(ctx, tx, "음원 파일", `SELECT count(*) FROM files WHERE id = ?1 AND owner_id = ?2 AND kind = 'recording' AND state = 'ready' AND NOT EXISTS (SELECT 1 FROM recordings r WHERE r.file_id = ?1)`, in.FileID, userID); err != nil {
			return err
		}
		// 응답을 받지 못해 다시 보낸 저장은 처음 것을 돌려준다
		if err := tx.QueryRowContext(ctx, `SELECT id FROM score_backings WHERE file_id = ?`, in.FileID).Scan(&id); err != sql.ErrNoRows {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO score_backings (id, user_id, score_id, file_id, name, visits, sync_json, duration_ms, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			id, userID, in.ScoreID, in.FileID, *in.Name, *in.Visits, string(in.Sync), in.DurationMS, now, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	return d.Backing(ctx, userID, id)
}

func (d *DB) UpdateBacking(ctx context.Context, userID, id string, in BackingInput) (*Backing, error) {
	if err := in.check(); err != nil {
		return nil, err
	}
	var sync any
	if len(in.Sync) > 0 {
		sync = string(in.Sync)
	}
	if err := mustChange(d.ExecContext(ctx, `UPDATE score_backings SET name = coalesce(?, name), visits = coalesce(?, visits), sync_json = coalesce(?, sync_json), updated_at = ? WHERE id = ? AND user_id = ?`, in.Name, in.Visits, sync, d.now(), id, userID)); err != nil {
		return nil, err
	}
	return d.Backing(ctx, userID, id)
}

// DeleteBacking 은 음원 기록을 지우고, 이어서 지울 파일 ID 를 돌려준다.
func (d *DB) DeleteBacking(ctx context.Context, userID, id string) (file string, err error) {
	err = d.tx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `DELETE FROM score_backings WHERE id = ? AND user_id = ? RETURNING file_id`, id, userID).Scan(&file)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM files WHERE id = ? AND owner_id = ?`, file, userID)
		return err
	})
	return file, err
}

// ---- 저장한 편곡 ----

type Arrangement struct {
	ScoreID       string          `json:"score_id"`
	Title         string          `json:"title"`
	VersionID     string          `json:"version_id"`     // 편곡할 때의 원본 판
	SourceScore   string          `json:"source_score"`   // 원본 악보
	SourceCurrent *string         `json:"source_current"` // 원본이 지금 쓰는 판
	Current       *string         `json:"current"`        // 이 편곡이 지금 쓰는 판
	Edited        bool            `json:"edited"`         // 저장한 뒤 악보에서 손으로 고쳤다
	Settings      json.RawMessage `json:"settings"`
}

func (d *DB) Arrangement(ctx context.Context, userID, scoreID string) (*Arrangement, error) {
	return queryOne(ctx, d, func(r *sql.Rows) (*Arrangement, error) {
		a, s := &Arrangement{}, ""
		err := r.Scan(&a.ScoreID, &a.Title, &a.VersionID, &a.SourceScore, &a.SourceCurrent, &a.Current, &a.Edited, &s)
		a.Settings = json.RawMessage(s)
		return a, err
	}, `SELECT s.id, s.title, v.id, v.score_id, (SELECT id FROM score_versions c WHERE c.score_id = v.score_id AND c.owner_id = ?1 AND c.is_current = 1), m.id, coalesce(m.origin <> 'import', 0), s.arrange_json
		FROM scores s JOIN score_versions v ON v.id = s.arranged_from AND v.owner_id = ?1 LEFT JOIN score_versions m ON m.score_id = s.id AND m.owner_id = ?1 AND m.is_current = 1
		WHERE s.id = ?2 AND s.owner_id = ?1 AND s.trashed_at IS NULL`, userID, scoreID)
}

// Rearrange 는 저장한 편곡을 새 설정으로 고쳐 새 판으로 쌓는다. 앞의 판은 그대로 남는다.
func (d *DB) Rearrange(ctx context.Context, userID, scoreID string, in ArrangeInput, xml []byte) error {
	if err := in.check(); err != nil {
		return err
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		var cur *string
		err := tx.QueryRowContext(ctx, `SELECT (SELECT id FROM score_versions m WHERE m.score_id = s.id AND m.owner_id = ?1 AND m.is_current = 1)
			FROM scores s JOIN score_versions v ON v.id = ?3 AND v.owner_id = ?1 JOIN scores o ON o.id = v.score_id AND o.piece_id = s.piece_id
			WHERE s.id = ?2 AND s.owner_id = ?1 AND s.trashed_at IS NULL AND (s.arranged_from IS NOT NULL OR s.arrange_json <> '{}') AND v.score_id <> s.id`, userID, scoreID, in.VersionID).Scan(&cur)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if in.ParentID == nil || cur == nil || *cur != *in.ParentID {
			return ErrConflict
		}
		if _, err := tx.ExecContext(ctx, `UPDATE scores SET title = ?, instrument = ?, arranged_from = ?, arrange_json = ?, updated_at = ? WHERE id = ?`, in.Title, in.Instrument, in.VersionID, string(in.Settings), d.now(), scoreID); err != nil {
			return err
		}
		_, _, err = d.addVersion(ctx, tx, userID, scoreID, VersionInput{XML: xml, ParentID: in.ParentID, Origin: "import", Label: "편곡 고침", Reviewed: true, Current: true})
		return err
	})
}
