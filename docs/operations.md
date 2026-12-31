# 배포와 운영

운영 주소는 `https://haegum.nuni.co.kr` 입니다. 주소, 공유, 계정 이름은 `<…>` 로 적었습니다. 실제 값은 서버에서만 채웁니다.

## 구성

```
브라우저 → Caddy(기존 컨테이너) → haegum 컨테이너:3180 → /srv/haegum/nas/lectures(SMB, 읽기 전용)
                                         ├ /srv/haegum/data/music.db(서버 디스크)
                                         └ /srv/haegum/data/files(개인 악보와 녹음)
haegum-omr 컨테이너(악보 인식) ─ 밖으로 나갈 수 없는 전용 네트워크 ─ haegum:3180
```

`haegum`, `haegum-omr` 컨테이너와 Caddy 블록 하나만 늘어납니다. 기존 컨테이너, WireGuard, 다른 NAS 마운트는 바꾸거나 다시 시작하지 않습니다. Caddy 가 호스트에서 실행되는 서버라면 `deploy/systemd/nuni-music.service` 를 씁니다.

## 처음 배포

1. **기준값을 적습니다.** `free -m`, `docker stats --no-stream`, `uptime`, 기존 사이트의 응답 시간을 남깁니다.
2. **폴더를 만듭니다.**
   ```bash
   install -d -o 1000 -g 1000 -m 700 /srv/haegum/data /srv/haegum/backups
   install -d -m 755 /srv/haegum/nas
   install -d -m 000 /srv/haegum/nas/lectures && chattr +i /srv/haegum/nas/lectures
   git clone <이 저장소> /srv/haegum/app
   ```
   마운트 지점을 잠가 두면 NAS 가 빠졌을 때 그 자리에 파일이 생기지 않습니다.
3. **NAS 를 연결합니다.** `deploy/smb/fstab.example` 의 B안(읽기 전용 전용 계정)을 권장합니다. `/etc/fstab` 을 복사해 둔 뒤 한 줄만 추가합니다.
   ```bash
   findmnt --verify
   mount /srv/haegum/nas/lectures
   findmnt -no SOURCE,FSTYPE,OPTIONS /srv/haegum/nas/lectures   # cifs 와 ro 확인
   touch /srv/haegum/nas/lectures/x                              # 실패해야 정상
   ```
