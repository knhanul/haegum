# 악보 인식과 MuseScore 변환 작업기. 저장소 루트에서: docker build -f deploy/omr/Dockerfile -t haegum-omr .
FROM golang:1.27-alpine AS worker
WORKDIR /src
COPY go.mod ./
COPY cmd/omr-worker ./cmd/omr-worker
COPY internal/omr ./internal/omr
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /omr-worker ./cmd/omr-worker

FROM ubuntu:24.04 AS mscore
# MuseScore 3.6.2(GPL-2.0). 고치지 않은 공식 배포본이다. 소스: https://github.com/musescore/MuseScore/tree/v3.6.2
ADD --checksum=sha256:c59a41ee88bc7c565a939b9c73498ac0451bbd86574e95cb6e359302c1465290 --chmod=755 \
  https://github.com/musescore/MuseScore/releases/download/v3.6.2/MuseScore-3.6.2.548021370-x86_64.AppImage /opt/m.AppImage
RUN cd /opt && ./m.AppImage --appimage-extract >/dev/null && mv squashfs-root musescore && rm m.AppImage && chmod -R a+rX musescore

FROM ubuntu:24.04
# Audiveris 5.10.2(AGPL-3.0). 고치지 않은 공식 배포본이다. 소스: https://github.com/Audiveris/audiveris/tree/5.10.2
ADD --checksum=sha256:cadb9fafc0be228718c2fbef2e802e04787241150398714251b00c51e31b5198 \
  https://github.com/Audiveris/audiveris/releases/download/5.10.2/Audiveris-5.10.2-ubuntu24.04-x86_64.deb /tmp/audiveris.deb
RUN apt-get update \
  && apt-get install -y --no-install-recommends libasound2t64 libx11-6 libxext6 libxi6 libxrender1 libxtst6 zlib1g fontconfig fonts-dejavu-core \
    fonts-nanum xvfb libegl1 libopengl0 libgl1 libglib2.0-0t64 libnss3 libjack-jackd2-0 libdb5.3t64 poppler-utils \
  && dpkg -x /tmp/audiveris.deb / && rm -rf /tmp/audiveris.deb /var/lib/apt/lists/* && fc-cache -f
COPY --from=mscore /opt/musescore /opt/musescore
COPY --from=worker /omr-worker /omr-worker
# 배포본의 기본값은 -Xms512m -Xmx8G 다. 이 값이 뒤에 붙어 이긴다
ENV _JAVA_OPTIONS="-Xms64m -Xmx800m -XX:+UseSerialGC -XX:ActiveProcessorCount=1 -Djava.awt.headless=true"
ENV MSCORE_BIN=/opt/musescore/bin/mscore-portable MSCORE_LIB=/opt/musescore/lib LANG=C.UTF-8
USER 1000:1000
# 이미지 안에서 실제 악보 한 쪽을 읽어 보고, 못 읽으면 이미지를 만들지 않는다
COPY deploy/omr/sample.png /sample.png
RUN mkdir /tmp/t && HOME=/tmp/t /opt/audiveris/bin/Audiveris -batch -transcribe -export -output /tmp/t /sample.png >/tmp/t/log 2>&1; \
  test -s /tmp/t/sample.mxl || { tail -30 /tmp/t/log; exit 1; }; rm -rf /tmp/t
# 이 저장소에서 지은 MuseScore 파일을 실제로 열어 MusicXML 과 PDF 로 바꿔 본다
COPY deploy/omr/sample.mscz /sample.mscz
RUN mkdir /tmp/t && cd /tmp/t && (Xvfb :9 -screen 0 1024x768x24 -nolisten tcp >/dev/null 2>&1 & echo $! >x) && sleep 2 && \
  for f in musicxml pdf mscz; do HOME=/tmp/t DISPLAY=:9 LD_LIBRARY_PATH=$MSCORE_LIB QTWEBENGINE_DISABLE_SANDBOX=1 timeout 120 $MSCORE_BIN -o out.$f /sample.mscz >>log 2>&1; \
  test -s out.$f || { tail -30 log; exit 1; }; done; grep -c '<measure ' out.musicxml; kill $(cat x); cd /; rm -rf /tmp/t
ENTRYPOINT ["/omr-worker"]
