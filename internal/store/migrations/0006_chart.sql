-- 해금 운지표와 등록할 때 정하는 악기. 기존 자료는 바꾸지 않는다.
-- 표기 체계마다 음 하나에 기본 운지 하나, 필요하면 다른 자리의 운지 하나를 적는다. 사용자가 적은 것만 들어간다
CREATE TABLE finger_charts (
  system_id  TEXT NOT NULL REFERENCES symbol_systems(id) ON DELETE CASCADE,
  midi       INTEGER NOT NULL CHECK (midi BETWEEN 0 AND 127),
  raw        TEXT NOT NULL,
  alt        TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (system_id, midi)
) STRICT, WITHOUT ROWID;
ALTER TABLE import_batches ADD COLUMN instrument TEXT NOT NULL DEFAULT '';
