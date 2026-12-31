package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strconv"

	"github.com/knhanul/haegum/internal/fingering"
	"github.com/knhanul/haegum/internal/notation"
)

// 개인 운지판. 원본은 바꾸지 않고 따로 적는다. 모든 변경은 묶음으로 남아 한 번에 되돌릴 수 있다.

func itoa(n int) string { return strconv.Itoa(n) }

type Finger struct {
	NoteID   string `json:"note_id"`
	SystemID string `json:"system_id"`
	Measure  int    `json:"measure"`
	Midi     int    `json:"midi"`
	Raw      string `json:"raw"`
	Source   string `json:"source"` // manual apply carry(지난 판에서 옮김)
	Locked   bool   `json:"locked"`
	Learned  bool   `json:"learned"`
	State    string `json:"state"`
	Rev      int64  `json:"rev"`
}

const fingerSelect = `SELECT note_id, system_id, measure, midi, raw, source, locked, learned, state, rev FROM fingerings`

func scanFinger(r *sql.Rows) (*Finger, error) {
	f := &Finger{}
	return f, r.Scan(&f.NoteID, &f.SystemID, &f.Measure, &f.Midi, &f.Raw, &f.Source, &f.Locked, &f.Learned, &f.State, &f.Rev)
}

type Mark struct { // 원본에 적힌 글자
	NoteID    string `json:"note_id"`
	Line      string `json:"line"`
	Raw       string `json:"raw"`
	Role      string `json:"role"`
	Hint      string `json:"hint"`
	Confirmed bool   `json:"confirmed"`
}

type Layer struct {
	VersionID string    `json:"version_id"`
	Rev       int64     `json:"rev"`
	Part      int       `json:"part"`
	Fingers   []*Finger `json:"fingers"`
	Original  []Mark    `json:"original"`
	Batches   []*FBatch `json:"batches"`
}
type FBatch struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Count     int    `json:"count"`
	CreatedAt int64  `json:"created_at"`
	Undone    bool   `json:"undone"`
}

func layerRev(ctx context.Context, q querier, userID, versionID string) (n int64, err error) {
	return n, q.QueryRowContext(ctx, `SELECT coalesce((SELECT rev FROM finger_layers WHERE user_id = ? AND version_id = ?), 0)`, userID, versionID).Scan(&n)
}
func bumpLayer(ctx context.Context, tx *sql.Tx, userID, versionID string) (n int64, err error) {
	if _, err := tx.ExecContext(ctx, `INSERT INTO finger_layers VALUES (?, ?, 1) ON CONFLICT (user_id, version_id) DO UPDATE SET rev = rev + 1`, userID, versionID); err != nil {
		return 0, err
	}
	return layerRev(ctx, tx, userID, versionID)
}

type versionRow struct {
	xml        []byte
	instrument string
	melody     int
}

func (d *DB) fingerVersion(ctx context.Context, userID, versionID string) (*versionRow, error) {
	if err := d.EnsureIndex(ctx, userID, versionID); err != nil {
		return nil, err
	}
	xml, err := d.VersionXML(ctx, userID, versionID)
	if err != nil {
		return nil, err
	}
	v := &versionRow{xml: xml}
	var a, parts string
	if err := d.QueryRowContext(ctx, `SELECT s.instrument, i.analysis_json, s.parts_json FROM score_versions v JOIN scores s ON s.id = v.score_id JOIN version_index i ON i.version_id = v.id WHERE v.id = ?`, versionID).Scan(&v.instrument, &a, &parts); err != nil {
		return nil, err
	}
	var an notation.Analysis
	json.Unmarshal([]byte(a), &an)
	v.melody = an.Melody
	var p struct {
		Melody *int `json:"melody"`
	}
	if json.Unmarshal([]byte(parts), &p) == nil && p.Melody != nil && *p.Melody >= 0 && *p.Melody < len(an.Parts) {
		v.melody = *p.Melody
	}
	return v, nil
}

