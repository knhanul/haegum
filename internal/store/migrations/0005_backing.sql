-- 악보에 맞춰 트는 반주 음원. 기존 표는 바꾸지 않는다.
-- sync_json: [[연주 차례의 마디 번호, 음원 ms], ...]. visits 는 맞출 때의 연주 마디 수다
CREATE TABLE score_backings (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  score_id    TEXT NOT NULL REFERENCES scores(id) ON DELETE CASCADE,
  file_id     TEXT NOT NULL UNIQUE REFERENCES files(id) ON DELETE RESTRICT,
  name        TEXT NOT NULL,
  visits      INTEGER NOT NULL,
  sync_json   TEXT NOT NULL DEFAULT '[]',
  duration_ms INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX score_backings_score ON score_backings(score_id, user_id);
