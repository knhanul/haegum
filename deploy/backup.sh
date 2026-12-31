#!/usr/bin/env bash
# 매일 systemd 타이머가 실행한다. 온라인 백업과 무결성 확인, 보존(일 7, 주 4, 월 3), 개인 파일 복사는 앱이 한다.
# BACKUP_COPY_DIR: 승인받은 별도 백업 위치. 강의 영상 마운트를 적지 않는다.
set -euo pipefail
cd /srv/haegum
docker exec haegum /nuni-music backup -dir /backups/daily
if [ -z "${BACKUP_COPY_DIR:-}" ]; then
  echo "외부 백업 미완료: BACKUP_COPY_DIR 이 비어 있어 서버 안에만 백업했습니다"
  exit 0
fi
mountpoint -q "$BACKUP_COPY_DIR" || { echo "외부 백업 실패: $BACKUP_COPY_DIR 이 마운트되지 않았습니다"; exit 1; }
# DB 와 파일 목록, 개인 악보와 녹음(files/)을 함께 옮긴다
rsync -rt --delete --include='*.db' --include='*.files.json' --include='files/***' --exclude='*' backups/daily/ "$BACKUP_COPY_DIR/"
echo "외부 백업 완료"