func (d *DB) Layer(ctx context.Context, userID, versionID string) (*Layer, error) {
	v, err := d.fingerVersion(ctx, userID, versionID)
	if err != nil {
		return nil, err
	}
	l := &Layer{VersionID: versionID, Part: v.melody, Original: []Mark{}}
	if l.Rev, err = layerRev(ctx, d, userID, versionID); err != nil {
		return nil, err
	}
	if l.Fingers, err = queryAll(ctx, d, scanFinger, fingerSelect+` WHERE user_id = ? AND version_id = ? ORDER BY measure`, userID, versionID); err != nil {
		return nil, err
	}
	list, err := originals(ctx, d, versionID)
	if err != nil {
		return nil, err
	}
	for _, o := range list {
		l.Original = append(l.Original, Mark{o.NoteID, o.Line, o.Raw, o.Role, o.Hint, o.Confirmed})
	}
	l.Batches, err = queryAll(ctx, d, func(r *sql.Rows) (*FBatch, error) {
		b := &FBatch{}
		return b, r.Scan(&b.ID, &b.Kind, &b.Count, &b.CreatedAt, &b.Undone)
	}, `SELECT id, kind, json_array_length(changes_json), created_at, undone_at IS NOT NULL FROM finger_batches WHERE user_id = ? AND version_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30`, userID, versionID)
	return l, err
}

// protects 는 이 글자가 있는 음에 추천을 얹지 않는다는 뜻이다. 역할을 확인하지 않은 기호 줄도 원본으로 보고 지킨다.
func (o original) protects() bool {
	return o.Role == "fingering" || !o.Confirmed && (o.Hint == "symbol" || o.Hint == "fingering")
}

type PreviewInput struct {
	VersionID string   `json:"version_id"`
	SystemID  string   `json:"system_id"`
	From      *int     `json:"from"`
	To        *int     `json:"to"`
	NoteIDs   []string `json:"note_ids"`
	Compare   bool     `json:"compare"`   // 원본이나 지정이 있는 음에도 다른 후보를 따로 보여 준다. 바꾸지는 않는다
	Overwrite bool     `json:"overwrite"` // 잠그지 않은, 추천으로 넣은 운지는 다시 추천해도 된다
}

type NotePreview struct {
	fingering.Spot
	Name    string `json:"name"`
	State   string `json:"state"` // open(빈 음표) protected
	Why     string `json:"why"`   // original locked manual applied
	Current string `json:"current"`
	fingering.Result
}

type Preview struct {
	ID         string         `json:"id"`
	VersionID  string         `json:"version_id"`
	SystemID   string         `json:"system_id"`
	BaseRev    int64          `json:"base_rev"`
	DictRev    int64          `json:"dict_rev"`
	Notes      []*NotePreview `json:"notes"`
	Changes    int            `json:"changes"` // 근거 충분만 넣을 때 바뀌는 수
	Drafts     int            `json:"drafts"`  // 초안으로 넣을 수 있는 수. 근거 충분에 운지표와 비슷한 진행을 더한다
	Candidates int            `json:"candidates"`
	Held       int            `json:"held"`
	Protected  int            `json:"protected"`
	Unknown    []string       `json:"unknown"` // 뜻을 적지 않은 기호
}

