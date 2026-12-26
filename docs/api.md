# API 명세

기본 경로는 `/api/v1` 이고 본문은 JSON 입니다. 시각은 UTC 밀리초, 영상 위치는 정수 밀리초, PDF 쪽은 1부터입니다.

## 공통

- 모든 경로는 로그인 쿠키를 먼저 검사합니다. 로그인하지 않았으면 401, 소유자나 누니 ID 관리자가 아니면 403 입니다. HEAD, Range, 조건부 요청도 같습니다.
- `POST`, `PUT`, `PATCH`, `DELETE` 는 `Origin` 이 앱 주소와 같아야 하고, `/auth/me` 가 준 값을 `X-CSRF-Token` 헤더로 보내야 합니다.
- 사용자는 항상 세션에서 정합니다. 요청으로 사용자 ID 를 받지 않습니다.
- 응답에 NAS 주소, 폴더의 절대 경로, 파일의 상대 경로를 넣지 않습니다.

오류 형식:

```json
{ "error": { "code": "not_found", "message": "찾을 수 없습니다." } }
```

| 상태 | code | 뜻 |
|---|---|---|
| 400 | `invalid_input` | 잘못된 입력. `message` 에 이유 |
| 401 | `login_required` | 로그인 필요 |
| 403 | `not_owner` / `csrf` | 소유자도 관리자도 아님 / 요청 출처나 토큰이 맞지 않음 |
| 404 | `not_found` / `file_missing` | 없는 ID / NAS 에 파일이 없음 |
| 409 | `version_conflict` | 다른 기기가 먼저 진도를 저장함. `current` 에 최신 진도 |
| 409 | `conflict` / `file_changed` | 이미 처리됨 또는 겹침 / 스캔 뒤 원본이 바뀜 |
| 416 | (본문 없음) | 범위 밖. `Content-Range: bytes */전체크기` |
| 503 | `setup_required` / `nas_busy` | 필수 설정이 빔 / NAS 읽기 자리가 없음 |
| 503 | `nas_not_configured`, `nas_not_mounted`, `nas_wrong_share`, `nas_not_readonly`, `nas_no_response`, `nas_read_error`, `nas_empty` | NAS 상태별 이유 |

## 로그인

| 메서드 | 경로 | 역할 |
|---|---|---|
| GET | `/auth/nuni/login?next=/learn/…` | 누니 ID 로 이동. `next` 는 앱 안 경로만 |
| GET | `/auth/nuni/callback` | 누니 ID 가 돌려보내는 주소 |
| GET | `/api/v1/auth/me` | `{ "nickname", "csrf_token", "expires_at" }` |
| POST | `/api/v1/auth/logout` | 세션을 지우고 `{ "redirect": "누니 ID 로그아웃 주소" }` |
| GET | `/healthz` | 앱 생존 확인. NAS 를 읽지 않음 |

## 강의

| 메서드 | 경로 | 응답 |
|---|---|---|
| GET | `/dashboard` | `{ last_lesson, courses, recent_notes }` |
| GET | `/courses`, `/courses/{id}` | 과정과 완료 수. `?include_disabled=1` 이면 숨긴 과정 포함 |
| GET | `/courses/{id}/lessons`, `/lessons/{id}` | 강의 |
| GET | `/lessons/{id}/documents`, `/scores` | 강의의 교재 연결, 전체 악보 |
| GET | `/progress` | 모든 강의와 내 진도 |
| PUT | `/lesson-documents/{id}/position` | `{ "page": 4 }` → 204 |
| PUT | `/documents/{id}/page-count` | `{ "page_count": 62 }` → 204. PDF 를 처음 연 화면이 알려 줌 |

강의 예:

