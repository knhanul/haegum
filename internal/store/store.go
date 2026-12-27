// Package store 는 SQLite 저장소다. 모든 SQL 은 매개변수를 쓴다.
package store

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"time"

	"github.com/google/uuid"
	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

var (
	ErrNotFound = errors.New("not found")
	ErrConflict = errors.New("conflict")
)

// InputError 는 사용자에게 그대로 보여 줘도 되는 입력 오류다.
type InputError struct{ Msg string }

func (e *InputError) Error() string { return e.Msg }

func badInput(format string, a ...any) error { return &InputError{fmt.Sprintf(format, a...)} }

type DB struct {
	*sql.DB
	Path string
	Now  func() time.Time
}

func (d *DB) now() int64 { return d.Now().UTC().UnixMilli() }

func newID() string { return uuid.NewString() }

const DBFile = "music.db"

// Open 은 DB 를 열고 아직 적용하지 않은 마이그레이션을 적용한다.
func Open(ctx context.Context, dir string) (*DB, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	d, err := openFile(filepath.Join(dir, DBFile))
	if err != nil {
		return nil, err
	}
	if err := d.migrate(ctx); err != nil {
		d.Close()
		return nil, fmt.Errorf("migrate: %w", err)
	}
	// 지난 실행에서 끝나지 못한 스캔은 실패로 정리한다
	_, err = d.ExecContext(ctx, `UPDATE scan_runs SET state = 'failed', finished_at = ?, safe_error = '서버가 다시 시작되어 중단됨' WHERE state = 'running'`, d.now())
	if err == nil {
		err = d.Prune(ctx)
	}
	if err == nil {
		err = d.SyncPieces(ctx)
	}
	if err != nil {
		d.Close()
		return nil, err
	}
	return d, nil
}

// Attach 는 실행 중인 서버가 쓰는 DB 를 관리 명령에서 함께 연다.
// Open 과 달리 마이그레이션, 진행 중인 스캔 정리, 오래된 기록 삭제를 하지 않는다.
func Attach(ctx context.Context, path string) (*DB, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, err
	}
	d, err := openFile(path)
	if err != nil {
		return nil, err
	}
	n := 0
	err = d.QueryRowContext(ctx, `SELECT count(*) FROM schema_migrations`).Scan(&n)
	if err == nil {
		err = d.checkVersion(ctx)
	}
	if err == nil && n < len(Migrations()) {
		err = errors.New("DB 구조가 이 버전보다 오래됐습니다. 새 버전의 서버를 먼저 실행하세요")
	}
	if err != nil {
		d.Close()
		return nil, err
	}
	return d, nil
}

// CopyTo 는 지금 DB 의 사본을 path 에 만든다.
func (d *DB) CopyTo(ctx context.Context, path string) error {
	_, err := d.ExecContext(ctx, `VACUUM INTO ?`, path)
	return err
}

func openFile(path string) (*DB, error) {
	q := url.Values{"_txlock": {"immediate"}, "_pragma": {
		"busy_timeout(5000)", "journal_mode(WAL)", "synchronous(FULL)", "foreign_keys(ON)", "cache_size(-4000)",
	}}
	db, err := sql.Open("sqlite", "file:"+(&url.URL{Path: path}).EscapedPath()+"?"+q.Encode())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	return &DB{DB: db, Path: path, Now: time.Now}, nil
}

// Migrations 는 파일 이름 순서의 마이그레이션 목록이다.
func Migrations() []string {
	names, _ := fs.Glob(migrationFS, "migrations/*.sql")
	sort.Strings(names)
	return names
}

func (d *DB) migrate(ctx context.Context) error {
	if _, err := d.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT`); err != nil {
		return err
	}
	for _, name := range Migrations() {
		name := filepath.Base(name)
		body, err := migrationFS.ReadFile("migrations/" + name)
		if err != nil {
			return err
		}
		err = d.tx(ctx, func(tx *sql.Tx) error {
			var n int
			if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM schema_migrations WHERE name = ?`, name).Scan(&n); err != nil || n > 0 {
				return err
			}
			if _, err := tx.ExecContext(ctx, string(body)); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations VALUES (?, ?)`, name, d.now())
			return err
		})
		if err != nil {
			return err
		}
	}
	return d.checkVersion(ctx)
}

// checkVersion 은 더 새로운 버전이 만든 DB 를 옛 바이너리가 열어 망가뜨리지 않게 멈춘다.
func (d *DB) checkVersion(ctx context.Context) error {
	known := map[string]bool{}
	for _, name := range Migrations() {
		known[filepath.Base(name)] = true
	}
	applied, err := queryAll(ctx, d, func(r *sql.Rows) (s string, err error) { return s, r.Scan(&s) }, `SELECT name FROM schema_migrations`)
	if err != nil {
		return err
	}
	for _, n := range applied {
		if !known[n] {
			return fmt.Errorf("DB 에 이 버전이 모르는 마이그레이션(%s)이 있습니다. 새 버전으로 실행하거나 백업을 복원하세요", n)
		}
	}
	return nil
}

func (d *DB) tx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// Prune 은 만료된 세션과 오래된 요청 번호를 지운다. 학습 기록은 건드리지 않는다.
func (d *DB) Prune(ctx context.Context) error {
	now := d.now()
	if _, err := d.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at < ?`, now); err != nil {
		return err
	}
	if _, err := d.ExecContext(ctx, `DELETE FROM progress_requests WHERE created_at < ?`, now-30*24*3600_000); err != nil {
		return err
	}
	_, err := d.ExecContext(ctx, `DELETE FROM scan_runs WHERE state <> 'running' AND id NOT IN (SELECT id FROM scan_runs ORDER BY started_at DESC LIMIT 50)`)
	return err
}

type querier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func queryAll[T any](ctx context.Context, q querier, scan func(*sql.Rows) (T, error), query string, args ...any) ([]T, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []T{}
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func queryOne[T any](ctx context.Context, q querier, scan func(*sql.Rows) (T, error), query string, args ...any) (T, error) {
	var zero T
	list, err := queryAll(ctx, q, scan, query, args...)
	if err != nil {
		return zero, err
	}
	if len(list) == 0 {
		return zero, ErrNotFound
	}
	return list[0], nil
}

// mustChange 는 한 행도 바뀌지 않았으면 ErrNotFound 를 돌려준다.
func mustChange(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