// PreviewFingers 는 바꾸지 않고 후보만 계산한다. 결과를 저장해 두고 적용할 때 대조한다.
func (d *DB) PreviewFingers(ctx context.Context, userID string, in PreviewInput) (*Preview, error) {
	v, err := d.fingerVersion(ctx, userID, in.VersionID)
	if err != nil {
		return nil, err
	}
	if v.instrument != "" && v.instrument != "haegum" {
		return nil, badInput("해금 악보에서만 해금 운지를 추천합니다")
	}
	sys, err := d.System(ctx, userID, in.SystemID)
	if err != nil {
		return nil, err
	}
	doc, err := notation.ParseXML(v.xml)
	if err != nil {
		return nil, badInput("악보를 읽지 못했습니다")
	}
	dict, err := d.loadDict(ctx, userID, in.SystemID)
	if err != nil {
		return nil, err
	}
	chart, err := d.Chart(ctx, userID, in.SystemID)
	if err != nil {
		return nil, err
	}
	dict.Chart = chartOf(chart)
	layer, err := d.Layer(ctx, userID, in.VersionID)
	if err != nil {
		return nil, err
	}
	own, orig := map[string]*Finger{}, map[string]string{}
	for _, f := range layer.Fingers {
		if f.State == "ok" && f.SystemID == in.SystemID {
			own[f.NoteID] = f
		} else if f.State == "ok" {
			orig[f.NoteID] = f.Raw // 다른 체계로 적은 운지도 지킨다
		}
	}
	list, err := originals(ctx, d, in.VersionID)
	if err != nil {
		return nil, err
	}
	for _, o := range list {
		if o.protects() {
			orig[o.NoteID] = o.Raw
		}
	}
	type rej struct{ ctx, raw string }
	rows, err := queryAll(ctx, d, func(r *sql.Rows) (x rej, err error) { return x, r.Scan(&x.ctx, &x.raw) }, `SELECT context, raw FROM finger_rejections WHERE user_id = ? AND system_id = ?`, userID, in.SystemID)
	if err != nil {
		return nil, err
	}
	rejected := map[string]map[string]bool{}
	for _, r := range rows {
		if rejected[r.ctx] == nil {
			rejected[r.ctx] = map[string]bool{}
		}
		rejected[r.ctx][r.raw] = true
	}
	want := map[string]bool{}
	for _, id := range in.NoteIDs {
		want[id] = true
	}
	p := &Preview{ID: newID(), VersionID: in.VersionID, SystemID: in.SystemID, BaseRev: layer.Rev, DictRev: sys.Rev, Notes: []*NotePreview{}, Unknown: []string{}}
	now := map[string]string{} // 지금까지 정해졌거나 추천한 운지. 직전 운지를 볼 때 쓴다
	for id, r := range orig {
		now[id] = r
	}
	for id, f := range own {
		now[id] = f.Raw
	}
	known, unknown := map[string]bool{}, map[string]bool{}
	raws, err := queryAll(ctx, d, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `SELECT raw FROM symbol_meanings WHERE system_id = ? AND data_json <> '{}'`, in.SystemID)
	if err != nil {
		return nil, err
	}
	for _, r := range raws {
		known[r] = true
	}
	for _, s := range fingering.Spots(doc, v.melody) {
		n := &NotePreview{Spot: s, Name: notation.Name(s.Midi), State: "open"}
		if f := own[s.NoteID]; f != nil {
			n.Current = f.Raw
			switch {
			case f.Locked:
				n.State, n.Why = "protected", "locked"
			case f.Source != "apply" || f.Learned:
				n.State, n.Why = "protected", "manual"
			case !in.Overwrite:
				n.State, n.Why = "protected", "applied"
			}
		} else if r, ok := orig[s.NoteID]; ok {
			n.Current, n.State, n.Why = r, "protected", "original"
		}
		inside := (in.From == nil || s.Measure >= *in.From) && (in.To == nil || s.Measure <= *in.To) && (len(want) == 0 || want[s.NoteID])
		if n.State == "open" || inside && in.Compare {
			n.Result = dict.Recommend(s, now[s.PrevID], "", rejected[s.Context()])
			if n.State == "open" && n.Draftable() {
				now[s.NoteID] = n.Candidates[0].Raw
			}
		} else {
			n.Candidates = []fingering.Candidate{}
		}
		if !inside {
			continue
		}
		p.Notes = append(p.Notes, n)
		if n.State == "protected" {
			p.Protected++
			continue
		}
		for _, c := range n.Candidates {
			if !known[c.Raw] && !unknown[c.Raw] {
				unknown[c.Raw] = true
				p.Unknown = append(p.Unknown, c.Raw)
			}
		}
		if n.Draftable() {
			p.Drafts++
		}
		switch n.Status {
		case fingering.Held:
			p.Held++
		case fingering.Sufficient:
			p.Changes++
			p.Candidates++
		default:
			p.Candidates++
		}
	}
	req, _ := json.Marshal(in)
	body, _ := json.Marshal(p)
	if _, err := d.ExecContext(ctx, `DELETE FROM finger_previews WHERE created_at < ? OR id IN (SELECT id FROM finger_previews WHERE user_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET 40)`, d.now()-24*3600_000, userID); err != nil {
		return nil, err
	}
	_, err = d.ExecContext(ctx, `INSERT INTO finger_previews VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, p.ID, userID, in.VersionID, in.SystemID, p.BaseRev, p.DictRev, string(req), pack(body), d.now())
	return p, err
}

type change struct {
	NoteID string  `json:"note_id"`
	Before *Finger `json:"before"`
	After  *Finger `json:"after"`
}

type ApplyInput struct {
	PreviewID string            `json:"preview_id"`
	BaseRev   int64             `json:"base_rev"`
	Picks     map[string]string `json:"picks"`  // 음표 id → 고른 후보
	Enough    bool              `json:"enough"` // 근거 충분만 한꺼번에
	Draft     bool              `json:"draft"`  // 초안. 근거 충분에 더해 운지표와 확인한 진행까지 넣는다
	Key       string            `json:"key"`    // 같은 요청을 두 번 보내도 한 번만 적용한다
}
type FingerResult struct {
	BatchID   string   `json:"batch_id"`
	Applied   int      `json:"applied"`
	Rev       int64    `json:"rev"`
	Repeated  bool     `json:"repeated"`
	Conflicts []string `json:"conflicts"` // 미리 본 뒤 다른 화면에서 고친 음
}

// ApplyFingers 는 미리 본 후보만 받는다. 미리 본 뒤에 바뀐 음이 끼어 있으면 아무것도 적용하지 않고 어디인지 알린다.
func (d *DB) ApplyFingers(ctx context.Context, userID string, in ApplyInput) (res *FingerResult, err error) {
	if len(in.Key) < 8 || len(in.Key) > 100 {
		return nil, badInput("요청 번호가 올바르지 않습니다")
	}
	res = &FingerResult{Conflicts: []string{}}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		var n int
		if e := tx.QueryRowContext(ctx, `SELECT id, json_array_length(changes_json), (SELECT coalesce(max(rev), 0) FROM finger_layers l WHERE l.user_id = b.user_id AND l.version_id = b.version_id) FROM finger_batches b WHERE user_id = ? AND idem_key = ?`, userID, in.Key).Scan(&res.BatchID, &n, &res.Rev); e == nil {
			res.Applied, res.Repeated = n, true
			return nil
		} else if e != sql.ErrNoRows {
			return e
		}
		var gz []byte
		if e := tx.QueryRowContext(ctx, `SELECT result_gz FROM finger_previews WHERE id = ? AND user_id = ?`, in.PreviewID, userID).Scan(&gz); e == sql.ErrNoRows {
			return badInput("미리 보기가 오래되어 사라졌습니다. 다시 미리 보기를 눌러 주세요")
		} else if e != nil {
			return e
		}
		body, err := unpack(gz)
		if err != nil {
			return err
		}
		var p Preview
		if err := json.Unmarshal(body, &p); err != nil {
			return err
		}
		if in.BaseRev != p.BaseRev {
			return badInput("미리 보기의 기준이 다릅니다. 다시 미리 보기를 눌러 주세요")
		}
		var changes []change
		for _, n := range p.Notes {
			raw := ""
			if in.Draft {
				if n.State == "open" && n.Draftable() {
					raw = n.Candidates[0].Raw
				}
			} else if in.Enough {
				if n.State == "open" && n.Status == fingering.Sufficient {
					raw = n.Candidates[0].Raw
				}
			} else if pick, ok := in.Picks[n.NoteID]; ok {
				if n.State != "open" {
					return badInput("%s 음은 원본이나 직접 정한 운지가 있어 바꾸지 않습니다", n.Name)
				}
				for _, c := range n.Candidates {
					if c.Raw == pick {
						raw = pick
					}
				}
				if raw == "" {
					return badInput("미리 보기에 없던 후보입니다")
				}
			}
			if raw == "" {
				continue
			}
			cur, err := queryOne(ctx, tx, scanFinger, fingerSelect+` WHERE user_id = ? AND version_id = ? AND note_id = ?`, userID, p.VersionID, n.NoteID)
			if err != nil && err != ErrNotFound {
				return err
			}
			if err == ErrNotFound {
				cur = nil
			}
			if cur != nil && cur.Rev > p.BaseRev || cur == nil && n.Current != "" {
				res.Conflicts = append(res.Conflicts, n.NoteID)
				continue
			}
			changes = append(changes, change{NoteID: n.NoteID, Before: cur, After: &Finger{NoteID: n.NoteID, SystemID: p.SystemID, Measure: n.Measure, Midi: n.Midi, Raw: raw, Source: "apply", State: "ok"}})
		}
		if len(res.Conflicts) > 0 {
			return ErrConflict
		}
		if len(changes) == 0 {
			return badInput("적용할 후보가 없습니다")
		}
		res.Applied = len(changes)
		res.BatchID, res.Rev, err = d.writeFingers(ctx, tx, userID, p.VersionID, p.SystemID, "apply", in.Key, p.ID, p.DictRev, changes)
		return err
	})
	return res, err
}

// writeFingers 는 변경을 쓰고 묶음으로 남긴다. After 가 nil 이면 지운다.
func (d *DB) writeFingers(ctx context.Context, tx *sql.Tx, userID, versionID, systemID, kind, key, preview string, dictRev int64, changes []change) (string, int64, error) {
	rev, err := bumpLayer(ctx, tx, userID, versionID)
	if err != nil {
		return "", 0, err
	}
	learn := false
	for _, c := range changes {
		if c.After != nil {
			c.After.Rev = rev
		}
		learn = learn || c.Before != nil && c.Before.Learned || c.After != nil && c.After.Learned
		if err := d.putFinger(ctx, tx, userID, versionID, c.NoteID, c.After); err != nil {
			return "", 0, err
		}
	}
	b, _ := json.Marshal(changes)
	id := newID()
	if _, err := tx.ExecContext(ctx, `INSERT INTO finger_batches (id, user_id, version_id, system_id, kind, idem_key, preview_id, dict_rev, changes_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, userID, versionID, systemID, kind, key, preview, dictRev, string(b), d.now()); err != nil {
		return "", 0, err
	}
	if learn { // 확정한 사례가 바뀌었을 때만 사전이 바뀐다. 추천을 받아 넣은 것은 사전을 바꾸지 않는다
		if err := d.relearn(ctx, tx, userID, versionID, systemID); err != nil {
			return "", 0, err
		}
	}
	return id, rev, nil
}

func (d *DB) relearn(ctx context.Context, tx *sql.Tx, userID, versionID, systemID string) error {
	if err := d.indexCases(ctx, tx, userID, versionID); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `UPDATE symbol_systems SET rev = rev + 1, updated_at = ? WHERE id = ?`, d.now(), systemID)
	return err
}

