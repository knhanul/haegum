package store

import (
	"context"
	"database/sql"
)

type Session struct {
	UserID     string
	Issuer     string
	Subject    string
	Nickname   string
	Admin      bool // 로그인할 때의 누니 ID 관리자 여부
	CSRF       string
	IDTokenEnc []byte
	ExpiresAt  int64
}

// Login 은 검증이 끝난 사용자(소유자나 관리자)를 기록하고 새 세션을 만든다. oldHash 의 세션은 버린다(세션 고정 방지).
func (d *DB) Login(ctx context.Context, issuer, subject, nickname string, admin bool, tokenHash, oldHash, csrf string, idTokenEnc []byte, ttlMS int64) error {
	return d.tx(ctx, func(tx *sql.Tx) error {
		now := d.now()
		var userID string
		err := tx.QueryRowContext(ctx, `
			INSERT INTO users (id, issuer, subject, nickname, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT (issuer, subject) DO UPDATE SET nickname = excluded.nickname, last_login_at = excluded.last_login_at
			RETURNING id`, newID(), issuer, subject, nickname, now, now).Scan(&userID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, oldHash); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO sessions (token_hash, user_id, csrf, id_token_enc, is_admin, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			tokenHash, userID, csrf, idTokenEnc, admin, now, now+ttlMS)
		return err
	})
}

func (d *DB) Session(ctx context.Context, tokenHash string) (*Session, error) {
	return queryOne(ctx, d, func(r *sql.Rows) (*Session, error) {
		s := &Session{}
		return s, r.Scan(&s.UserID, &s.Issuer, &s.Subject, &s.Nickname, &s.Admin, &s.CSRF, &s.IDTokenEnc, &s.ExpiresAt)
	}, `SELECT u.id, u.issuer, u.subject, u.nickname, s.is_admin, s.csrf, s.id_token_enc, s.expires_at
	      FROM sessions s JOIN users u ON u.id = s.user_id
	     WHERE s.token_hash = ? AND s.expires_at > ? AND s.revoked_at IS NULL`, tokenHash, d.now())
}

func (d *DB) RevokeSession(ctx context.Context, tokenHash string) error {
	_, err := d.ExecContext(ctx, `UPDATE sessions SET revoked_at = ?, id_token_enc = NULL WHERE token_hash = ?`, d.now(), tokenHash)
	return err
}
