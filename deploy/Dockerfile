# 저장소 루트에서: docker build -f deploy/Dockerfile -t nuni-music .
FROM node:24-alpine AS web
WORKDIR /src
COPY data ./data
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --no-audit --no-fund
COPY web ./web
RUN cd web && npm run build

FROM golang:1.27-alpine AS app
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY data ./data
COPY internal ./internal
COPY web/embed.go ./web/
COPY --from=web /src/web/dist ./web/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /nuni-music ./cmd/nuni-music

# 셸이 없는 이미지. CA 인증서와 시간대 자료만 들어 있다
FROM gcr.io/distroless/static-debian12
COPY --from=app /nuni-music /nuni-music
USER 1000:1000
EXPOSE 3180
ENTRYPOINT ["/nuni-music"]
CMD ["serve"]
