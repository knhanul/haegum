package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"

	"github.com/knhanul/haegum/internal/notation"
)

// 편곡, 공연 순서, 펜 필기.

type ArrangeInput struct {
	VersionID  string          `json:"version_id"`
	Title      string          `json:"title"`
	Instrument string          `json:"instrument"`
	Settings   json.RawMessage `json:"settings"` // 음높이, 음자리표, 음색, 이조, 고른 파트. 새로 쓴 성부도 적는다
	Shift      int             `json:"shift"`
	XML        string          `json:"xml"`
	ParentID   *string         `json:"parent_id"` // 고칠 때 보던 판. 그사이 바뀌었으면 거절한다
}

func (in *ArrangeInput) check() error {
	if err := cleanText("편곡 이름", &in.Title, true, 200); err != nil {
		return err
	}
	if in.Instrument == "" || !validInstrument(in.Instrument) || in.Shift < -48 || in.Shift > 48 {
		return badInput("악기와 음높이를 확인해 주세요")
	}
	if len(in.Settings) == 0 {
		in.Settings = json.RawMessage("{}")
	}
	if err := checkJSON(in.Settings, 1<<20); err != nil {
		return err
	}
	return nil
}

// Arrange 는 원본을 그대로 두고 같은 곡에 새 악보를 만든다.
// 해금판이면 개인 운지를 검토 상태로 옮기고, 다른 악기로 바꾼 판에는 해금 운지를 옮기지 않는다.
func (d *DB) Arrange(ctx context.Context, userID string, in ArrangeInput, xml []byte) (scoreID string, err error) {
	if err := in.check(); err != nil {
		return "", err
	}
	doc, err := notation.ParseXML(xml)
	if err != nil {
		return "", badInput("편곡한 악보를 읽지 못했습니다")
	}
	scoreID = newID()
	err = d.tx(ctx, func(tx *sql.Tx) error {
		var piece, from string
		err := tx.QueryRowContext(ctx, `SELECT s.piece_id, s.id FROM score_versions v JOIN scores s ON s.id = v.score_id WHERE v.id = ? AND v.owner_id = ?`, in.VersionID, userID).Scan(&piece, &from)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		now := d.now()
		if _, err := tx.ExecContext(ctx, `INSERT INTO scores (id, piece_id, owner_id, title, edition, format, notation, edited, sort_order, instrument, arranged_from, arrange_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'performance', 'musicxml', 'staff', 1, 600, ?, ?, ?, ?, ?)`,
			scoreID, piece, userID, in.Title, in.Instrument, in.VersionID, string(in.Settings), now, now); err != nil {
			return err
		}
		v, _, err := d.addVersion(ctx, tx, userID, scoreID, VersionInput{XML: xml, Origin: "import", Label: "편곡", Reviewed: true, Current: true})
		if err != nil {
			return err
		}
		if in.Instrument != "haegum" {
			return nil
		}
		// 줄 역할과 개인 운지를 이어받되 높이가 바뀌었으면 다시 확인하게 한다
		if _, err := tx.ExecContext(ctx, `UPDATE symbol_lines SET (role, system_id, confirmed_at) = (SELECT role, system_id, confirmed_at FROM symbol_lines p WHERE p.version_id = ?1 AND p.part = symbol_lines.part AND p.line = symbol_lines.line)
			WHERE version_id = ?2 AND EXISTS (SELECT 1 FROM symbol_lines p WHERE p.version_id = ?1 AND p.part = symbol_lines.part AND p.line = symbol_lines.line AND p.confirmed_at IS NOT NULL)`, in.VersionID, v.ID); err != nil {
			return err
		}
		old, err := queryAll(ctx, tx, scanFinger, fingerSelect+` WHERE user_id = ? AND version_id = ? AND state = 'ok'`, userID, in.VersionID)
		if err != nil || len(old) == 0 {
			return err
		}
		return d.copyFingers(ctx, tx, userID, v.ID, old, doc, in.Shift)
	})
	return scoreID, err
}

// ---- 공연 순서 ----

type Setlist struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	HeldOn    string          `json:"held_on"`
	Items     json.RawMessage `json:"items"` // [{score_id, title, note}]
	Version   int             `json:"version"`
	UpdatedAt int64           `json:"updated_at"`
}

func scanSetlist(r *sql.Rows) (*Setlist, error) {
	s, i := &Setlist{}, ""
	err := r.Scan(&s.ID, &s.Name, &s.HeldOn, &i, &s.Version, &s.UpdatedAt)
	s.Items = json.RawMessage(i)
	return s, err
}

const setlistSelect = `SELECT id, name, held_on, items_json, version, updated_at FROM setlists`

func (d *DB) Setlists(ctx context.Context, userID string) ([]*Setlist, error) {
	return queryAll(ctx, d, scanSetlist, setlistSelect+` WHERE user_id = ? ORDER BY updated_at DESC`, userID)
}

