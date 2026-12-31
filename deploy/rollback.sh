#!/usr/bin/env bash
# 서버에서 실행: sudo /srv/haegum/app/deploy/rollback.sh [백업파일]
# 직전 이미지로 되돌린다. 새 버전이 DB 구조를 바꿨다면 배포 직전 백업(/backups/before-deploy/...)을 함께 적는다.
# 개인 악보와 녹음 파일은 지우지 않는다. 옛 버전은 이 파일을 쓰지 않으므로, 다시 새 버전으로 올리면 이어서 쓸 수 있다.
set -euo pipefail
cd /srv/haegum
if [ -f PREVIOUS ]; then REV="$(cat PREVIOUS)"; else REV="$(cat CURRENT)"; fi
export APP_REV="$REV"
docker image inspect "haegum:$REV" >/dev/null
docker rm -f haegum-omr >/dev/null 2>&1 || true
docker compose stop haegum
if [ -n "${1:-}" ]; then
  # 지금 DB 는 data 폴더에 이름을 바꿔 남는다
  docker compose run --rm --no-deps haegum restore -file "$1"
fi
docker compose up -d --no-build --no-deps haegum
echo "$REV" > CURRENT
echo "되돌림: $REV. docker inspect -f '{{.State.Health.Status}}' haegum 으로 상태를 확인하세요"
echo "악보 인식 작업기는 꺼 두었습니다. 다시 켜려면 deploy.sh 를 실행하세요"
