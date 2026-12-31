# 스마트폰용 영상 변환기. 변환할 때만 띄우고 끝나면 스스로 멈춘다
FROM alpine:3.23
RUN apk add --no-cache ffmpeg
COPY transcode.sh /transcode.sh
USER 1000:1000
ENTRYPOINT ["/bin/sh", "/transcode.sh"]
