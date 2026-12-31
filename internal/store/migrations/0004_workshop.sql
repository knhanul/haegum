-- 3.0 MuseScore 악보 일괄 등록, 개인 운지 사전, 편곡, 공연 순서. 기존 표의 행은 바꾸지 않고 열만 더한다.

-- src_format: mscz mscx midi 처럼 변환기를 거친 원본의 형식. instrument 가 비면 해금으로 본다
ALTER TABLE scores ADD COLUMN src_format TEXT NOT NULL DEFAULT '';
ALTER TABLE scores ADD COLUMN instrument TEXT NOT NULL DEFAULT '';
ALTER TABLE scores ADD COLUMN arranged_from TEXT REFERENCES score_versions(id) ON DELETE SET NULL;
ALTER TABLE scores ADD COLUMN arrange_json TEXT NOT NULL DEFAULT '{}';
-- 사용자가 고른 연습 파트와 반주. 비면 분석 결과를 쓴다
ALTER TABLE scores ADD COLUMN parts_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE recordings ADD COLUMN edit_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE recordings ADD COLUMN backing_json TEXT NOT NULL DEFAULT '{}';

-- ---- 일괄 등록 ----
CREATE TABLE import_batches (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name       TEXT NOT NULL,
  origin     TEXT NOT NULL CHECK (origin IN ('upload', 'nas', 'watch')),
  folder     TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL CHECK (state IN ('scanning', 'preview', 'running', 'paused', 'done', 'failed')),
  message    TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX import_batches_user ON import_batches(user_id, created_at DESC);

-- verdict: new same(같은 파일) edition(판본 후보) error(읽기 실패)
-- state: preview waiting converting review ready failed skipped
CREATE TABLE import_items (
  id          TEXT PRIMARY KEY,
  batch_id    TEXT NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  path        TEXT NOT NULL,
  format      TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL DEFAULT 0,
  mtime_ms    INTEGER NOT NULL DEFAULT 0,
  sha256      TEXT NOT NULL DEFAULT '',
  file_id     TEXT REFERENCES files(id) ON DELETE SET NULL,
  title       TEXT NOT NULL DEFAULT '',
  composer    TEXT NOT NULL DEFAULT '',
  measures    INTEGER NOT NULL DEFAULT 0,
  print       TEXT NOT NULL DEFAULT '',
  verdict     TEXT NOT NULL CHECK (verdict IN ('new', 'same', 'edition', 'error')),
  reason      TEXT NOT NULL DEFAULT '',
  match_piece TEXT REFERENCES pieces(id) ON DELETE SET NULL,
  match_score TEXT REFERENCES scores(id) ON DELETE SET NULL,
  link        INTEGER NOT NULL DEFAULT 0 CHECK (link IN (0, 1)),
  selected    INTEGER NOT NULL DEFAULT 1 CHECK (selected IN (0, 1)),
  state       TEXT NOT NULL CHECK (state IN ('preview', 'waiting', 'converting', 'review', 'ready', 'failed', 'skipped')),
  error       TEXT NOT NULL DEFAULT '',
  attempt     INTEGER NOT NULL DEFAULT 0,
  piece_id    TEXT REFERENCES pieces(id) ON DELETE SET NULL,
  score_id    TEXT REFERENCES scores(id) ON DELETE SET NULL,
  sort_order  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX import_items_batch ON import_items(batch_id, sort_order);
CREATE INDEX import_items_state ON import_items(state);
CREATE INDEX import_items_score ON import_items(score_id);

-- 원본이 있던 자리. 같은 파일이 여러 폴더에 있으면 자리만 여러 개 남긴다
CREATE TABLE score_sources (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  origin    TEXT NOT NULL CHECK (origin IN ('upload', 'nas')),
  path      TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  mtime_ms  INTEGER NOT NULL,
  sha256    TEXT NOT NULL,
  score_id  TEXT REFERENCES scores(id) ON DELETE SET NULL,
  state     TEXT NOT NULL CHECK (state IN ('present', 'missing')),
  seen_at   INTEGER NOT NULL,
  UNIQUE (user_id, origin, path)
) STRICT;
CREATE INDEX score_sources_sha ON score_sources(user_id, sha256);

CREATE TABLE watch_folders (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  folder     TEXT NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  message    TEXT NOT NULL DEFAULT '',
  scanned_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, folder)
) STRICT;

-- 변환기(MuseScore)가 할 일. 악보 인식(conversion_jobs)과 합쳐 한 번에 하나만 돈다
CREATE TABLE engine_jobs (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind        TEXT NOT NULL CHECK (kind IN ('import', 'export', 'songbook')),
  score_id    TEXT REFERENCES scores(id) ON DELETE CASCADE,
  version_id  TEXT REFERENCES score_versions(id) ON DELETE CASCADE,
  item_id     TEXT REFERENCES import_items(id) ON DELETE SET NULL,
  in_file     TEXT REFERENCES files(id) ON DELETE CASCADE,
  in_gz       BLOB,
  in_ext      TEXT NOT NULL,
  format      TEXT NOT NULL,
  name        TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '{}',
  cache_key   TEXT NOT NULL,
  state       TEXT NOT NULL CHECK (state IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  attempt     INTEGER NOT NULL DEFAULT 0,
  worker      TEXT NOT NULL DEFAULT '',
  lease_until INTEGER,
  message     TEXT NOT NULL DEFAULT '',
  log         TEXT NOT NULL DEFAULT '',
  engine      TEXT NOT NULL DEFAULT '',
  out_file    TEXT REFERENCES files(id) ON DELETE SET NULL,
  report_json TEXT NOT NULL DEFAULT '{}',
  created_at  INTEGER NOT NULL,
  started_at  INTEGER,
  finished_at INTEGER
) STRICT;
CREATE INDEX engine_jobs_queue ON engine_jobs(state, created_at);
CREATE INDEX engine_jobs_key ON engine_jobs(user_id, cache_key);
CREATE INDEX engine_jobs_score ON engine_jobs(score_id);

-- ---- 분석과 기호 ----
-- 모두 원본과 판본에서 다시 만들 수 있는 색인이다. 사람이 정한 값은 symbol_lines, symbol_spans, symbol_systems, symbol_meanings, fingerings 에만 있다
CREATE TABLE version_index (
  version_id    TEXT PRIMARY KEY REFERENCES score_versions(id) ON DELETE CASCADE,
  analysis_json TEXT NOT NULL,
  report_json   TEXT NOT NULL DEFAULT '',
  settings      TEXT NOT NULL DEFAULT '',
  engine        TEXT NOT NULL DEFAULT '',
  built_at      INTEGER NOT NULL
) STRICT;

CREATE TABLE symbols (
  version_id TEXT NOT NULL REFERENCES score_versions(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  part       INTEGER NOT NULL,
  staff      INTEGER NOT NULL,
  voice      INTEGER NOT NULL,
  measure    INTEGER NOT NULL,
  at_n       INTEGER NOT NULL,
  at_d       INTEGER NOT NULL,
  chord      INTEGER NOT NULL,
  grace      INTEGER NOT NULL,
  event_id   TEXT NOT NULL,
  note_id    TEXT NOT NULL DEFAULT '',
  midi       INTEGER NOT NULL,
  line       TEXT NOT NULL,
  raw        TEXT NOT NULL,
  PRIMARY KEY (version_id, seq)
) STRICT, WITHOUT ROWID;
CREATE INDEX symbols_raw ON symbols(raw, version_id);

-- 표기 체계: 교재, 선생님, 개인마다 하나
CREATE TABLE symbol_systems (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('textbook', 'teacher', 'personal')),
  tuning_json TEXT NOT NULL DEFAULT '{}',
  rev        INTEGER NOT NULL DEFAULT 1, -- 사례나 뜻이 바뀔 때마다 오른다
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, name)
) STRICT;

CREATE TABLE symbol_meanings (
  system_id  TEXT NOT NULL REFERENCES symbol_systems(id) ON DELETE CASCADE,
  raw        TEXT NOT NULL,
  alias      TEXT NOT NULL DEFAULT '',
  data_json  TEXT NOT NULL DEFAULT '{}',
  same_as    TEXT NOT NULL DEFAULT '', -- 바꿔 써도 되는 다른 기호. 확인한 것만
  version    INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (system_id, raw)
) STRICT, WITHOUT ROWID;
CREATE TABLE symbol_meaning_history (
  system_id TEXT NOT NULL REFERENCES symbol_systems(id) ON DELETE CASCADE,
  raw       TEXT NOT NULL,
  version   INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  saved_at  INTEGER NOT NULL,
  PRIMARY KEY (system_id, raw, version)
) STRICT, WITHOUT ROWID;

-- role: lyric solfege fingering bow other unknown
CREATE TABLE symbol_lines (
  version_id TEXT NOT NULL REFERENCES score_versions(id) ON DELETE CASCADE,
  part       INTEGER NOT NULL,
  line       TEXT NOT NULL,
  shape      TEXT NOT NULL,
  hint       TEXT NOT NULL DEFAULT '',
  stats_json TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'unknown' CHECK (role IN ('lyric', 'solfege', 'fingering', 'bow', 'other', 'unknown')),
  system_id  TEXT REFERENCES symbol_systems(id) ON DELETE SET NULL,
  confirmed_at INTEGER,
  PRIMARY KEY (version_id, part, line)
) STRICT, WITHOUT ROWID;
CREATE INDEX symbol_lines_shape ON symbol_lines(shape);

-- 섞인 줄에서 마디 구간만 다른 역할로 정한 것
CREATE TABLE symbol_spans (
  id         TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES score_versions(id) ON DELETE CASCADE,
  part       INTEGER NOT NULL,
  line       TEXT NOT NULL,
  from_m     INTEGER NOT NULL,
  to_m       INTEGER NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('lyric', 'solfege', 'fingering', 'bow', 'other', 'unknown')),
  CHECK (to_m >= from_m)
) STRICT;
CREATE INDEX symbol_spans_version ON symbol_spans(version_id);

