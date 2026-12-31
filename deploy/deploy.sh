#!/usr/bin/env bash
# 서버에서 실행: sudo /srv/haegum/app/deploy/deploy.sh <커밋>
# /srv/haegum/app 에 그 커밋의 소스가 있어야 한다. haegum 과 haegum-omr 컨테이너만 바꾼다.
# OMR=off 를 앞에 붙이면 악보 인식 작업기는 건드리지 않는다.
set -euo pipefail
REV="${1:?커밋을 적어 주세요}"
cd /srv/haegum
[ "$(git -C app rev-parse HEAD)" = "$(git -C app rev-parse "$REV^{commit}")" ] || { echo "app 폴더가 $REV 이 아닙니다"; exit 1; }
cp app/deploy/docker-compose.yml docker-compose.yml
export APP_REV="$REV"
# 작업기 이미지는 관련 소스가 바뀔 때만 새로 만든다
OMR_REV="$(git -C app rev-parse "$REV:deploy/omr" "$REV:cmd/omr-worker" "$REV:internal/omr" | sha256sum | cut -c1-12)"
export OMR_REV
# 앱과 작업기만 아는 비밀값. 한 번 만들고 화면에 찍지 않는다
if ! grep -q '^OMR_WORKER_TOKEN=..*' .env; then
  sed -i '/^OMR_WORKER_TOKEN=$/d' .env
  [ -z "$(tail -c1 .env)" ] || echo >> .env
  echo "OMR_WORKER_TOKEN=$(openssl rand -hex 32)" >> .env
fi
# 빌드가 기존 서비스를 밀어내지 않도록 메모리와 CPU 를 제한한 임시 빌더를 쓰고 지운다
trap 'docker buildx rm -f haegum-build >/dev/null 2>&1 || true' EXIT
docker buildx rm -f haegum-build >/dev/null 2>&1 || true
docker buildx create --name haegum-build --driver docker-container \
  --driver-opt memory=2g --driver-opt cpu-period=100000 --driver-opt cpu-quota=150000 >/dev/null
docker buildx build --builder haegum-build --load -f app/deploy/Dockerfile -t "haegum:$REV" app
OMR_OK=
if [ "${OMR:-on}" != off ]; then
  if docker image inspect "haegum-omr:$OMR_REV" >/dev/null 2>&1 ||
    docker buildx build --builder haegum-build --load -f app/deploy/omr/Dockerfile -t "haegum-omr:$OMR_REV" app; then
    OMR_OK=1
  else
    echo "주의: 인식 작업기 이미지를 만들지 못했습니다. 앱은 계속 배포합니다"
  fi
fi
docker buildx rm -f haegum-build >/dev/null
# 새 이미지로 설정과 NAS 연결을 먼저 검사한다. 여기서 실패하면 지금 서비스는 그대로다
docker compose run --rm --no-deps haegum check-config
if [ -f CURRENT ]; then
  # 바꾸기 전 DB 를 새 구조로 옮기기 전에 그대로 떠 둔다. 되돌릴 때 이 파일을 쓴다
  docker exec haegum /nuni-music backup -dir /backups/before-deploy
  cp CURRENT PREVIOUS
fi
docker compose up -d --no-deps haegum
for _ in $(seq 1 30); do
  if [ "$(docker inspect -f '{{.State.Health.Status}}' haegum 2>/dev/null || true)" = healthy ]; then
    echo "$REV" > CURRENT
    if [ -n "$OMR_OK" ]; then
      echo "$OMR_REV" > OMR_CURRENT
      docker compose up -d --no-deps omr
    fi
    docker compose exec -T haegum /nuni-music files-check
    echo "배포 완료: $REV"
    exit 0
  fi
  sleep 2
done
echo "상태 확인 실패. docker logs haegum 을 보고, 되돌리려면 app/deploy/rollback.sh 를 실행하세요"
exit 1
