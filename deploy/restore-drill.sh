#!/usr/bin/env bash
# 월 1회 실행: 최신 백업을 임시 폴더에 복원하고 내용을 센다. 운영 DB 는 읽지도 쓰지도 않는다.
set -euo pipefail
cd /srv/haegum
LAST="$(find backups/daily -name '*.db' -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2-)"
[ -n "$LAST" ] || { echo "백업이 없습니다"; exit 1; }
TMP="$(mktemp -d /srv/haegum/drill.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT
cp "$LAST" "$TMP/backup.db"
chown -R 1000:1000 "$TMP"
APP_REV="$(cat CURRENT)" docker compose run --rm --no-deps -v "$TMP:/drill" -e DATA_DIR=/drill/data haegum restore -file /drill/backup.db