func (d *DB) putFinger(ctx context.Context, tx *sql.Tx, userID, versionID, noteID string, f *Finger) error {
	if f == nil {
		_, err := tx.ExecContext(ctx, `DELETE FROM fingerings WHERE user_id = ? AND version_id = ? AND note_id = ?`, userID, versionID, noteID)
		return err
	}
	_, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO fingerings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, userID, versionID, noteID, f.SystemID, f.Measure, f.Midi, f.Raw, f.Source, f.Locked, f.Learned, f.State, f.Rev, d.now())
	return err
}

type EditFinger struct {
	NoteID  string  `json:"note_id"`
	Raw     *string `json:"raw"` // 빈 글자는 지우기
	Locked  *bool   `json:"locked"`
	Learned *bool   `json:"learned"`
	Rev     *int64  `json:"rev"` // 화면에 보이던 값의 차수. 다르면 충돌
}
type EditInput struct {
	VersionID string       `json:"version_id"`
	SystemID  string       `json:"system_id"`
	Edits     []EditFinger `json:"edits"`
	Key       string       `json:"key"`
}

// EditFingers 는 직접 고치기, 잠금, '내 사전에 반영' 이다.
func (d *DB) EditFingers(ctx context.Context, userID string, in EditInput) (res *FingerResult, err error) {
	if len(in.Key) < 8 || len(in.Key) > 100 || len(in.Edits) == 0 || len(in.Edits) > 5000 {
		return nil, badInput("고칠 음을 골라 주세요")
	}
	v, err := d.fingerVersion(ctx, userID, in.VersionID)
	if err != nil {
		return nil, err
	}
	if _, err := d.System(ctx, userID, in.SystemID); err != nil {
		return nil, err
	}
	doc, err := notation.ParseXML(v.xml)
	if err != nil {
		return nil, badInput("악보를 읽지 못했습니다")
	}
	at := map[string]*notation.Event{}
	for _, e := range doc.Events {
		at[e.ID] = e
	}
	res = &FingerResult{Conflicts: []string{}}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if e := tx.QueryRowContext(ctx, `SELECT id, json_array_length(changes_json) FROM finger_batches WHERE user_id = ? AND idem_key = ?`, userID, in.Key).Scan(&res.BatchID, &res.Applied); e == nil {
			res.Repeated = true
			res.Rev, e = layerRev(ctx, tx, userID, in.VersionID)
			return e
		} else if e != sql.ErrNoRows {
			return e
		}
		var changes []change
		kind := "manual"
		for _, x := range in.Edits {
			e := at[x.NoteID]
			if e == nil || e.Rest() {
				return badInput("운지를 적을 음을 찾지 못했습니다")
			}
			cur, err := queryOne(ctx, tx, scanFinger, fingerSelect+` WHERE user_id = ? AND version_id = ? AND note_id = ?`, userID, in.VersionID, x.NoteID)
			if err == ErrNotFound {
				cur = nil
			} else if err != nil {
				return err
			}
			if x.Rev != nil {
				have := int64(0)
				if cur != nil {
					have = cur.Rev
				}
				if have != *x.Rev {
					res.Conflicts = append(res.Conflicts, x.NoteID)
					continue
				}
			}
			var next *Finger
			if cur != nil {
				c := *cur
				next = &c
			}
			if x.Raw != nil {
				if len(*x.Raw) > 100 {
					return badInput("운지는 짧게 적어 주세요")
				}
				if *x.Raw == "" {
					next, kind = nil, "clear"
				} else {
					next = &Finger{NoteID: x.NoteID, SystemID: in.SystemID, Measure: e.Measure, Midi: e.Midi, Raw: *x.Raw, Source: "manual", State: "ok", Locked: cur != nil && cur.Locked}
				}
			}
			if next == nil && (x.Locked != nil || x.Learned != nil) && x.Raw == nil {
				return badInput("운지를 먼저 정해 주세요")
			}
			if next != nil {
				if x.Locked != nil {
					next.Locked = *x.Locked
					if x.Raw == nil {
						kind = "lock"
					}
				}
				if x.Learned != nil {
					next.Learned = *x.Learned
					if *x.Learned {
						next.State = "ok"
					}
					if x.Raw == nil {
						kind = "learn"
					}
				}
			}
			if cur == nil && next == nil {
				continue
			}
			changes = append(changes, change{NoteID: x.NoteID, Before: cur, After: next})
		}
		if len(res.Conflicts) > 0 {
			return ErrConflict
		}
		if len(changes) == 0 {
			res.Rev, err = layerRev(ctx, tx, userID, in.VersionID)
			return err
		}
		res.Applied = len(changes)
		res.BatchID, res.Rev, err = d.writeFingers(ctx, tx, userID, in.VersionID, in.SystemID, kind, in.Key, "", 0, changes)
		return err
	})
	return res, err
}

