-- 2.0 곡 중심 구조. 기존 표는 바꾸지 않는다. owner_id 가 NULL 이면 교재에서 만든 공용 자료다.
-- source_key 는 쪽표에서 만든 행의 이름표다. 다시 맞춰도 같은 행을 찾고, edited 인 값은 덮어쓰지 않는다.
CREATE TABLE pieces (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT REFERENCES users(id) ON DELETE RESTRICT,
  source_key  TEXT UNIQUE,
  title       TEXT NOT NULL,
  composer    TEXT NOT NULL DEFAULT '',
  form        TEXT NOT NULL DEFAULT '',
  genre       TEXT NOT NULL DEFAULT '',
  level       TEXT NOT NULL DEFAULT '',
  jangdan     TEXT NOT NULL DEFAULT '',
  tags_json   TEXT NOT NULL DEFAULT '[]',
  edited      INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  trashed_at  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX pieces_owner ON pieces(owner_id);

CREATE TABLE piece_sections (
  id         TEXT PRIMARY KEY,
  piece_id   TEXT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
  source_key TEXT UNIQUE,
  title      TEXT NOT NULL,
  jangdan    TEXT NOT NULL DEFAULT '',
  edited     INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX piece_sections_piece ON piece_sections(piece_id, sort_order);

-- edition: guide(운지 설명) fingered(운지판) plain(운지 없는 판) original(원본) performance(연주판)
CREATE TABLE scores (
  id          TEXT PRIMARY KEY,
  piece_id    TEXT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
  section_id  TEXT REFERENCES piece_sections(id) ON DELETE SET NULL,
  owner_id    TEXT REFERENCES users(id) ON DELETE RESTRICT,
  source_key  TEXT UNIQUE,
  title       TEXT NOT NULL,
  edition     TEXT NOT NULL CHECK (edition IN ('guide', 'fingered', 'plain', 'original', 'performance')),
  format      TEXT NOT NULL CHECK (format IN ('textbook', 'pdf', 'image', 'musicxml', 'midi', 'blank')),
  document_id TEXT REFERENCES media_files(id) ON DELETE RESTRICT,
  start_page  INTEGER,
  end_page    INTEGER,
  notation    TEXT NOT NULL DEFAULT 'staff' CHECK (notation IN ('staff', 'jeonggan', 'mixed')),
  edited      INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  trashed_at  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX scores_piece ON scores(piece_id, sort_order);

-- 개인 원본 파일. 내용은 파일 폴더에 두고 바꾸지 않는다
CREATE TABLE files (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind       TEXT NOT NULL CHECK (kind IN ('score', 'recording', 'omr', 'sample')),
  name       TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256     TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL CHECK (state IN ('pending', 'ready', 'missing')),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX files_owner ON files(owner_id, kind);

CREATE TABLE score_files (
  score_id   TEXT NOT NULL REFERENCES scores(id) ON DELETE CASCADE,
  file_id    TEXT NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
  sort_order INTEGER NOT NULL,
  view_json  TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (score_id, file_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX score_files_file ON score_files(file_id);

-- 변환본과 교정본. 교재 악보에도 사람마다 따로 만든다
CREATE TABLE score_versions (
  id         TEXT PRIMARY KEY,
  score_id   TEXT NOT NULL REFERENCES scores(id) ON DELETE CASCADE,
  owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  no         INTEGER NOT NULL,
  parent_id  TEXT REFERENCES score_versions(id) ON DELETE SET NULL,
  origin     TEXT NOT NULL CHECK (origin IN ('import', 'omr', 'edit', 'restore', 'midi')),
  label      TEXT NOT NULL DEFAULT '',
  reviewed   INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0, 1)),
  is_current INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0, 1)),
  xml_gz     BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (score_id, owner_id, no)
) STRICT;
CREATE UNIQUE INDEX score_versions_current ON score_versions(score_id, owner_id) WHERE is_current = 1;

CREATE TABLE score_annotations (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  score_id    TEXT NOT NULL REFERENCES scores(id) ON DELETE CASCADE,
  version_id  TEXT REFERENCES score_versions(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,
  anchor_json TEXT NOT NULL,
  data_json   TEXT NOT NULL,
  state       TEXT NOT NULL DEFAULT 'ok' CHECK (state IN ('ok', 'review')),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX score_annotations_score ON score_annotations(user_id, score_id);

-- user_id 가 NULL 이면 쪽표에서 온 연결, 있으면 사용자가 시각까지 지정한 연결
CREATE TABLE lesson_score_links (
  id          TEXT PRIMARY KEY,
  user_id     TEXT REFERENCES users(id) ON DELETE RESTRICT,
  source_key  TEXT UNIQUE,
  lesson_id   TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  piece_id    TEXT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
  section_id  TEXT REFERENCES piece_sections(id) ON DELETE SET NULL,
  score_id    TEXT REFERENCES scores(id) ON DELETE SET NULL,
  start_ms    INTEGER CHECK (start_ms >= 0),
  end_ms      INTEGER,
  anchor_json TEXT NOT NULL DEFAULT '{}',
  label       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  CHECK (end_ms IS NULL OR end_ms > start_ms)
) STRICT;
CREATE INDEX lesson_score_links_lesson ON lesson_score_links(lesson_id);
CREATE INDEX lesson_score_links_piece ON lesson_score_links(piece_id);

-- 곡마다 사람별 상태. 강의 진도와 따로 움직인다
CREATE TABLE piece_states (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  piece_id     TEXT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
  favorite     INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  practicing   INTEGER NOT NULL DEFAULT 0 CHECK (practicing IN (0, 1)),
  rating       INTEGER NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
  goal         TEXT NOT NULL DEFAULT '',
  state_json   TEXT NOT NULL DEFAULT '{}',
  practiced_at INTEGER,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, piece_id)
) STRICT, WITHOUT ROWID;

-- 조율·운지·장단·루틴·반복 설정·음계·정간보처럼 이름을 붙여 저장하는 개인 설정. 형식은 화면이 정한다
CREATE TABLE user_docs (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind       TEXT NOT NULL CHECK (kind IN ('prefs', 'tuning', 'fingering', 'jangdan', 'routine', 'preset', 'scale', 'jeonggan')),
  name       TEXT NOT NULL,
  piece_id   TEXT REFERENCES pieces(id) ON DELETE CASCADE,
  score_id   TEXT REFERENCES scores(id) ON DELETE CASCADE,
  data_json  TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  trashed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX user_docs_kind ON user_docs(user_id, kind);
CREATE UNIQUE INDEX user_docs_prefs ON user_docs(user_id, name) WHERE kind = 'prefs';

CREATE TABLE user_doc_history (
  doc_id    TEXT NOT NULL REFERENCES user_docs(id) ON DELETE CASCADE,
  version   INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  saved_at  INTEGER NOT NULL,
  PRIMARY KEY (doc_id, version)
) STRICT, WITHOUT ROWID;

CREATE TABLE practice_sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  activity    TEXT NOT NULL,
  piece_id    TEXT REFERENCES pieces(id) ON DELETE SET NULL,
  section_id  TEXT REFERENCES piece_sections(id) ON DELETE SET NULL,
  score_id    TEXT REFERENCES scores(id) ON DELETE SET NULL,
  mode        TEXT NOT NULL DEFAULT '',
  range_json  TEXT NOT NULL DEFAULT '{}',
  bpm         REAL,
  rounds      INTEGER NOT NULL DEFAULT 0,
  finished    INTEGER NOT NULL DEFAULT 0 CHECK (finished IN (0, 1)),
  accurate    INTEGER CHECK (accurate IN (0, 1)),
  active_ms   INTEGER NOT NULL DEFAULT 0,
  note        TEXT NOT NULL DEFAULT '',
  started_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX practice_sessions_user ON practice_sessions(user_id, started_at DESC);
CREATE INDEX practice_sessions_piece ON practice_sessions(user_id, piece_id);

-- 실제로 연습한 시각. 한 사람의 구간은 서로 겹치지 않게 저장해 여러 탭이 두 번 세지 못한다
CREATE TABLE practice_spans (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  start_ms   INTEGER NOT NULL,
  end_ms     INTEGER NOT NULL,
  session_id TEXT NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  CHECK (end_ms > start_ms),
  PRIMARY KEY (user_id, start_ms)
) STRICT, WITHOUT ROWID;

CREATE TABLE pitch_results (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  session_id TEXT REFERENCES practice_sessions(id) ON DELETE SET NULL,
  piece_id   TEXT REFERENCES pieces(id) ON DELETE SET NULL,
  score_id   TEXT REFERENCES scores(id) ON DELETE SET NULL,
  data_json  TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX pitch_results_piece ON pitch_results(user_id, piece_id, created_at DESC);

CREATE TABLE recordings (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  file_id     TEXT NOT NULL UNIQUE REFERENCES files(id) ON DELETE RESTRICT,
  piece_id    TEXT REFERENCES pieces(id) ON DELETE SET NULL,
  score_id    TEXT REFERENCES scores(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  range_json  TEXT NOT NULL DEFAULT '{}',
  bpm         REAL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  offset_ms   INTEGER NOT NULL DEFAULT 0,
  note        TEXT NOT NULL DEFAULT '',
  trashed_at  INTEGER,
  created_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX recordings_user ON recordings(user_id, created_at DESC);

-- state: queued running review(교정 필요) done failed cancelled
CREATE TABLE conversion_jobs (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  score_id    TEXT NOT NULL REFERENCES scores(id) ON DELETE CASCADE,
  state       TEXT NOT NULL CHECK (state IN ('queued', 'running', 'review', 'done', 'failed', 'cancelled')),
  dedupe_key  TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '{}',
  attempt     INTEGER NOT NULL DEFAULT 0,
  worker      TEXT NOT NULL DEFAULT '',
  lease_until INTEGER,
  message     TEXT NOT NULL DEFAULT '',
  log         TEXT NOT NULL DEFAULT '',
  version_id  TEXT REFERENCES score_versions(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL,
  started_at  INTEGER,
  finished_at INTEGER
) STRICT;
CREATE INDEX conversion_jobs_queue ON conversion_jobs(state, created_at);
CREATE UNIQUE INDEX conversion_jobs_dedupe ON conversion_jobs(user_id, score_id, dedupe_key) WHERE state IN ('queued', 'running', 'review', 'done');

CREATE TABLE conversion_pages (
  job_id  TEXT NOT NULL REFERENCES conversion_jobs(id) ON DELETE CASCADE,
  page_no INTEGER NOT NULL,
  file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  label   TEXT NOT NULL DEFAULT '',
  xml_gz  BLOB,
  message TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (job_id, page_no)
) STRICT, WITHOUT ROWID;
