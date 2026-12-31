package store

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/knhanul/haegum/internal/musicxml"
)

// 악보 인식 대기열. 인식기는 작업을 가져가며 기한(lease)을 받고, 소식이 끊기면 다른 실행에서 다시 가져간다.

const (
	leaseMS     = 90_000
	maxAttempts = 2
)

type Job struct {
	ID         string          `json:"id"`
	ScoreID    string          `json:"score_id"`
	State      string          `json:"state"`
	Options    json.RawMessage `json:"options"`
	Attempt    int             `json:"attempt"`
	Message    string          `json:"message"`
	Log        string          `json:"log"`
	VersionID  *string         `json:"version_id"`
	Pages      int             `json:"pages"`
	PagesDone  int             `json:"pages_done"`
	CreatedAt  int64           `json:"created_at"`
	StartedAt  *int64          `json:"started_at"`
	FinishedAt *int64          `json:"finished_at"`
}

const jobSelect = `SELECT id, score_id, state, options_json, attempt, message, log, version_id,
  (SELECT count(*) FROM conversion_pages p WHERE p.job_id = j.id), (SELECT count(*) FROM conversion_pages p WHERE p.job_id = j.id AND (p.xml_gz IS NOT NULL OR p.message <> '')), created_at, started_at, finished_at FROM conversion_jobs j`

func scanJob(r *sql.Rows) (*Job, error) {
	j, o := &Job{}, ""
	err := r.Scan(&j.ID, &j.ScoreID, &j.State, &o, &j.Attempt, &j.Message, &j.Log, &j.VersionID, &j.Pages, &j.PagesDone, &j.CreatedAt, &j.StartedAt, &j.FinishedAt)
	j.Options = json.RawMessage(o)
	return j, err
}

type JobPage struct {
	FileID string `json:"file_id"`
	Label  string `json:"label"`
}

type JobInput struct {
	ScoreID string          `json:"score_id"`
	Key     string          `json:"key"` // 원본·쪽·영역·보정값으로 만든 이름표. 같으면 다시 돌리지 않는다
	Options json.RawMessage `json:"options"`
	Pages   []JobPage       `json:"pages"`
}

// FindJob 은 같은 요청이 이미 있는지 그림을 올리기 전에 확인한다.
func (d *DB) FindJob(ctx context.Context, userID, scoreID, key string) (*Job, error) {
	return queryOne(ctx, d, scanJob, jobSelect+` WHERE user_id = ? AND score_id = ? AND dedupe_key = ? AND state IN ('queued', 'running', 'review', 'done')`, userID, scoreID, key)
}

