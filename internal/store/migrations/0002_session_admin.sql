-- 로그인할 때 누니 ID 가 서명해 준 관리자 여부(platform_admin). 이전 세션은 소유자의 것이므로 0 으로 둔다.
ALTER TABLE sessions ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1));
