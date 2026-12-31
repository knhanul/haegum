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

`GET`·`HEAD` `/videos/{id}/hls/{master.m3u8|720.m3u8|480.m3u8|720.mp4|480.mp4}` 스마트폰용 변환본. 없으면 404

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

## 곡과 악보

곡과 악보에는 공용(교재, `shared: true`)과 개인 자료가 있습니다. 개인 자료는 올린 사람에게만 보이고, 다른 사람의 자료는 있는지도 알려 주지 않고 404 로 답합니다. 공용 곡에 붙인 표시, 상태, 연습 기록은 사람마다 따로 저장합니다.

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET, POST | `/pieces` | 곡 목록, 새 곡 `{ title, composer?, genre?, level?, tags? }` |
| GET, PATCH, DELETE | `/pieces/{id}` | 곡과 악보, 연결된 강의, 정간보. PATCH 의 `state` 는 내 연습 설정과 즐겨찾기 |
| POST | `/scores` | `{ piece_id, title, format: "pdf\|image\|musicxml\|midi", notation: "staff\|jeonggan", edition, files: [{ file_id, view }] }` |
| GET, PATCH, DELETE | `/scores/{id}` | 악보 하나 |
| POST | `/scores/{id}/split` | PDF 의 쪽 범위를 다른 곡으로 나눔. 원본 파일은 함께 씀 |
| GET, POST | `/scores/{id}/versions` | 연주용 판 목록, 새 판 `{ xml, parent_id, origin, label, reviewed }`. 그사이 새 판이 생겼으면 409 `version_conflict` |
| PATCH | `/versions/{id}` | 검토 여부, 이름, 이 판으로 되돌리기 |
| GET | `/versions/{id}/xml` | MusicXML |
| GET, PUT | `/scores/{id}/annotations` | 운지, 줄, 활, 시김새, 메모, 구간 같은 내 표시 |
| GET, POST, PUT, DELETE | `/lessons/{id}/links`, `/links`, `/links/{id}` | 강의 시각과 악보 마디의 연결 |
| GET | `/clips` | 내가 정한 연주 구간. 연결의 `anchor.play` 가 참이고 시작과 끝이 있는 것 |
| POST | `/lesson-scores/import` | `{ course_id, files: [{ name, data(base64) }], choices: [{ name, lesson_ids, skip }], apply }`. `apply` 가 거짓이면 결과만 보여 주고 저장하지 않음 |
| POST | `/{pieces\|scores\|recordings\|docs}/{id}/restore` | 휴지통에서 되살림 |
| DELETE | `/trash/{kind}/{id}` | 완전히 지움 |

## 개인 파일

- `POST /files?kind=score|recording|omr&name=…` 본문은 파일 그대로. 형식은 내용으로 확인합니다. 201 `{ id, … }`, 용량이 차면 507, 저장 위치가 끊기면 503.
- `GET /files/{id}/content` 본인만. Range 를 지원합니다.
- `POST /files/{id}/relink` 없어진 원본을 같은 내용의 파일로 다시 잇습니다.

## 개인 문서

`/docs?kind=prefs|tuning|fingering|jangdan|routine|preset|scale|jeonggan`. `PUT /docs/{id}` 는 `{ kind, name?, data, base_version }` 이고, 판이 다르면 409 `version_conflict` 와 지금 내용(`current`)을 돌려줍니다. 앞의 내용은 `/docs/{id}/history` 에 남습니다.

## 연습과 녹음

| 메서드 | 경로 | 내용 |
|---|---|---|
| PUT | `/practice/sessions/{id}` | 연습 한 번. 같은 id 로 다시 보내면 합치지 않고 바꿉니다 |
| GET | `/practice/sessions`, `/practice/stats` | 기록과 기간별 합계(한국 시각 기준) |
| POST, GET | `/practice/pitch` | 음별 차이 요약. 소리는 보내지 않습니다 |
| GET, POST, PATCH, DELETE | `/recordings`, `/recordings/{id}` | 녹음 정보. 파일은 `/files` 로 먼저 올립니다 |