func (d *DB) CreateJob(ctx context.Context, userID string, in JobInput) (*Job, bool, error) {
	if len(in.Pages) == 0 || len(in.Pages) > 40 || len(in.Key) < 8 || len(in.Key) > 200 {
		return nil, false, badInput("변환할 쪽은 1~40쪽이어야 합니다")
	}
	if len(in.Options) == 0 {
		in.Options = json.RawMessage("{}")
	}
	if err := checkJSON(in.Options, 32<<10); err != nil {
		return nil, false, err
	}
	id, created := newID(), true
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if err := visibleScore(ctx, tx, userID, in.ScoreID); err != nil {
			return err
		}
		old, err := queryOne(ctx, tx, scanJob, jobSelect+` WHERE user_id = ? AND score_id = ? AND dedupe_key = ? AND state IN ('queued', 'running', 'review', 'done')`, userID, in.ScoreID, in.Key)
		if err == nil {
			id, created = old.ID, false
			return nil
		} else if err != ErrNotFound {
			return err
		}
		var waiting int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM conversion_jobs WHERE user_id = ? AND state IN ('queued', 'running')`, userID).Scan(&waiting); err != nil {
			return err
		}
		if waiting >= 20 {
			return badInput("기다리는 변환이 너무 많습니다. 끝난 뒤 다시 요청해 주세요")
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO conversion_jobs (id, user_id, score_id, state, dedupe_key, options_json, created_at) VALUES (?, ?, ?, 'queued', ?, ?, ?)`, id, userID, in.ScoreID, in.Key, string(in.Options), d.now()); err != nil {
			return err
		}
		for i, p := range in.Pages {
			if err := exists(ctx, tx, "변환할 그림", `SELECT count(*) FROM files WHERE id = ? AND owner_id = ? AND kind = 'omr' AND state = 'ready'`, p.FileID, userID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO conversion_pages (job_id, page_no, file_id, label) VALUES (?, ?, ?, ?)`, id, i+1, p.FileID, p.Label); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	j, err := d.Job(ctx, userID, id)
	return j, created, err
}

func (d *DB) Job(ctx context.Context, userID, id string) (*Job, error) {
	return queryOne(ctx, d, scanJob, jobSelect+` WHERE id = ? AND user_id = ?`, id, userID)
}

func (d *DB) Jobs(ctx context.Context, userID string) ([]*Job, error) {
	return queryAll(ctx, d, scanJob, jobSelect+` WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`, userID)
}

func (d *DB) CancelJob(ctx context.Context, userID, id string) error {
	return mustChange(d.ExecContext(ctx, `UPDATE conversion_jobs SET state = 'cancelled', lease_until = NULL, finished_at = ?, message = '사용자가 취소했습니다' WHERE id = ? AND user_id = ? AND state IN ('queued', 'running')`, d.now(), id, userID))
}

func (d *DB) RetryJob(ctx context.Context, userID, id string) error {
	return d.tx(ctx, func(tx *sql.Tx) error {
		var gone int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM conversion_pages WHERE job_id = ? AND file_id IS NULL`, id).Scan(&gone); err != nil {
			return err
		}
		if gone > 0 {
			return badInput("변환에 쓴 그림을 이미 정리했습니다. 영역을 다시 지정해 새로 요청해 주세요")
		}
		if err := mustChange(tx.ExecContext(ctx, `UPDATE conversion_jobs SET state = 'queued', attempt = 0, message = '', log = '', finished_at = NULL, started_at = NULL WHERE id = ? AND user_id = ? AND state IN ('failed', 'cancelled')`, id, userID)); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE conversion_pages SET xml_gz = NULL, message = '' WHERE job_id = ?`, id)
		return err
	})
}

// ---- 인식기 쪽 ----

type Claim struct {
	JobID string `json:"job_id"`
	Pages []int  `json:"pages"` // 아직 결과가 없는 쪽
}

// ExpireJobs 는 소식이 끊긴 작업을 정리한다. 기회가 남았으면 다시 줄을 세우고, 없으면 실패로 끝낸다.
func (d *DB) ExpireJobs(ctx context.Context) error {
	_, err := d.ExecContext(ctx, `UPDATE conversion_jobs SET state = CASE WHEN attempt >= ?1 THEN 'failed' ELSE 'queued' END, lease_until = NULL,
		finished_at = CASE WHEN attempt >= ?1 THEN ?2 END, message = '인식기가 작업 중에 멈췄습니다' WHERE state = 'running' AND lease_until < ?2`, maxAttempts, d.now())
	return err
}

// ClaimJob 은 가장 오래 기다린 작업 하나를 맡긴다. 한 번에 하나만 돌게, 살아 있는 다른 작업이 있으면 주지 않는다.
func (d *DB) ClaimJob(ctx context.Context, worker string) (c *Claim, err error) {
	if err := d.abandon(ctx, worker); err != nil {
		return nil, err
	}
	if err := d.expireEngine(ctx); err != nil {
		return nil, err
	}
	if err := d.ExpireJobs(ctx); err != nil {
		return nil, err
	}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		if busy, err := heavyBusy(ctx, tx); err != nil {
			return err
		} else if busy {
			return ErrNotFound
		}
		id, err := queryOne(ctx, tx, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `SELECT id FROM conversion_jobs WHERE state = 'queued' ORDER BY created_at LIMIT 1`)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE conversion_jobs SET state = 'running', attempt = attempt + 1, worker = ?, lease_until = ?, started_at = coalesce(started_at, ?), message = '' WHERE id = ?`, worker, now+leaseMS, now, id); err != nil {
			return err
		}
		c = &Claim{JobID: id}
		c.Pages, err = queryAll(ctx, tx, func(r *sql.Rows) (n int, err error) { return n, r.Scan(&n) }, `SELECT page_no FROM conversion_pages WHERE job_id = ? AND xml_gz IS NULL ORDER BY page_no`, id)
		return err
	})
	return c, err
}