-- ---- 개인 운지판 ----
CREATE TABLE fingerings (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  version_id TEXT NOT NULL REFERENCES score_versions(id) ON DELETE CASCADE,
  note_id    TEXT NOT NULL,
  system_id  TEXT NOT NULL REFERENCES symbol_systems(id) ON DELETE CASCADE,
  measure    INTEGER NOT NULL,
  midi       INTEGER NOT NULL,
  raw        TEXT NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('manual', 'apply', 'carry')),
  locked     INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  learned    INTEGER NOT NULL DEFAULT 0 CHECK (learned IN (0, 1)),
  state      TEXT NOT NULL DEFAULT 'ok' CHECK (state IN ('ok', 'review')),
  rev        INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, version_id, note_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE finger_layers (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  version_id TEXT NOT NULL REFERENCES score_versions(id) ON DELETE CASCADE,
  rev        INTEGER NOT NULL,
  PRIMARY KEY (user_id, version_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE finger_batches (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  version_id   TEXT NOT NULL REFERENCES score_versions(id) ON DELETE CASCADE,
  system_id    TEXT NOT NULL REFERENCES symbol_systems(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('apply', 'manual', 'lock', 'learn', 'clear')),
  idem_key     TEXT NOT NULL,
  preview_id   TEXT NOT NULL DEFAULT '',
  dict_rev     INTEGER NOT NULL DEFAULT 0,
  changes_json TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  undone_at    INTEGER,
  UNIQUE (user_id, idem_key)
) STRICT;
CREATE INDEX finger_batches_version ON finger_batches(user_id, version_id, created_at DESC);
CREATE TABLE finger_previews (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  version_id   TEXT NOT NULL REFERENCES score_versions(id) ON DELETE CASCADE,
  system_id    TEXT NOT NULL REFERENCES symbol_systems(id) ON DELETE CASCADE,
  layer_rev    INTEGER NOT NULL,
  dict_rev     INTEGER NOT NULL,
  request_json TEXT NOT NULL,
  result_gz    BLOB NOT NULL,
  created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX finger_previews_age ON finger_previews(created_at);
CREATE TABLE finger_rejections (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  system_id  TEXT NOT NULL REFERENCES symbol_systems(id) ON DELETE CASCADE,
  context    TEXT NOT NULL,
  raw        TEXT NOT NULL,
  version_id TEXT,
  note_id    TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, system_id, context, raw)
) STRICT, WITHOUT ROWID;

-- 확인한 사례 색인. 언제든 다시 만든다
CREATE TABLE dict_cases (
  system_id  TEXT NOT NULL REFERENCES symbol_systems(id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES score_versions(id) ON DELETE CASCADE,
  note_id    TEXT NOT NULL,
  piece_id   TEXT NOT NULL,
  print      TEXT NOT NULL,
  measure    INTEGER NOT NULL,
  midi       INTEGER NOT NULL,
  prev_iv    INTEGER, -- 앞 음에서 온 반음 수. 프레이즈 첫 음은 NULL
  next_iv    INTEGER,
  prev_raw   TEXT NOT NULL DEFAULT '',
  beat       INTEGER NOT NULL, -- 0 첫 박, 1 박 위, 2 박 사이
  fifths     INTEGER NOT NULL,
  raw        TEXT NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('original', 'user')),
  PRIMARY KEY (system_id, version_id, note_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX dict_cases_midi ON dict_cases(system_id, midi);

-- ---- 공연 순서와 필기 ----
CREATE TABLE setlists (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name       TEXT NOT NULL,
  held_on    TEXT NOT NULL DEFAULT '',
  items_json TEXT NOT NULL DEFAULT '[]',
  version    INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX setlists_user ON setlists(user_id);

-- 펜 필기는 쪽 좌표다. layer 는 원본 쪽(page) 또는 판본과 배치(v:판본:배치)이고, 배치가 바뀌면 다른 칸에 남는다
CREATE TABLE inks (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  score_id   TEXT NOT NULL REFERENCES scores(id) ON DELETE CASCADE,
  layer      TEXT NOT NULL,
  page       INTEGER NOT NULL,
  strokes_json TEXT NOT NULL,
  version    INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, score_id, layer, page)
) STRICT, WITHOUT ROWID;