type UndoResult struct {
	Restored int   `json:"restored"`
	Kept     int   `json:"kept"` // 그 뒤에 손으로 고쳐서 그대로 둔 음
	Rev      int64 `json:"rev"`
}

// UndoBatch 는 묶음 하나를 되돌린다. 그 뒤에 다시 고친 음은 건드리지 않는다.
func (d *DB) UndoBatch(ctx context.Context, userID, id string) (res *UndoResult, err error) {
	res = &UndoResult{}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		var version, system, raw string
		var undone *int64
		err := tx.QueryRowContext(ctx, `SELECT version_id, system_id, changes_json, undone_at FROM finger_batches WHERE id = ? AND user_id = ?`, id, userID).Scan(&version, &system, &raw, &undone)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if undone != nil {
			return ErrConflict
		}
		var changes []change
		if err := json.Unmarshal([]byte(raw), &changes); err != nil {
			return err
		}
		rev, err := bumpLayer(ctx, tx, userID, version)
		if err != nil {
			return err
		}
		learn := false
		for _, c := range changes {
			cur, err := queryOne(ctx, tx, scanFinger, fingerSelect+` WHERE user_id = ? AND version_id = ? AND note_id = ?`, userID, version, c.NoteID)
			if err == ErrNotFound {
				cur = nil
			} else if err != nil {
				return err
			}
			same := cur == nil && c.After == nil || cur != nil && c.After != nil && cur.Rev == c.After.Rev
			if !same {
				res.Kept++
				continue
			}
			if c.Before != nil {
				c.Before.Rev = rev
			}
			learn = learn || cur != nil && cur.Learned || c.Before != nil && c.Before.Learned
			if err := d.putFinger(ctx, tx, userID, version, c.NoteID, c.Before); err != nil {
				return err
			}
			res.Restored++
		}
		res.Rev = rev
		if _, err := tx.ExecContext(ctx, `UPDATE finger_batches SET undone_at = ? WHERE id = ?`, d.now(), id); err != nil {
			return err
		}
		if learn {
			return d.relearn(ctx, tx, userID, version, system)
		}
		return nil
	})
	return res, err
}

