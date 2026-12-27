#!/usr/bin/env bash
# 월 1회 실행: 최신 백업을 임시 폴더에 복원하고 내용을 센다. 개인 파일도 되돌려 하나씩 내용을 대조한다. 운영 DB 는 읽지도 쓰지도 않는다.
set -euo pipefail
cd /srv/haegum
LAST="$(find backups/daily -name '*.db' -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2-)"
[ -n "$LAST" ] || { echo "백업이 없습니다"; exit 1; }
TMP="$(mktemp -d /srv/haegum/drill.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT
cp "$LAST" "$TMP/backup.db"
if [ -f "${LAST%.db}.files.json" ]; then
  cp "${LAST%.db}.files.json" "$TMP/backup.files.json"
  if [ -d backups/daily/files ]; then cp -al backups/daily/files "$TMP/files"; fi
fi
chown 1000:1000 "$TMP" "$TMP"/backup.*
APP_REV="$(cat CURRENT)"
export APP_REV
drill() { docker compose run --rm --no-deps -v "$TMP:/drill" -e DATA_DIR=/drill/data -e FILES_DIR=/drill/data/files -e FILES_EXPECT_SOURCE= haegum "$@"; }
drill restore -file /drill/backup.db
drill files-check