4. **누니 ID 에 앱을 등록합니다.** [등록 항목](nuni-id.md#등록할-항목)
5. **설정을 채웁니다.** `deploy/.env.example` 을 `/srv/haegum/.env` 로 복사하고 `chmod 600` 합니다. `MEDIA_EXPECT_SOURCE` 는 3번에서 본 SOURCE 와 같아야 합니다.
6. **앱을 띄웁니다.** `sudo /srv/haegum/app/deploy/deploy.sh <커밋>`. 메모리 2GB, CPU 1.5개로 제한한 임시 빌더로 이미지를 만든 뒤 설정과 NAS 를 먼저 검사하고, 통과해야 컨테이너를 바꿉니다.
7. **Caddy 에 붙입니다.** DNS 를 먼저 넣고, Caddyfile 을 복사해 둔 뒤 `deploy/caddy/haegum.caddy` 블록을 추가합니다.
   ```bash
   docker exec caddy caddy validate --config /etc/caddy/Caddyfile
   docker exec caddy caddy reload --config /etc/caddy/Caddyfile
   ```
8. **확인합니다.** 시크릿 창에서 로그인 화면만 보이는지, 로그인 뒤 설정에서 스캔이 되는지, [남은 확인](verification.md)의 항목을 봅니다. 1번의 기준값과 비교합니다.
9. **백업 타이머를 켭니다.**
   ```bash
   cp /srv/haegum/app/deploy/systemd/haegum-* /etc/systemd/system/
   systemctl daemon-reload && systemctl enable --now haegum-backup.timer haegum-drill.timer
   ```

메모리 384MB, CPU 0.5개는 시험값입니다. 기존 서비스가 느려지면 `docker compose stop haegum` 으로 이 앱부터 멈추고 원인을 봅니다.

## 새 버전 배포

`/srv/haegum/app` 에서 원하는 커밋을 받은 뒤 `deploy.sh <커밋>` 을 실행합니다. 바꾸기 전에 `backups/before-deploy` 에 DB 를 백업합니다.

`deploy.sh` 가 함께 하는 일은 다음과 같습니다.

- `.env` 에 `OMR_WORKER_TOKEN` 이 없으면 무작위로 만들어 적습니다. 화면에는 찍지 않습니다.
- 인식 작업기 이미지는 `deploy/omr`, `cmd/omr-worker`, `internal/omr` 이 바뀔 때만 새로 만듭니다. 이미지를 만들 때 시험 악보를 실제로 읽고 변환해 보고, 실패하면 앱만 배포합니다.
- 앱이 정상이 된 뒤 작업기를 켜고, 개인 파일을 DB 와 대조합니다.
- `OMR=off deploy.sh <커밋>` 은 작업기를 건드리지 않습니다.

## 내 악보 폴더(NAS)

없어도 됩니다. 연결하지 않으면 화면에서 파일이나 폴더를 올려 등록합니다.

1. 악보가 든 NAS 폴더를 `/srv/haegum/nas/scores` 에 **읽기 전용**으로 마운트합니다. 방법은 강의 폴더와 같습니다.
2. `.env` 에 `SCORES_ROOT=/nas/scores` 와 `SCORES_EXPECT_SOURCE=<findmnt 의 SOURCE>` 를 함께 적습니다. 하나만 적으면 시작하지 않습니다.
3. `docker compose run --rm --no-deps haegum check-config` 로 확인하고 다시 배포합니다.

앱은 이 폴더에 쓰지 않습니다. 폴더가 끊겨도 악보를 지우지 않고, 파일이 보이지 않으면 "파일을 찾을 수 없음"으로 표시한 뒤 다시 잇게 합니다. 변환 결과는 `data` 에 둡니다.

## 악보 인식과 변환 작업기

- MuseScore 변환도 이 컨테이너가 맡습니다. 87마디 한 곡에 메모리 약 190MB, 1초 안팎이 걸립니다. 변환과 인식을 통틀어 한 번에 하나만 합니다.
- 변환기는 그 일의 임시 폴더 밖을 쓰거나 읽을 수 없고 네트워크를 열 수 없습니다. 3분이 넘으면 멈추고 이유를 남깁니다.

- 앱에 5초마다 할 일을 묻고, 있을 때만 Audiveris 를 한 번에 하나 실행합니다. 쉬는 동안의 메모리는 수십 MB 입니다.
- 300dpi A4 한 쪽에 메모리 약 500MB, CPU 1개로 10~20초가 걸립니다. 제한은 1,200MB, CPU 1개이고, CPU 가 바쁘면 다른 컨테이너가 먼저 씁니다. 서버 메모리가 모자라면 이 컨테이너가 먼저 멈춥니다(`oom_score_adj`).
- 한 쪽에 5분이 넘으면 그 쪽을 포기합니다. 컨테이너가 다시 시작되면 하던 일은 90초 뒤 다시 줄을 섭니다.
- 영상 재생이 느려지면 먼저 멈춥니다: `docker stop haegum-omr`. 맡긴 일은 남아 있고, `docker start haegum-omr` 로 이어집니다.
- NAS, DB, 바깥 인터넷에 닿지 않습니다. 쪽 그림을 받아 MusicXML 을 돌려주기만 합니다.

## 개인 악보와 녹음 파일

- 처음에는 서버 디스크의 `/srv/haegum/data/files` 에 둡니다. 한 사람에 4GB(`FILES_QUOTA_GB`)이고, 서버에 2GB 가 남지 않으면 새 파일을 받지 않습니다. 백업에도 한 벌이 더 생깁니다.
- 강의 NAS 폴더는 계속 읽기 전용입니다. 개인 파일을 NAS 에 두려면 **다른 쓰기 가능한 폴더**를 마운트하고 옮깁니다.
  ```bash
  docker compose exec -T haegum /nuni-music files-move -dir /새폴더   # 복사하고 하나씩 내용을 확인
  ```
  그다음 `.env` 의 `FILES_DIR` 과 `FILES_EXPECT_SOURCE`(`findmnt` 의 SOURCE)를 채우고 다시 배포합니다. 마운트가 빠지면 빈 폴더에 쓰지 않고 "저장 위치가 끊겼습니다"로 알립니다.
- 대조: `docker compose exec -T haegum /nuni-music files-check` 가 없어진 파일, 내용이 바뀐 파일, 기록에 없는 파일을 셉니다.

## 되돌리기

| 상황 | 방법 |
|---|---|
| 새 버전만 문제 | `deploy/rollback.sh` |
| 새 버전이 DB 구조까지 바꿈(1.x 로 되돌릴 때 포함) | `deploy/rollback.sh /backups/before-deploy/music-<시각>.db`. 그 뒤에 쓴 기록은 `data/music.db.before-restore-<시각>` 에 남습니다 |
| 악보 인식만 문제 | `docker stop haegum-omr` |
| Caddy 문제 | 복사해 둔 Caddyfile 로 되돌리고 `validate`, `reload` |
| 전부 걷어내기 | Caddy 블록 삭제와 reload, `docker compose down`, 마운트 해제, fstab 줄 삭제 |

오래된 앱은 새 구조의 DB 를 열지 않고 멈춥니다. 그때는 두 번째 방법을 씁니다.

## 화면 없이 강의 등록하고 교재 연결하기

설정 화면의 스캔 반영과 교재 쪽 연결을 서버에서 한 번에 합니다. 로그인과 상관없이 컨테이너 안에서만 실행됩니다.

```bash
cd /srv/haegum && export APP_REV="$(cat CURRENT)"
docker compose exec -T haegum /nuni-music setup-library -performance "반달 5강"          # 사본에서 미리보기
docker compose exec -T haegum /nuni-music backup -dir /backups/before-setup
docker compose exec -T haegum /nuni-music setup-library -performance "반달 5강" -apply   # 실제 반영
```

- `-performance` 는 강의가 아니라 연주로 등록할 영상입니다. 적은 낱말이 모두 들어 있는 파일이 하나여야 합니다.
- 새 파일만 등록합니다. 바뀌거나 없어진 파일, 중복과 이동 후보는 건너뛰고 이유를 알려 줍니다. 이 항목은 화면에서 정합니다.
- 이미 등록한 강의와 이미 그 교재가 연결된 강의는 고치지 않으므로 다시 실행해도 됩니다.

## 화면 없이 강의별 악보 넣기

"동영상 관리 › 강의별 악보 넣기"와 같은 일을 서버에서 합니다. 악보는 소유자 계정에 들어가고 다른 관리자에게는 보이지 않습니다. 이미 넣은 파일은 건너뛰므로 다시 실행해도 됩니다.

```sh
docker exec -i haegum /nuni-music import-scores -course 중급 -file - < 악보.zip          # 미리보기
docker exec -i haegum /nuni-music import-scores -course 중급 -file - -apply < 악보.zip   # 실제 반영
```

## 스마트폰용 영상 만들기

원본(4K 또는 1080p)은 모바일망에서 끊기므로 720p 와 480p 변환본을 미리 만들어 둡니다. 변환본은 강의 폴더 안의 숨은 폴더 `.mobile/v1` 에 두고, 앱은 원본과 같은 읽기 전용 마운트로 읽습니다. 원본은 고치지 않습니다. 변환본이 없는 강의는 원본으로 재생되므로 변환하는 동안에도 사이트를 쓸 수 있습니다.

`<쓰기 가능한 강의 폴더>` 는 같은 NAS 폴더를 쓰기 가능하게 마운트한 자리입니다. 변환 컨테이너에는 그 안의 `.mobile/v1` 만 쓰기로 붙입니다.

```sh
cd /srv/haegum
docker build -t haegum-mobile app/deploy/mobile
docker exec haegum /nuni-music mobile-list > mobile-list.tsv
mkdir -p "<쓰기 가능한 강의 폴더>/.mobile/v1"
docker run -d --name haegum-mobile --network none --restart on-failure:3 \
  --cpus 2 --cpu-shares 128 --memory 1500m --memory-swap 1500m --cap-drop ALL --security-opt no-new-privileges \
  -v /srv/haegum/nas/lectures:/in:ro -v "<쓰기 가능한 강의 폴더>/.mobile/v1":/out -v "$PWD/mobile-list.tsv":/list.tsv:ro \
  haegum-mobile
docker logs -f haegum-mobile
```

- 쓰기 마운트가 파일을 모두 root 소유로 보여 주면 기본 사용자(1000)로는 쓸 수 없습니다. 이때는 `--user 0:0` 을 더하고 나머지 제한은 그대로 둡니다. 쓸 수 있는 곳은 `/out` 뿐입니다.
- `-e LIMIT=1` 을 붙이면 하나만 만들고 끝납니다.
- `docker stop haegum-mobile` 로 멈추고 `docker start haegum-mobile` 로 이어서 합니다. 끝난 영상은 건너뜁니다.
- 강의를 더하거나 원본을 바꾸면 스캔을 반영한 뒤 목록을 새로 만들어 다시 실행합니다.

## 백업과 복원

- 매일 04:20 에 `/srv/haegum/backups/daily` 에 온라인 백업을 만들고 무결성을 확인합니다. 일 7개, 주 4개, 월 3개를 남깁니다.
- `BACKUP_COPY_DIR` 은 `systemctl edit haegum-backup.service` 로 더합니다. 저장소의 파일은 고치지 않습니다.
- `BACKUP_COPY_DIR` 을 정하기 전에는 같은 서버 안에만 백업이 있습니다. 서버 디스크가 고장 나면 기록을 잃으므로 **외부 백업 미완료** 상태입니다. 강의 영상 마운트에는 쓰지 않습니다.
- 개인 악보와 녹음은 `backups/daily/files` 에 한 번씩만 복사하고, 날짜마다 파일 목록(`music-<시각>.files.json`)을 남깁니다. 보존 기간이 지난 목록에만 있던 파일은 정리합니다.
- 매월 1일에 최신 백업을 임시 폴더에 복원하고 강의, 연결, 메모, 진도, 곡, 연습 기록 개수를 출력한 뒤 개인 파일을 하나씩 대조합니다. `journalctl -u haegum-drill` 에서 봅니다.

운영 DB 를 백업으로 되돌릴 때:

```bash
cd /srv/haegum && export APP_REV="$(cat CURRENT)"
docker compose stop haegum
docker compose run --rm --no-deps haegum restore -file /backups/daily/music-<시각>.db
docker compose up -d
```

지금 DB 는 옆에 이름을 바꿔 남겨 둡니다. 개인 파일은 없는 것만 되돌리고, 백업 뒤에 생긴 파일은 지우지 않습니다. 복원하면 로그인은 모두 풀립니다.

## 문제가 생겼을 때

| 화면 안내 | 볼 곳 |
|---|---|
| 서버 설정이 끝나지 않았습니다 | `docker compose run --rm --no-deps haegum check-config` 가 빈 설정 이름을 알려 줍니다 |
| NAS 가 연결되어 있지 않습니다 | `findmnt /srv/haegum/nas/lectures`, WireGuard 상태 |
| 연결된 폴더가 설정한 NAS 폴더와 다릅니다 | `findmnt` 의 SOURCE 와 `MEDIA_EXPECT_SOURCE` |
| 읽기 전용으로 연결되지 않아 | fstab 의 `ro` |
| 변환기가 지금 쉬고 있습니다 | `docker ps` 의 `haegum-omr`, `docker logs haegum-omr` |
| 악보 폴더에 연결할 수 없습니다 | `findmnt /srv/haegum/nas/scores`, `SCORES_ROOT`, `SCORES_EXPECT_SOURCE` |
| 개인 자료 저장 위치가 끊겼습니다 | `FILES_DIR` 의 마운트와 `FILES_EXPECT_SOURCE` |
| NAS 가 응답하지 않습니다 | NAS 전원과 VPN. 돌아오면 앱을 다시 시작하지 않아도 이어집니다 |

NAS 가 끊겨도 목록, 진도, 메모는 계속 쓸 수 있고 `/healthz` 도 정상입니다. 로그는 `docker logs haegum` 에서 보며 토큰, 쿠키, 쿼리 문자열은 남기지 않습니다.
