#!/usr/bin/env bash
# 서버에서 실행: sudo /srv/haegum/app/deploy/deploy.sh <커밋>
# /srv/haegum/app 에 그 커밋의 소스가 있어야 한다. haegum 컨테이너만 바꾼다.
set -euo pipefail
REV="${1:?커밋을 적어 주세요}"
cd /srv/haegum
[ "$(git -C app rev-parse HEAD)" = "$(git -C app rev-parse "$REV^{commit}")" ] || { echo "app 폴더가 $REV 이 아닙니다"; exit 1; }
cp app/deploy/docker-compose.yml docker-compose.yml
export APP_REV="$REV"
# 빌드가 기존 서비스를 밀어내지 않도록 메모리와 CPU 를 제한한 임시 빌더를 쓰고 지운다
trap 'docker buildx rm -f haegum-build >/dev/null 2>&1 || true' EXIT
docker buildx rm -f haegum-build >/dev/null 2>&1 || true
docker buildx create --name haegum-build --driver docker-container \
  --driver-opt memory=2g --driver-opt cpu-period=100000 --driver-opt cpu-quota=150000 >/dev/null
docker buildx build --builder haegum-build --load -f app/deploy/Dockerfile -t "haegum:$REV" app
docker buildx rm -f haegum-build >/dev/null
# 새 이미지로 설정과 NAS 연결을 먼저 검사한다. 여기서 실패하면 지금 서비스는 그대로다
docker compose run --rm --no-deps haegum check-config
if [ -f CURRENT ]; then
  APP_REV="$(cat CURRENT)" docker compose exec -T haegum /nuni-music backup -dir /backups/before-deploy
  cp CURRENT PREVIOUS
fi
docker compose up -d
for _ in $(seq 1 30); do
  if [ "$(docker inspect -f '{{.State.Health.Status}}' haegum 2>/dev/null || true)" = healthy ]; then
    echo "$REV" > CURRENT
    echo "배포 완료: $REV"
    exit 0
  fi
  sleep 2
done
echo "상태 확인 실패. docker logs haegum 을 보고, 되돌리려면 app/deploy/rollback.sh 를 실행하세요"
exit 1
