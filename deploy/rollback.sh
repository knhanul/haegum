#!/usr/bin/env bash
# 서버에서 실행: sudo /srv/haegum/app/deploy/rollback.sh [백업파일]
# 직전 이미지로 되돌린다. 새 버전이 DB 구조를 바꿨다면 배포 직전 백업(/backups/before-deploy/...)을 함께 적는다.
set -euo pipefail
cd /srv/haegum
if [ -f PREVIOUS ]; then REV="$(cat PREVIOUS)"; else REV="$(cat CURRENT)"; fi
export APP_REV="$REV"
docker image inspect "haegum:$REV" >/dev/null
docker compose stop haegum
if [ -n "${1:-}" ]; then docker compose run --rm --no-deps haegum restore -file "$1"; fi
docker compose up -d --no-build
echo "$REV" > CURRENT
echo "되돌림: $REV. docker inspect -f '{{.State.Health.Status}}' haegum 으로 상태를 확인하세요"
