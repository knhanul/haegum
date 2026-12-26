-- 시각은 모두 UTC 유닉스 밀리초(INTEGER), 영상 위치는 밀리초, PDF 페이지는 1부터.
-- 기본 키는 UUID 문자열이며 API 에도 그대로 쓴다.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  issuer        TEXT NOT NULL,
  subject       TEXT NOT NULL,
  nickname      TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL,
  UNIQUE (issuer, subject)
) STRICT;

CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf         TEXT NOT NULL,
  id_token_enc BLOB,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  revoked_at   INTEGER
) STRICT;

CREATE TABLE courses (
  id         TEXT PRIMARY KEY,
  instrument TEXT NOT NULL DEFAULT '해금',
  title      TEXT NOT NULL UNIQUE,
  level      TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- status: pending(분석 전) ok unsupported(브라우저가 재생하지 못할 수 있음) failed(분석 실패) missing(최근 스캔에 없음)
CREATE TABLE media_files (
  id            TEXT PRIMARY KEY,
  relative_path TEXT NOT NULL UNIQUE,
  kind          TEXT NOT NULL CHECK (kind IN ('video', 'document')),
  display_name  TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  mtime_ms      INTEGER NOT NULL,
  duration_ms   INTEGER,
  video_codec   TEXT,
  audio_codec   TEXT,
  width         INTEGER,
  height        INTEGER,
  fps           REAL,
  bitrate       INTEGER,
  page_count    INTEGER,
  status        TEXT NOT NULL CHECK (status IN ('pending', 'ok', 'unsupported', 'failed', 'missing')),
  status_note   TEXT NOT NULL DEFAULT '',
  scanned_at    INTEGER NOT NULL
) STRICT;
CREATE INDEX media_files_status ON media_files(status);

CREATE TABLE lessons (
  id          TEXT PRIMARY KEY,
  course_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  video_id    TEXT REFERENCES media_files(id) ON DELETE RESTRICT,
  lesson_no   INTEGER,
  part_no     INTEGER,
  week_no     INTEGER,
  title       TEXT NOT NULL,
  song_title  TEXT NOT NULL DEFAULT '',
  lesson_type TEXT NOT NULL CHECK (lesson_type IN ('lecture', 'performance')),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  sort_key    TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX lessons_order ON lessons(course_id, lesson_type, sort_order, sort_key);
CREATE INDEX lessons_video ON lessons(video_id);

CREATE TABLE lesson_documents (
  id           TEXT PRIMARY KEY,
  lesson_id    TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  document_id  TEXT NOT NULL REFERENCES media_files(id) ON DELETE RESTRICT,
  start_page   INTEGER NOT NULL CHECK (start_page >= 1),
  end_page     INTEGER NOT NULL,
  score_page   INTEGER,
  default_page INTEGER NOT NULL,
  CHECK (end_page >= start_page),
  CHECK (score_page IS NULL OR score_page BETWEEN start_page AND end_page),
  CHECK (default_page BETWEEN start_page AND end_page),
  UNIQUE (lesson_id, document_id, start_page, end_page)
) STRICT;
CREATE INDEX lesson_documents_document ON lesson_documents(document_id);

-- completion_mode: none, auto(95% 시청), manual(직접 완료), dismissed(직접 취소. 자동 완료를 다시 하지 않음)
CREATE TABLE progress (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  lesson_id       TEXT NOT NULL REFERENCES lessons(id) ON DELETE RESTRICT,
  position_ms     INTEGER NOT NULL DEFAULT 0 CHECK (position_ms >= 0),
  watched_ms      INTEGER NOT NULL DEFAULT 0 CHECK (watched_ms >= 0),
  practice_ms     INTEGER NOT NULL DEFAULT 0 CHECK (practice_ms >= 0),
  playback_rate   REAL NOT NULL DEFAULT 1 CHECK (playback_rate BETWEEN 0.5 AND 2),
  completion_mode TEXT NOT NULL DEFAULT 'none' CHECK (completion_mode IN ('none', 'auto', 'manual', 'dismissed')),
  favorite        INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  version         INTEGER NOT NULL DEFAULT 0,
  studied_at      INTEGER,
  updated_at      INTEGER NOT NULL,
  UNIQUE (user_id, lesson_id)
) STRICT;
CREATE INDEX progress_recent ON progress(user_id, studied_at DESC);

CREATE TABLE watched_ranges (
  progress_id TEXT NOT NULL REFERENCES progress(id) ON DELETE CASCADE,
  start_ms    INTEGER NOT NULL CHECK (start_ms >= 0),
  end_ms      INTEGER NOT NULL,
  CHECK (end_ms > start_ms),
  PRIMARY KEY (progress_id, start_ms)
) STRICT, WITHOUT ROWID;

-- 같은 저장 요청이 다시 와도 연습 시간이 두 번 더해지지 않게 한다
CREATE TABLE progress_requests (
  request_id  TEXT PRIMARY KEY,
  progress_id TEXT NOT NULL REFERENCES progress(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX progress_requests_age ON progress_requests(created_at);

CREATE TABLE document_positions (
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  lesson_document_id TEXT NOT NULL REFERENCES lesson_documents(id) ON DELETE CASCADE,
  last_page          INTEGER NOT NULL CHECK (last_page >= 1),
  updated_at         INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_document_id)
) STRICT;

CREATE TABLE notes (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  lesson_id          TEXT NOT NULL REFERENCES lessons(id) ON DELETE RESTRICT,
  position_ms        INTEGER NOT NULL CHECK (position_ms >= 0),
  lesson_document_id TEXT REFERENCES lesson_documents(id) ON DELETE SET NULL,
  page_no            INTEGER CHECK (page_no >= 1),
  content            TEXT NOT NULL,
  pinned             INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
) STRICT;
CREATE INDEX notes_lesson ON notes(user_id, lesson_id, position_ms);
CREATE INDEX notes_recent ON notes(user_id, updated_at DESC);

CREATE TABLE settings (
  user_id          TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferences_json TEXT NOT NULL,
  updated_at       INTEGER NOT NULL
) STRICT;

-- state: running ready(미리보기 완료) applied failed superseded(더 새로운 스캔이 있음)
CREATE TABLE scan_runs (
  id           TEXT PRIMARY KEY,
  state        TEXT NOT NULL CHECK (state IN ('running', 'ready', 'applied', 'failed', 'superseded')),
  started_at   INTEGER NOT NULL,
  finished_at  INTEGER,
  counts_json  TEXT NOT NULL DEFAULT '{}',
  preview_json TEXT,
  safe_error   TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE UNIQUE INDEX scan_runs_one_running ON scan_runs(state) WHERE state = 'running';
CREATE INDEX scan_runs_started ON scan_runs(started_at DESC);