func (d *DB) SaveSetlist(ctx context.Context, userID, id string, in Setlist) (*Setlist, error) {
	if err := cleanText("공연 순서 이름", &in.Name, true, 100); err != nil {
		return nil, err
	}
	if len(in.HeldOn) > 10 {
		return nil, badInput("날짜가 올바르지 않습니다")
	}
	var items []struct {
		ScoreID string `json:"score_id"`
		Title   string `json:"title"`
		Note    string `json:"note"`
	}
	if len(in.Items) == 0 {
		in.Items = json.RawMessage("[]")
	}
	if len(in.Items) > 64<<10 || json.Unmarshal(in.Items, &items) != nil || len(items) > 100 {
		return nil, badInput("곡은 100개까지 넣을 수 있습니다")
	}
	for _, i := range items {
		if err := visibleScore(ctx, d, userID, i.ScoreID); err != nil {
			return nil, badInput("넣을 수 없는 악보가 있습니다")
		}
	}
	b, _ := json.Marshal(items)
	if items == nil {
		b = []byte("[]")
	}
	if id == "" {
		id = newID()
		if _, err := d.ExecContext(ctx, `INSERT INTO setlists (id, user_id, name, held_on, items_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, id, userID, in.Name, in.HeldOn, string(b), d.now()); err != nil {
			return nil, err
		}
	} else if err := mustChange(d.ExecContext(ctx, `UPDATE setlists SET name = ?, held_on = ?, items_json = ?, version = version + 1, updated_at = ? WHERE id = ? AND user_id = ? AND version = ?`, in.Name, in.HeldOn, string(b), d.now(), id, userID, in.Version)); err != nil {
		if err == ErrNotFound {
			if _, e := queryOne(ctx, d, scanSetlist, setlistSelect+` WHERE id = ? AND user_id = ?`, id, userID); e == nil {
				return nil, ErrConflict
			}
		}
		return nil, err
	}
	return queryOne(ctx, d, scanSetlist, setlistSelect+` WHERE id = ? AND user_id = ?`, id, userID)
}

func (d *DB) DeleteSetlist(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `DELETE FROM setlists WHERE id = ? AND user_id = ?`, id, userID))
}

// ---- 펜 필기 ----

type Ink struct {
	Layer     string          `json:"layer"`
	Page      int             `json:"page"`
	Strokes   json.RawMessage `json:"strokes"`
	Version   int             `json:"version"`
	UpdatedAt int64           `json:"updated_at"`
}

func (d *DB) Inks(ctx context.Context, userID, scoreID string) ([]*Ink, error) {
	if err := visibleScore(ctx, d, userID, scoreID); err != nil {
		return nil, err
	}
	return queryAll(ctx, d, func(r *sql.Rows) (*Ink, error) {
		k, s := &Ink{}, ""
		err := r.Scan(&k.Layer, &k.Page, &s, &k.Version, &k.UpdatedAt)
		k.Strokes = json.RawMessage(s)
		return k, err
	}, `SELECT layer, page, strokes_json, version, updated_at FROM inks WHERE user_id = ? AND score_id = ? ORDER BY layer, page`, userID, scoreID)
}

func (d *DB) SaveInk(ctx context.Context, userID, scoreID string, in Ink) (int, error) {
	if err := visibleScore(ctx, d, userID, scoreID); err != nil {
		return 0, err
	}
	if in.Layer == "" || len(in.Layer) > 120 || in.Page < 0 || in.Page > 5000 {
		return 0, badInput("필기 위치가 올바르지 않습니다")
	}
	if len(in.Strokes) > 1<<20 {
		return 0, badInput("한 쪽에 적은 필기가 너무 많습니다")
	}
	var list []struct {
		Points []float64 `json:"p"`
		Color  string    `json:"c"`
		Width  float64   `json:"w"`
	}
	if json.Unmarshal(in.Strokes, &list) != nil {
		return 0, badInput("필기 형식이 올바르지 않습니다")
	}
	for _, s := range list {
		for _, v := range s.Points {
			if math.Abs(v) > 4 {
				return 0, badInput("필기 형식이 올바르지 않습니다")
			}
		}
	}
	v := 0
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, `SELECT coalesce((SELECT version FROM inks WHERE user_id = ? AND score_id = ? AND layer = ? AND page = ?), 0)`, userID, scoreID, in.Layer, in.Page).Scan(&v); err != nil {
			return err
		}
		if v != in.Version {
			return ErrConflict
		}
		v++
		b, _ := json.Marshal(list)
		_, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO inks VALUES (?, ?, ?, ?, ?, ?, ?)`, userID, scoreID, in.Layer, in.Page, string(b), v, d.now())
		return err
	})
	return v, err
}
