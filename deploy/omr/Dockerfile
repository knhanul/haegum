# 악보 인식 작업기. 저장소 루트에서: docker build -f deploy/omr/Dockerfile -t haegum-omr .
FROM golang:1.27-alpine AS worker
WORKDIR /src
COPY go.mod ./
COPY cmd/omr-worker ./cmd/omr-worker
COPY internal/omr ./internal/omr
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /omr-worker ./cmd/omr-worker

FROM ubuntu:24.04
# Audiveris 5.10.2(AGPL-3.0). 고치지 않은 공식 배포본이다. 소스: https://github.com/Audiveris/audiveris/tree/5.10.2
ADD --checksum=sha256:cadb9fafc0be228718c2fbef2e802e04787241150398714251b00c51e31b5198 \
  https://github.com/Audiveris/audiveris/releases/download/5.10.2/Audiveris-5.10.2-ubuntu24.04-x86_64.deb /tmp/audiveris.deb
RUN apt-get update \
  && apt-get install -y --no-install-recommends libasound2t64 libx11-6 libxext6 libxi6 libxrender1 libxtst6 zlib1g fontconfig fonts-dejavu-core \
  && dpkg -x /tmp/audiveris.deb / && rm -rf /tmp/audiveris.deb /var/lib/apt/lists/*
COPY --from=worker /omr-worker /omr-worker
# 배포본의 기본값은 -Xms512m -Xmx8G 다. 이 값이 뒤에 붙어 이긴다
ENV _JAVA_OPTIONS="-Xms64m -Xmx800m -XX:+UseSerialGC -XX:ActiveProcessorCount=1 -Djava.awt.headless=true"
USER 1000:1000
# 이미지 안에서 실제 악보 한 쪽을 읽어 보고, 못 읽으면 이미지를 만들지 않는다
COPY deploy/omr/sample.png /sample.png
RUN mkdir /tmp/t && HOME=/tmp/t /opt/audiveris/bin/Audiveris -batch -transcribe -export -output /tmp/t /sample.png >/tmp/t/log 2>&1; \
  test -s /tmp/t/sample.mxl || { tail -30 /tmp/t/log; exit 1; }; rm -rf /tmp/t
ENTRYPOINT ["/omr-worker"]