```json
{
  "id": "0198…", "course_id": "0198…", "course_title": "중급", "lesson_no": 1, "part_no": null, "week_no": null,
  "title": "중급1강", "song_title": "Moon River", "lesson_type": "lecture", "sort_order": 1000, "enabled": true,
  "video": { "id": "0198…", "status": "ok", "duration_ms": 2760000, "width": 1920, "height": 1080, "fps": 60, "video_codec": "h264", "audio_codec": "aac" },
  "document_count": 1, "note_count": 0,
  "progress": { "position_ms": 312000, "watched_ms": 20000, "practice_ms": 100000, "playback_rate": 1, "completion_mode": "none", "completed": false, "favorite": false, "version": 7, "studied_at": 1798250000000, "percent": 0.7 }
}
```

## 원본 전송

`GET`·`HEAD` `/videos/{id}/stream`, `/documents/{id}/content`

- `Accept-Ranges: bytes`, `Cache-Control: private, no-store`, 형식은 `video/mp4` 또는 `application/pdf`.
- 범위가 없으면 200, 맞는 범위는 206, 범위 밖은 416 입니다.
- 전송을 시작하기 전의 NAS 오류는 503 이고, 도중의 오류는 연결을 끊습니다.

## 진도

`PUT /lessons/{id}/progress`

```json
{
  "request_id": "6f1c…(UUID)", "base_version": 7,
  "position_ms": 317000, "watched": [[312000, 317000]], "practice_ms": 5000,
  "playback_rate": 1, "complete": true, "favorite": false
}
```

- `request_id` 와 `base_version` 말고는 바꿀 값만 보냅니다. 응답은 최신 진도입니다.
- 같은 `request_id` 를 다시 보내면 한 번만 반영합니다.
- `watched` 는 실제로 이어서 본 구간입니다. 서버가 겹친 곳을 합치고 영상 길이 안으로 자릅니다.
- `practice_ms` 는 이번에 더할 실제 재생 시간입니다.
- `completion_mode`: `none`, `auto`(95% 시청), `manual`(직접 완료), `dismissed`(직접 취소. 다시 자동 완료하지 않음).

## 메모와 설정

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/notes`, `/lessons/{id}/notes` | 메모 목록 |
| POST | `/lessons/{id}/notes` | `{ "position_ms", "content", "lesson_document_id"?, "page_no"? }` → 201 |
| PATCH | `/notes/{id}` | `{ "content"?, "pinned"? }` |
| DELETE | `/notes/{id}` | 204 |
| GET, PUT | `/settings` | `{ "default_rate": 0.5~2, "split_percent": 25~75, "layout": "split\|video\|score\|score_only" }` |

## 관리

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/admin/storage/status` | NAS 상태, 마지막 성공 시각, 최근 스캔과 마지막 성공 스캔 |
| GET | `/admin/storage/files?kind=video\|document` | 등록한 자료. 경로는 없음 |
| POST | `/admin/scans` | 202 `{ "id" }`. 이미 진행 중이면 409 |
| GET | `/admin/scans/{id}` | `state`: `running`, `ready`, `applied`, `failed`, `superseded` 와 변경 목록 |
| POST | `/admin/scans/{id}/apply` | `{ "decisions": [{ "item_id", "action": "add\|update\|missing\|relink\|skip", "media_id"?, "suggestion"? }] }` → 처리 개수. 하나라도 틀리면 모두 되돌림 |
| POST, PATCH | `/admin/courses`, `/admin/courses/{id}` | `title`, `level`, `instrument`, `sort_order`, `enabled` |
| PATCH | `/admin/lessons/{id}` | 제목, 곡명, 과정, 번호, 순서, `video_id`, `enabled`. 번호 0 은 비움 |
| PUT | `/admin/lessons/{id}/documents` | `{ "documents": [{ "id"?, "document_id", "start_page", "end_page", "score_page"?, "default_page"? }] }`. 목록 전체를 바꿈 |
| POST | `/admin/document-mappings/import` | `{ "course_id", "document_id", "format": "csv\|json", "content", "apply": false }` → `{ "applied", "rows" }`. 오류 줄이 하나라도 있으면 반영하지 않음 |

CSV 첫 줄은 `lesson_no,song_title,start_page,end_page,score_page` 입니다.
