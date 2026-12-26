package media

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"

	"github.com/knhanul/haegum/internal/store"
)

// MP4 색인(moov)의 머리 부분만 읽어 길이와 코덱을 알아낸다. ffprobe 가 없는 서버에서도 동작하고
// 표본표 본문을 건너뛰므로 46분 영상도 몇 번의 작은 읽기로 끝난다.

const (
	probeReadLimit = 8 << 20
	probeChunk     = 32 << 10
)

var errNotMP4 = errors.New("mp4 색인을 읽을 수 없음")

type chunkReader struct {
	r     io.ReaderAt
	size  int64
	total int64
	buf   []byte
	start int64
}

func (c *chunkReader) at(off, n int64) ([]byte, error) {
	if off < 0 || n < 0 || off+n > c.size || n > probeChunk {
		return nil, errNotMP4
	}
	if off < c.start || off+n > c.start+int64(len(c.buf)) {
		want := min(probeChunk, c.size-off)
		if c.total += want; c.total > probeReadLimit {
			return nil, errNotMP4
		}
		b := make([]byte, want)
		if _, err := c.r.ReadAt(b, off); err != nil && err != io.EOF {
			return nil, err
		}
		c.buf, c.start = b, off
	}
	return c.buf[off-c.start:][:n], nil
}

type box struct {
	typ      string
	body, to int64
}

// boxes 는 [from, to) 안의 상자를 차례로 방문한다.
func (c *chunkReader) boxes(from, to int64, visit func(box) error) error {
	for from+8 <= to {
		h, err := c.at(from, 8)
		if err != nil {
			return err
		}
		size, typ, head := int64(binary.BigEndian.Uint32(h)), string(h[4:8]), int64(8)
		switch size {
		case 0:
			size = to - from
		case 1:
			if h, err = c.at(from+8, 8); err != nil {
				return err
			}
			size, head = int64(binary.BigEndian.Uint64(h)), 16
		}
		if size < head || size > to-from {
			return errNotMP4
		}
		if err := visit(box{typ, from + head, from + size}); err != nil {
			return err
		}
		from += size
	}
	return nil
}

type track struct {
	handler, codec string
	duration       float64 // 초
	samples        uint32
	w, h           int
	profile        byte
}

// ProbeMP4 는 필요한 상자만 읽는다.
func ProbeMP4(r io.ReaderAt, size int64) (store.ProbeResult, error) {
	c := &chunkReader{r: r, size: size}
	var movie float64
	var tracks []*track
	found := false
	err := c.boxes(0, size, func(b box) error {
		if b.typ != "moov" {
			return nil
		}
		found = true
		return c.boxes(b.body, b.to, func(b box) error {
			switch b.typ {
			case "mvhd":
				var err error
				movie, err = c.duration(b)
				return err
			case "trak":
				t := &track{}
				tracks = append(tracks, t)
				return c.track(b, t)
			}
			return nil
		})
	})
	if err != nil {
		return store.ProbeResult{}, err
	}
	if !found || movie <= 0 {
		return store.ProbeResult{}, errNotMP4
	}
	p := store.ProbeResult{DurationMS: int64(math.Round(movie * 1000))}
	var profile byte
	for _, t := range tracks {
		switch t.handler {
		case "vide":
			if p.VideoCodec == "" {
				p.VideoCodec, p.Width, p.Height, profile = t.codec, t.w, t.h, t.profile
				if t.duration > 0 {
					p.FPS = math.Round(float64(t.samples)/t.duration*100) / 100
				}
			}
		case "soun":
			if p.AudioCodec == "" {
				p.AudioCodec = t.codec
			}
		}
	}
	p.Bitrate = int64(float64(size) * 8 / movie)
	judge(&p, profile)
	return p, nil
}

func (c *chunkReader) track(b box, t *track) error {
	return c.boxes(b.body, b.to, func(b box) error {
		switch b.typ {
		case "mdia", "minf", "stbl":
			return c.track(b, t)
		case "mdhd":
			var err error
			t.duration, err = c.duration(b)
			return err
		case "hdlr":
			h, err := c.at(b.body, 12)
			if err != nil {
				return err
			}
			t.handler = string(h[8:12])
		case "stsz":
			h, err := c.at(b.body, 12)
			if err != nil {
				return err
			}
			t.samples = binary.BigEndian.Uint32(h[8:])
		case "stsd":
			return c.boxes(b.body+8, b.to, func(e box) error {
				if t.codec != "" {
					return nil
				}
				t.codec = e.typ
				if t.handler != "vide" || e.to-e.body < 78 {
					return nil
				}
				h, err := c.at(e.body, 78)
				if err != nil {
					return err
				}
				t.w, t.h = int(binary.BigEndian.Uint16(h[24:])), int(binary.BigEndian.Uint16(h[26:]))
				return c.boxes(e.body+78, e.to, func(x box) error {
					if x.typ == "avcC" {
						h, err := c.at(x.body, 2)
						if err != nil {
							return err
						}
						t.profile = h[1]
					}
					return nil
				})
			})
		}
		return nil
	})
}

// duration 은 mvhd 와 mdhd 의 공통 앞부분을 읽는다.
func (c *chunkReader) duration(b box) (float64, error) {
	h, err := c.at(b.body, min(32, b.to-b.body))
	if err != nil || len(h) < 20 {
		return 0, errNotMP4
	}
	var scale uint32
	var dur uint64
	if h[0] == 1 {
		if len(h) < 32 {
			return 0, errNotMP4
		}
		scale, dur = binary.BigEndian.Uint32(h[20:]), binary.BigEndian.Uint64(h[24:])
	} else {
		scale, dur = binary.BigEndian.Uint32(h[12:]), uint64(binary.BigEndian.Uint32(h[16:]))
	}
	if scale == 0 || dur == math.MaxUint64 || dur == math.MaxUint32 {
		return 0, nil
	}
	return float64(dur) / float64(scale), nil
}

// judge 는 주요 브라우저가 공통으로 재생하는 조합인지 표시한다. 표시만 하고 재생을 막지 않는다.
func judge(p *store.ProbeResult, profile byte) {
	p.Status = "ok"
	switch p.VideoCodec {
	case "avc1", "avc3", "h264":
		// 100 까지는 8비트 4:2:0. 그 위(High 10, 4:2:2, 4:4:4)는 브라우저가 대부분 재생하지 못한다
		if profile > 100 {
			p.Status, p.Note = "unsupported", fmt.Sprintf("H.264 프로파일 %d", profile)
		}
	case "":
		p.Status, p.Note = "unsupported", "영상 트랙 없음"
	default:
		p.Status, p.Note = "unsupported", "영상 코덱 "+p.VideoCodec
	}
	switch p.AudioCodec {
	case "", "mp4a", "aac", "mp3", ".mp3":
	default:
		p.Status, p.Note = "unsupported", "음성 코덱 "+p.AudioCodec
	}
}
