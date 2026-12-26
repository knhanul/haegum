# 지시서와 다르게 정한 점

| 지시서 | 구현 | 이유 |
|---|---|---|
| 127.0.0.1 과 systemd | Docker 컨테이너가 기본, systemd 는 예시로 제공 | 기존 서비스와 Caddy 가 모두 컨테이너라 Caddy 가 호스트의 127.0.0.1 에 닿지 못합니다. 포트를 밖으로 열지 않는 점은 같습니다 |
| `/opt`, `/etc`, `/var/lib` 경로 | `/srv/haegum` | 서버의 다른 서비스와 같은 배치입니다 |
| `/auth/login`, `/auth/callback` | `/auth/nuni/login`, `/auth/nuni/callback` | www 의 경로 관례를 따랐습니다 |
| ffprobe 로 분석 | MP4 머리말을 직접 읽음. ffprobe 는 선택(`FFPROBE_PATH`) | 서버에 ffmpeg 가 없습니다. 파일마다 8MB 이하만 읽어 NAS 부담도 작습니다 |
| 필요 시 Zustand | 쓰지 않음 | 화면 상태가 React 기본 기능으로 충분합니다 |
| `lessons.lesson_no` | `part_no` 추가 | 한 강의가 여러 파트로 나뉜 파일이 있습니다 |
| API 목록 | `/scores`, `/documents/{id}/page-count` 추가 | 악보실 목록과 쪽수 저장에 필요합니다 |
| NAS 동시 읽기 4개 | 읽는 동안만 자리를 차지. 열린 전송은 12개까지 | 브라우저가 받지 않는 동안에도 자리를 잡으면 한 사람의 여러 탭만으로 막힙니다. 멈춘 읽기는 실제로 끝날 때까지 자리를 놓지 않습니다 |

## 더한 안전장치

- 마운트가 cifs 인지, 예상한 공유인지, 읽기 전용인지 NAS 를 읽지 않고 확인합니다. 하나라도 다르면 자료를 보내지 않습니다.
- 파일은 `os.Root` 로만 열어 심볼릭 링크와 상위 경로로 나갈 수 없습니다.
- 스캔에서 제외할 폴더를 설정으로 정합니다(`MEDIA_EXCLUDE_DIRS`).
- 공용 Caddy 로그 설정을 가져오지 않습니다. 전체 주소를 남기면 로그인 `code` 와 `state` 가 기록되기 때문입니다.