type RejectInput struct {
	PreviewID string `json:"preview_id"`
	NoteID    string `json:"note_id"`
	Raw       string `json:"raw"`
	Undo      bool   `json:"undo"`
}

// Reject 는 같은 진행의 자리에서만 그 후보를 뒤로 미룬다. 다른 진행과 다른 음에는 영향이 없다.
func (d *DB) Reject(ctx context.Context, userID string, in RejectInput) error {
	var gz []byte
	if err := d.QueryRowContext(ctx, `SELECT result_gz FROM finger_previews WHERE id = ? AND user_id = ?`, in.PreviewID, userID).Scan(&gz); err == sql.ErrNoRows {
		return badInput("미리 보기가 오래되어 사라졌습니다. 다시 미리 보기를 눌러 주세요")
	} else if err != nil {
		return err
	}
	body, err := unpack(gz)
	if err != nil {
		return err
	}
	var p Preview
	if err := json.Unmarshal(body, &p); err != nil {
		return err
	}
	v, err := d.fingerVersion(ctx, userID, p.VersionID)
	if err != nil {
		return err
	}
	doc, err := notation.ParseXML(v.xml)
	if err != nil {
		return err
	}
	for _, s := range fingering.Spots(doc, v.melody) {
		if s.NoteID != in.NoteID {
			continue
		}
		if in.Undo {
			return mustChange(d.ExecContext(ctx, `DELETE FROM finger_rejections WHERE user_id = ? AND system_id = ? AND context = ? AND raw = ?`, userID, p.SystemID, s.Context(), in.Raw))
		}
		_, err := d.ExecContext(ctx, `INSERT OR REPLACE INTO finger_rejections VALUES (?, ?, ?, ?, ?, ?, ?)`, userID, p.SystemID, s.Context(), in.Raw, p.VersionID, in.NoteID, d.now())
		return err
	}
	return ErrNotFound
}