## 자동 인식

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/conversions/status` | `{ enabled, online, queued, running }` |
| GET | `/conversions/find?score_id&key` | 같은 쪽과 보정으로 맡긴 일 |
| POST | `/conversions` | `{ score_id, key, options, pages: [{ file_id, label }] }`. `key` 가 같은 일은 새로 만들지 않습니다 |
| GET | `/conversions/{id}` | `state`: `queued`, `running`, `review`(끝남, 검토 전), `done`, `failed`, `cancelled` |
| POST | `/conversions/{id}/cancel`, `/conversions/{id}/retry` | 취소, 다시 |

작업기는 `/worker/claim`, `/worker/jobs/{id}/…` 를 `Authorization: Bearer <OMR_WORKER_TOKEN>` 으로 부릅니다. 로그인 쿠키로는 부를 수 없고, 작업기 토큰으로는 다른 API 를 부를 수 없습니다. 기한은 90초이며 소식이 끊기면 다시 줄을 섭니다. 세 번 멈추면 실패로 끝냅니다.

### 연주 구간의 `anchor`

`{ play: true, from, to, once, sync }`. `from`, `to` 는 0부터 센 처음과 끝 마디(없으면 전체), `once` 는 반복 기호를 따르지 않음, `sync` 는 `[마디 차례, 영상 시각 ms]` 의 목록입니다. `sync` 가 없으면 구간 길이를 악보의 박 비율로 나눠 위치를 어림합니다.

## 악보 작업실 (3.0)

바꾸는 요청은 모두 로그인, CSRF 와 소유자를 확인합니다. 남의 자료는 404 입니다. 동시에 고치면 409 와 지금 내용을 돌려줍니다.

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/score-folders?path` | NAS 악보 폴더 안의 폴더와 파일 수 |
| POST, GET, DELETE | `/imports`, `/imports/{id}` | 등록 묶음. 파일별 판정(`new`, `same`, `edition`, `error`)과 상태 |
| PATCH | `/imports/{id}` | 등록하기 전에 묶음의 악기 정하기 (`instrument`) |
| POST | `/imports/{id}/files` | 파일이나 ZIP 올리기 |
| PATCH | `/imports/{id}/items` | 고르기, 이름, 판으로 잇기 |
| POST | `/imports/{id}/start`, `pause`, `resume`, `retry` | 시작, 멈춤, 이어서, 실패한 것만 다시 |
| GET | `/imports/{id}/report.csv` | 결과표 |
| GET, POST, DELETE | `/watches`, `/watches/scan` | 살피는 폴더와 지금 다시 살피기 |
| GET | `/facts`, `/versions/{id}/info`, `/sources` | 분석값, 변환 차이, 가져온 자리 |
| PUT | `/scores/{id}/parts` | 성부의 이름, 숨김, 소리 |
| POST | `/arrangements` | 편곡을 새 악보로 저장. 바탕 판과 설정을 함께 남깁니다 |
| GET, PUT | `/arrangements/{id}` | 저장한 편곡의 설정과 바탕 판. PUT 은 `parent_id` 가 지금 판일 때만 새 판으로 쌓고, 아니면 409 |
| GET, POST, PATCH, DELETE | `/backings?score_id=`, `/backings`, `/backings/{id}` | 반주 음원. 목록은 같은 곡의 것을 모두 줍니다. `sync` 는 `[[연주 차례의 마디, 음원 ms], ...]`. 파일은 `/files?kind=recording` 으로 먼저 올립니다 |
| GET, POST, DELETE | `/exports`, `/songbooks` | `mscz`, `mxl`, `pdf`, `mid`, `mp3`, `png`, `svg`. 같은 판과 설정은 다시 만들지 않습니다 |
| GET | `/engine` | 변환기 상태와 남은 일 |

### 운지 사전

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET, POST, PUT | `/fingering/systems`, `/fingering/systems/{id}`, `/fingering/systems/{id}/symbols` | 표기 체계와 기호의 뜻(버전과 이력) |
| GET, POST | `/fingering/groups`, `/fingering/assign` | 줄의 형식 묶음과 역할 정하기 |
| GET, PUT | `/fingering/systems/{id}/chart` | 운지표. 음 높이마다 기본 운지와 다른 자리. PUT 은 표 전체를 바꿈 |
| GET | `/fingering/systems/{id}/cases`, `/evaluation`, `/symbols.csv` | 사례, 곡을 빼고 맞혀 본 결과, 기호표 |
| POST | `/fingering/preview` | 판, 체계, 구간, 보호 방법을 받아 `preview_id`, 기준 버전, 음별 후보와 근거, 보류 까닭, 바뀔 수를 돌려줍니다 |
| POST | `/fingering/apply` | 미리보기 ID 와 고른 음, 중복 방지 키. 그 사이 바뀌었으면 409 |
| POST | `/fingering/batches/{id}/undo` | 묶음 취소. 그 뒤 손으로 고친 음은 두고 알려 줍니다 |
| POST | `/fingering/edit`, `/reject`, `/rebuild` | 직접 수정과 잠금, 거절, 사례 다시 모으기 |
| GET, POST | `/fingering/backup`, `/fingering/restore` | JSON 백업. `apply: false` 면 충돌과 사라진 출처만 보여 줍니다 |

### 보면대와 기기 연결

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET, POST, PUT, DELETE | `/setlists` | 공연 순서 |
| GET, PUT | `/scores/{id}/ink` | 쪽마다의 필기 |
| POST | `/remotes`, `/remotes/join` | 한 번 쓰는 연결 번호 만들기와 들어가기 |
| GET | `/remotes/{id}/socket` | WebSocket. `state`, `cmd`, `pitch`, `ping`. 순번이 지난 명령과 이미 처리한 ID 는 버립니다 |

작업기는 `/worker/engine/…` 도 `OMR_WORKER_TOKEN` 으로 부릅니다.
