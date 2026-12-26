# 배포와 운영

운영 주소는 `https://haegum.nuni.co.kr` 입니다. 주소, 공유, 계정 이름은 `<…>` 로 적었습니다. 실제 값은 서버에서만 채웁니다.

## 구성

```
브라우저 → Caddy(기존 컨테이너) → haegum 컨테이너:3180 → /srv/haegum/nas/lectures(SMB, 읽기 전용)
                                         └ /srv/haegum/data/music.db(서버 디스크)
```

`haegum` 컨테이너 하나와 Caddy 블록 하나만 늘어납니다. 기존 컨테이너, WireGuard, 다른 NAS 마운트는 바꾸거나 다시 시작하지 않습니다. Caddy 가 호스트에서 실행되는 서버라면 `deploy/systemd/nuni-music.service` 를 씁니다.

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

## 되돌리기

| 상황 | 방법 |
|---|---|
| 새 버전만 문제 | `deploy/rollback.sh` |
| 새 버전이 DB 구조까지 바꿈 | `deploy/rollback.sh /backups/before-deploy/music-<시각>.db` |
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

## 백업과 복원

- 매일 04:20 에 `/srv/haegum/backups/daily` 에 온라인 백업을 만들고 무결성을 확인합니다. 일 7개, 주 4개, 월 3개를 남깁니다.
- `BACKUP_COPY_DIR` 은 `systemctl edit haegum-backup.service` 로 더합니다. 저장소의 파일은 고치지 않습니다.
- `BACKUP_COPY_DIR` 을 정하기 전에는 같은 서버 안에만 백업이 있습니다. 서버 디스크가 고장 나면 기록을 잃으므로 **외부 백업 미완료** 상태입니다. 강의 영상 마운트에는 쓰지 않습니다.
- 매월 1일에 최신 백업을 임시 폴더에 복원하고 강의, 연결, 메모, 진도 개수를 출력합니다. `journalctl -u haegum-drill` 에서 봅니다.

운영 DB 를 백업으로 되돌릴 때:

```bash
cd /srv/haegum && export APP_REV="$(cat CURRENT)"
docker compose stop haegum
docker compose run --rm --no-deps haegum restore -file /backups/daily/music-<시각>.db
docker compose up -d
```

지금 DB 는 옆에 이름을 바꿔 남겨 둡니다. 복원하면 로그인은 모두 풀립니다.

## 문제가 생겼을 때

| 화면 안내 | 볼 곳 |
|---|---|
| 서버 설정이 끝나지 않았습니다 | `docker compose run --rm --no-deps haegum check-config` 가 빈 설정 이름을 알려 줍니다 |
| NAS 가 연결되어 있지 않습니다 | `findmnt /srv/haegum/nas/lectures`, WireGuard 상태 |
| 연결된 폴더가 설정한 NAS 폴더와 다릅니다 | `findmnt` 의 SOURCE 와 `MEDIA_EXPECT_SOURCE` |
| 읽기 전용으로 연결되지 않아 | fstab 의 `ro` |
| NAS 가 응답하지 않습니다 | NAS 전원과 VPN. 돌아오면 앱을 다시 시작하지 않아도 이어집니다 |

NAS 가 끊겨도 목록, 진도, 메모는 계속 쓸 수 있고 `/healthz` 도 정상입니다. 로그는 `docker logs haegum` 에서 보며 토큰, 쿠키, 쿼리 문자열은 남기지 않습니다.
