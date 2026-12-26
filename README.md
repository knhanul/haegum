# 누니 뮤직 · 해금 강의실

집 NAS 에 있는 해금 강의를 PC 와 휴대전화에서 이어 보고, 같은 화면에서 교재를 펼쳐 구간을 반복 연습하는 개인용 웹앱입니다. 누니 ID 로 로그인하고, 설정한 소유자와 누니 ID 관리자만 쓸 수 있습니다.

- 서버: Go 한 개 실행 파일(화면 포함), SQLite. 영상은 변환하거나 복사하지 않고 원본을 Range 로 보냅니다.
- 화면: React, TypeScript, Vite, Tailwind CSS, PDF.js(직접 호스팅).

## 빌드와 시험

Go 1.27, Node 24 가 필요합니다. 시험에는 ffmpeg 와 Playwright(Chromium) 도 씁니다.

```bash
cd web && npm ci && npm test && npm run build && cd ..
go vet ./... && go test ./...
go build -o bin/nuni-music ./cmd/nuni-music
node e2e/run.cjs                                  # 합성 영상과 가짜 누니 ID 로 실제 브라우저 시험
CADDY=/경로/caddy SHOTS=/tmp/shots node e2e/run.cjs   # Caddy 비교와 화면 저장까지
```

로컬에서 띄우려면 `deploy/.env.example` 의 값을 환경변수로 넣고 `bin/nuni-music serve` 를 실행합니다. `PUBLIC_ORIGIN` 이 `http://localhost:3180` 이면 `MEDIA_EXPECT_SOURCE=local` 로 로컬 폴더를 쓸 수 있습니다. 로그인을 건너뛰는 설정은 없으므로 로컬에서도 누니 ID 에 등록한 앱이 필요합니다.

## 폴더

| 위치 | 내용 |
|---|---|
| `cmd/nuni-music` | 서버와 백업·복원 명령 |
| `internal` | 설정, 인증, DB 와 마이그레이션, 원본 전송, 스캔, API |
| `web` | 화면 |
| `data` | 중급 1~30강과 고급 1~32강 교재 쪽 매핑 |
| `deploy` | Docker, Caddy, systemd, SMB 예시와 배포·백업 스크립트 |
| `e2e` | 브라우저 시험 |

## 문서

- [API 명세](docs/api.md)
- [누니 ID 연동 근거와 등록 항목](docs/nuni-id.md)
- [배포, 백업, 복구, 되돌리기](docs/operations.md)
- [검증 결과와 남은 확인](docs/verification.md)
- [지시서와 다르게 정한 점](docs/decisions.md)

영상, 교재 PDF, 비밀값, 서버의 실제 주소는 이 저장소에 넣지 않습니다.