type HistoryRow struct {
	FBatch
	VersionID string          `json:"version_id"`
	ScoreID   string          `json:"score_id"`
	PieceID   string          `json:"piece_id"`
	Title     string          `json:"title"`
	DictRev   int64           `json:"dict_rev"`
	Changes   json.RawMessage `json:"changes"`
}

// History 는 추천 기록 화면에 쓰는 묶음 목록이다.
func (d *DB) FingerHistory(ctx context.Context, userID string) ([]*HistoryRow, error) {
	return queryAll(ctx, d, func(r *sql.Rows) (*HistoryRow, error) {
		h, c := &HistoryRow{}, ""
		err := r.Scan(&h.ID, &h.Kind, &h.Count, &h.CreatedAt, &h.Undone, &h.VersionID, &h.ScoreID, &h.PieceID, &h.Title, &h.DictRev, &c)
		h.Changes = json.RawMessage(c)
		return h, err
	}, `SELECT b.id, b.kind, json_array_length(b.changes_json), b.created_at, b.undone_at IS NOT NULL, b.version_id, s.id, p.id, p.title, b.dict_rev, CASE WHEN length(b.changes_json) < 60000 THEN b.changes_json ELSE '[]' END
		FROM finger_batches b JOIN score_versions v ON v.id = b.version_id JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id WHERE b.user_id = ? ORDER BY b.created_at DESC, b.rowid DESC LIMIT 100`, userID)
}

