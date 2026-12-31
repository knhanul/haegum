package store

import (
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

// 2.3 에서 쓰던 곡, 표시, 녹음, 연습 기록이 3.0 구조로 옮긴 뒤에도 한 글자도 바뀌지 않는다.
func TestUpgradeFromV2(t *testing.T) {
	ctx := context.Background()
	// 3.0 을 뺀 구조를 만들고 옛 자료를 넣는다
	dir := t.TempDir()
	old, err := openFile(filepath.Join(dir, DBFile))
	if err != nil {
		t.Fatal(err)
	}
	must := func(q string, args ...any) {
		t.Helper()
		if _, err := old.Exec(q, args...); err != nil {
			t.Fatal(q, err)
		}
	}
	must(`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT`)
	for _, m := range []string{"0001_init.sql", "0002_session_admin.sql", "0003_practice.sql"} {
		b, _ := migrationFS.ReadFile("migrations/" + m)
		must(string(b))
		must(`INSERT INTO schema_migrations VALUES (?, 1)`, m)
	}
	if err := old.Login(ctx, "https://id.example", "sub", "", false, "hash", "", "csrf", nil, 60_000); err != nil {
		t.Fatal(err)
	}
	s, _ := old.Session(ctx, "hash")
	// 표마다 꼭 필요한 칸만 채운 한 줄을 넣는다. 외래 키가 있는 표는 순서대로
	fill := func(table string, set map[string]any) {
		t.Helper()
		type col struct {
			name, kind string
			need       bool
		}
		cols, err := queryAll(ctx, old, func(r *sql.Rows) (c col, err error) {
			var cid, notnull, pk int
			var def sql.NullString
			err = r.Scan(&cid, &c.name, &c.kind, &notnull, &def, &pk)
			c.need = (notnull == 1 || pk > 0) && !def.Valid
			return
		}, "PRAGMA table_info("+table+")")
		if err != nil {
			t.Fatal(err)
		}
		names, marks, args := "", "", []any{}
		for _, c := range cols {
			v, ok := set[c.name]
			if !ok && !c.need {
				continue
			}
			if !ok {
				v = map[string]any{"INTEGER": 1, "REAL": 1.5, "TEXT": "x"}[c.kind]
			}
			if names != "" {
				names, marks = names+",", marks+","
			}
			names, marks, args = names+c.name, marks+"?", append(args, v)
		}
		must("INSERT INTO "+table+" ("+names+") VALUES ("+marks+")", args...)
	}
	u := s.UserID
	fill("pieces", map[string]any{"id": "p1", "owner_id": u, "title": "옛 곡"})
	fill("files", map[string]any{"id": "f1", "owner_id": u, "user_id": u, "state": "ready", "kind": "recording", "name": "a.webm"})
	fill("scores", map[string]any{"id": "s1", "piece_id": "p1", "owner_id": u, "title": "옛 악보", "format": "musicxml", "edition": "original"})
	fill("score_versions", map[string]any{"id": "v1", "score_id": "s1", "no": 1, "owner_id": u, "origin": "import", "xml_gz": []byte("x")})
	fill("score_annotations", map[string]any{"id": "a1", "score_id": "s1", "user_id": u, "kind": "finger"})
	fill("recordings", map[string]any{"id": "r1", "user_id": u, "file_id": "f1", "title": "첫 녹음"})
	dump := func(d *DB, tables map[string]string) (out string) {
		for _, tb := range []string{"pieces", "files", "scores", "score_versions", "score_annotations", "recordings"} {
			rows, err := d.Query("SELECT " + tables[tb] + " FROM " + tb + " ORDER BY id")
			if err != nil {
				t.Fatal(err)
			}
			cols, _ := rows.Columns()
			for rows.Next() {
				v := make([]any, len(cols))
				p := make([]any, len(cols))
				for i := range v {
					p[i] = &v[i]
				}
				rows.Scan(p...)
				out += tb + fmt.Sprintln(v...)
			}
			rows.Close()
		}
		return
	}
	cols := map[string]string{}
	for _, tb := range []string{"pieces", "files", "scores", "score_versions", "score_annotations", "recordings"} {
		var names string
		if err := old.QueryRow(`SELECT group_concat(name) FROM pragma_table_info(?)`, tb).Scan(&names); err != nil {
			t.Fatal(err)
		}
		cols[tb] = names
	}
	before := dump(old, cols)
	old.Close()
	saved, err := Backup(ctx, filepath.Join(dir, DBFile), t.TempDir(), time.Now())
	if err != nil {
		t.Fatal(err)
	}

	d, err := Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	if after := dump(d, cols); after != before {
		t.Fatalf("옮기면서 바뀜\n%s\n%s", before, after)
	}
	d.Close()
	sum, err := Verify(ctx, filepath.Join(dir, DBFile))
	if err != nil || sum.Pieces < 1 || sum.Recordings != 1 {
		t.Fatal(sum, err)
	}
	// 옮기기 전에 떠 둔 백업으로 되돌린 뒤에도 다시 옮길 수 있다
	if _, _, err := Restore(ctx, saved, dir, time.Now()); err != nil {
		t.Fatal(err)
	}
	if d, err = Open(ctx, dir); err != nil || dump(d, cols) != before {
		t.Fatal("되돌린 뒤 다시 옮기기", err)
	}
	d.Close()
}
