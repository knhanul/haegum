#!/bin/sh
# 원본 강의 영상으로 스마트폰용 HLS(720p, 480p)를 만든다. 원본은 읽기만 한다.
# IN=원본 폴더, OUT=변환본 폴더, LIST=`nuni-music mobile-list` 의 출력 파일, LIMIT=이번에 만들 개수(비우면 모두)
# 끝난 영상은 건너뛰므로 멈췄다가 다시 실행하면 이어서 한다. 만드는 중인 것은 .part 에 두고 다 되면 이름을 바꾼다.
set -u
IN="${IN:-/in}" OUT="${OUT:-/out}" LIST="${LIST:-/list.tsv}" LIMIT="${LIMIT:-0}" PRESET="${PRESET:-veryfast}" THREADS="${THREADS:-2}"
TAB="$(printf '\t')"
made=0 kept=0 failed=0 total="$(grep -c . "$LIST")"
[ -d "$OUT" ] && [ -w "$OUT" ] || { echo "변환본 폴더에 쓸 수 없습니다"; exit 2; }

# 이름 높이 crf 영상최대 버퍼 음성 level. 2초마다 키프레임을 두어 이동과 구간 반복이 빠르다
variant() {
  echo "-map [v$1] -map 0:a:0? -c:v libx264 -preset $PRESET -threads $THREADS -profile:v main -level $6 -crf $2 -maxrate $3 -bufsize $4
    -force_key_frames expr:gte(t,n_forced*2) -sc_threshold 0 -c:a aac -b:a $5 -ac 2 -ar 48000 -map_metadata -1
    -f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4 -hls_flags single_file -hls_segment_filename $1.mp4 $1.m3u8"
}
length() { awk -F'[:,]' '/^#EXTINF/ { s += $2 } END { printf "%d", s * 1000 }' "$1"; }
average() { echo $(($(wc -c < "$1.mp4") * 8 * 1000 / $(length "$1.m3u8"))); }

convert() (
  cd "$1" || exit 1
  # 경로가 공백과 한글을 담으므로 입력만 따로 묶는다. 나머지는 낱말로 나뉘어야 한다
  set -f
  ffmpeg -nostdin -v error -y -threads "$THREADS" -i "$2" \
    -filter_complex "[0:v:0]fps='min(30,source_fps)',split[a][b];[a]scale=-2:720,format=yuv420p[v720];[b]scale=-2:480,format=yuv420p[v480]" \
    $(variant 720 24 750k 1500k 96k 3.1) $(variant 480 25 400k 800k 96k 3.0) || exit 1
  # 읽다가 끊겨도 ffmpeg 는 성공으로 끝날 수 있어 길이를 원본과 견준다
  for v in 720 480; do
    d=$(($(length $v.m3u8) - $3))
    [ "${d#-}" -le 3000 ] && grep -q ENDLIST $v.m3u8 || { echo "길이가 다름: $v ${d}ms"; exit 1; }
  done
  cat > master.m3u8 <<M
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-STREAM-INF:BANDWIDTH=550000,AVERAGE-BANDWIDTH=$(average 480),CODECS="avc1.4d401e,mp4a.40.2"
480.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,AVERAGE-BANDWIDTH=$(average 720),CODECS="avc1.4d401f,mp4a.40.2"
720.m3u8
M
)

while IFS="$TAB" read -r key ms path; do
  [ -n "$key" ] || continue
  if [ -f "$OUT/$key/master.m3u8" ]; then kept=$((kept + 1)); continue; fi
  if [ "$LIMIT" -gt 0 ] && [ "$made" -ge "$LIMIT" ]; then break; fi
  start=$(date +%s)
  rm -rf "$OUT/$key.part"
  if mkdir "$OUT/$key.part" && convert "$OUT/$key.part" "$IN/$path" "$ms" && mv "$OUT/$key.part" "$OUT/$key"; then
    made=$((made + 1))
    echo "완료 $((made + kept))/$total $(($(date +%s) - start))초, 영상 $((ms / 1000))초, $(du -sk "$OUT/$key" | cut -f1)KB: $path"
  else
    failed=$((failed + 1))
    rm -rf "$OUT/$key.part"
    echo "실패: $path"
  fi
done < "$LIST"
echo "이번에 만든 것 $made, 이미 있던 것 $kept, 실패 $failed, 모두 $total"
[ "$failed" -eq 0 ]
