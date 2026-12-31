# 누니 뮤직 · 해금 강의실

집 NAS 에 있는 해금 강의와 MuseScore 악보를 PC 와 휴대전화에서 이어 보고, 내 악보와 정간보를 피아노, 메트로놈, 장단에 맞춰 연습하는 개인용 웹앱입니다. 강의에서, 악보에서, 또는 악보 없이 바로 시작할 수 있습니다. 누니 ID 로 로그인하고, 설정한 소유자와 누니 ID 관리자만 쓸 수 있습니다.

- 서버: Go 한 개 실행 파일(화면 포함), SQLite. 영상은 변환하거나 복사하지 않고 원본을 Range 로 보냅니다.
- 화면: React, TypeScript, Vite, Tailwind CSS, PDF.js, Verovio(모두 직접 호스팅). 음정 분석은 브라우저 안에서만 합니다.
- 악보 인식과 변환: Audiveris 와 MuseScore 3.6.2 를 인터넷이 없는 별도 컨테이너로 돌립니다. 악보를 외부로 보내지 않습니다.

## 빌드와 시험

Go 1.27, Node 24 가 필요합니다. 시험에는 ffmpeg 와 Playwright(Chromium) 도 씁니다.

```bash
cd web && npm ci && npm test && npm run build && cd ..
go vet ./... && go test ./...
go build -o bin/nuni-music ./cmd/nuni-music
node e2e/run.cjs                                  # 합성 영상과 가짜 누니 ID 로 실제 브라우저 시험
CADDY=/경로/caddy SHOTS=/tmp/shots node e2e/run.cjs   # Caddy 비교와 화면 저장까지
OMR_BIN=/opt/audiveris/bin/Audiveris node e2e/run.cjs  # 자동 악보 인식까지
MSCORE_BIN=/opt/musescore/bin/mscore-portable MSCORE_LIB=/opt/musescore/lib ONLY=studio node e2e/run.cjs  # MuseScore 변환과 3.0 화면
MSCORE_BIN=/opt/musescore/bin/mscore-portable MSCORE_LIB=/opt/musescore/lib ONLY=arrange node e2e/run.cjs  # 모든 악기로 편곡해 저장
ONLY=song node e2e/run.cjs  # 반주 음원을 넣고 맞춰 실제로 울린 소리를 잼
```

`ONLY=core|practice|scores|follow|phone|studio` 로 나눠 돌릴 수 있고, `E2E_PORT` 를 다르게 주면 함께 돌아갑니다.

로컬에서 띄우려면 `deploy/.env.example` 의 값을 환경변수로 넣고 `bin/nuni-music serve` 를 실행합니다. `PUBLIC_ORIGIN` 이 `http://localhost:3180` 이면 `MEDIA_EXPECT_SOURCE=local` 로 로컬 폴더를 쓸 수 있습니다. 로그인을 건너뛰는 설정은 없으므로 로컬에서도 누니 ID 에 등록한 앱이 필요합니다.

## 폴더

| 위치 | 내용 |
|---|---|
| `cmd/nuni-music` | 서버와 백업·복원 명령 |
| `cmd/omr-worker` | 악보 인식과 변환 작업기 |
| `internal` | 설정, 인증, DB 와 마이그레이션, 원본 전송, 스캔, API |
| `web` | 화면 |
| `data` | 중급 1~30강과 고급 1~32강 교재 쪽 매핑 |
| `deploy` | Docker, Caddy, systemd, SMB 예시와 배포·백업 스크립트 |
| `e2e` | 브라우저 시험 |

## 문서

- [API 명세](docs/api.md)
- [누니 ID 연동 근거와 등록 항목](docs/nuni-id.md)
- [배포, 백업, 복구, 되돌리기](docs/operations.md)
- [3.0 진행표](docs/progress-3.0.md)
- [2.0 진행표](docs/progress-2.0.md)
- [검증 결과와 남은 확인](docs/verification.md)
- [함께 쓰는 자료와 라이선스, 장단 출처](docs/licenses.md)
- [지시서와 다르게 정한 점](docs/decisions.md)

영상, 교재 PDF, 비밀값, 서버의 실제 주소는 이 저장소에 넣지 않습니다.