// BeatJob 은 기한을 늘린다. 취소됐거나 다른 인식기로 넘어갔으면 false 다.
func (d *DB) BeatJob(ctx context.Context, worker, id, message string) (bool, error) {
	res, err := d.ExecContext(ctx, `UPDATE conversion_jobs SET lease_until = ?, message = ? WHERE id = ? AND worker = ? AND state = 'running'`, d.now()+leaseMS, message, id, worker)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

func (d *DB) JobPageFile(ctx context.Context, worker, id string, page int) (string, error) {
	return queryOne(ctx, d, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `SELECT p.file_id FROM conversion_pages p JOIN conversion_jobs j ON j.id = p.job_id WHERE p.job_id = ? AND p.page_no = ? AND j.worker = ? AND j.state = 'running' AND p.file_id IS NOT NULL`, id, page, worker)
}

func (d *DB) SaveJobPage(ctx context.Context, worker, id string, page int, xml []byte, message string) error {
	var gz []byte
	if xml != nil {
		gz = pack(xml)
	}
	return mustChange(d.ExecContext(ctx, `UPDATE conversion_pages SET xml_gz = ?, message = ? WHERE job_id = ? AND page_no = ? AND EXISTS (SELECT 1 FROM conversion_jobs WHERE id = ?3 AND worker = ? AND state = 'running')`, gz, message, id, page, worker))
}

// FinishJob 은 인식한 쪽을 이어 새 판으로 만든다. 한 쪽도 읽지 못했으면 실패다.
func (d *DB) FinishJob(ctx context.Context, worker, id, log string) error {
	if len(log) > 8000 {
		log = log[len(log)-8000:]
	}
	return d.tx(ctx, func(tx *sql.Tx) error {
		var user, score string
		err := tx.QueryRowContext(ctx, `SELECT user_id, score_id FROM conversion_jobs WHERE id = ? AND worker = ? AND state = 'running'`, id, worker).Scan(&user, &score)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		type page struct {
			no  int
			gz  []byte
			msg string
		}
		pages, err := queryAll(ctx, tx, func(r *sql.Rows) (p page, err error) { return p, r.Scan(&p.no, &p.gz, &p.msg) }, `SELECT page_no, xml_gz, message FROM conversion_pages WHERE job_id = ? ORDER BY page_no`, id)
		if err != nil {
			return err
		}
		var parts [][]byte
		message := ""
		for _, p := range pages {
			if p.gz == nil {
				if message == "" {
					message = p.msg
				}
				continue
			}
			b, err := unpack(p.gz)
			if err != nil {
				return err
			}
			parts = append(parts, musicxml.RepairDivisions(b))
		}
		now := d.now()
		fail := func(msg string) error {
			_, err := tx.ExecContext(ctx, `UPDATE conversion_jobs SET state = 'failed', message = ?, log = ?, lease_until = NULL, finished_at = ? WHERE id = ?`, msg, log, now, id)
			return err
		}
		if len(parts) == 0 {
			if message == "" {
				message = "악보를 읽지 못했습니다"
			}
			return fail(message)
		}
		merged, err := musicxml.Merge(parts)
		if err == nil {
			merged, err = musicxml.Normalize(merged)
		}
		if err != nil {
			return fail(err.Error())
		}
		var cur *string
		if err := tx.QueryRowContext(ctx, `SELECT (SELECT id FROM score_versions WHERE score_id = ? AND owner_id = ? AND is_current = 1)`, score, user).Scan(&cur); err != nil {
			return err
		}
		v, _, err := d.addVersion(ctx, tx, user, score, VersionInput{XML: merged, Origin: "omr", Label: "자동 변환", ParentID: cur, Current: true})
		if err != nil {
			return err
		}
		if n := len(pages) - len(parts); n > 0 {
			message = "일부 쪽을 읽지 못했습니다: " + message
		} else {
			message = ""
		}
		_, err = tx.ExecContext(ctx, `UPDATE conversion_jobs SET state = 'review', version_id = ?, message = ?, log = ?, lease_until = NULL, finished_at = ? WHERE id = ?`, v.ID, message, log, now, id)
		return err
	})
}

func (d *DB) QueueCounts(ctx context.Context) (queued, running int, err error) {
	return queued, running, d.QueryRowContext(ctx, `SELECT coalesce(sum(state = 'queued'), 0), coalesce(sum(state = 'running'), 0) FROM conversion_jobs`).Scan(&queued, &running)
}