type ReviewRow struct {
	Finger
	VersionID string `json:"version_id"`
	ScoreID   string `json:"score_id"`
	PieceID   string `json:"piece_id"`
	Title     string `json:"title"`
}

// FingerReviews 는 판본이 바뀌거나 조옮김한 뒤 다시 봐야 하는 운지다.
func (d *DB) FingerReviews(ctx context.Context, userID string) ([]*ReviewRow, error) {
	return queryAll(ctx, d, func(r *sql.Rows) (*ReviewRow, error) {
		x := &ReviewRow{}
		return x, r.Scan(&x.NoteID, &x.SystemID, &x.Measure, &x.Midi, &x.Raw, &x.Source, &x.Locked, &x.Learned, &x.State, &x.Rev, &x.VersionID, &x.ScoreID, &x.PieceID, &x.Title)
	}, `SELECT f.note_id, f.system_id, f.measure, f.midi, f.raw, f.source, f.locked, f.learned, f.state, f.rev, f.version_id, s.id, p.id, p.title FROM fingerings f JOIN score_versions v ON v.id = f.version_id JOIN scores s ON s.id = v.score_id JOIN pieces p ON p.id = s.piece_id
		WHERE f.user_id = ? AND f.state = 'review' AND v.is_current = 1 AND s.trashed_at IS NULL ORDER BY p.title, f.measure LIMIT 1000`, userID)
}

// carryFingerings 는 새 판을 만들 때 지난 판의 개인 운지를 옮긴다. 같은 음이 확실한 것만 그대로 잇고 나머지는 검토로 남긴다. 지난 판의 기록은 지우지 않는다.
func (d *DB) carryFingerings(ctx context.Context, tx *sql.Tx, userID, from, to string, xml []byte) error {
	old, err := queryAll(ctx, tx, scanFinger, fingerSelect+` WHERE user_id = ? AND version_id = ?`, userID, from)
	if err != nil || len(old) == 0 {
		return err
	}
	doc, err := notation.ParseXML(xml)
	if err != nil {
		return nil
	}
	return d.copyFingers(ctx, tx, userID, to, old, doc, 0)
}

func (d *DB) copyFingers(ctx context.Context, tx *sql.Tx, userID, to string, old []*Finger, doc *notation.Doc, shift int) error {
	at := map[string]*notation.Event{}
	for _, e := range doc.Events {
		at[e.ID] = e
	}
	rev, err := bumpLayer(ctx, tx, userID, to)
	if err != nil {
		return err
	}
	for _, f := range old {
		c := *f
		e := at[f.NoteID]
		if e == nil || e.Rest() { // 자리를 잃은 운지도 버리지 않고 검토할 항목에 둔다
			c.State, c.Learned, c.Rev = "review", false, rev
			if err := d.putFinger(ctx, tx, userID, to, f.NoteID, &c); err != nil {
				return err
			}
			continue
		}
		if e.Midi != f.Midi || shift != 0 {
			c.State, c.Learned = "review", false
		}
		c.Midi, c.Measure, c.Rev = e.Midi, e.Measure, rev
		if err := d.putFinger(ctx, tx, userID, to, f.NoteID, &c); err != nil {
			return err
		}
	}
	return nil
}
