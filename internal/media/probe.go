package media

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/knhanul/haegum/internal/library"
	"github.com/knhanul/haegum/internal/store"
)

const (
	probeTimeout  = 60 * time.Second
	probeInterval = 5 * time.Second
)

// RunProber 는 새 영상을 한 번에 하나씩 분석한다. 재생 중이면 양보하고, NAS 가 안 되면 나중에 다시 한다.
func RunProber(ctx context.Context, st *Storage, db *store.DB, ffprobe string) {
	wait := probeInterval
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = probeInterval
		if st.Playing() {
			continue
		}
		m, err := db.NextPending(ctx)
		if err != nil || m == nil {
			continue
		}
		res, err := st.Probe(ctx, m, ffprobe)
		if err != nil {
			slog.Warn("probe postponed", "media", m.ID, "reason", err)
			wait = time.Minute
			continue
		}
		if err := db.SaveProbe(ctx, m, res); err != nil {
			slog.Error("probe save failed", "media", m.ID, "error", err)
			wait = time.Minute
			continue
		}
		wait = 200 * time.Millisecond
	}
}

// Probe 는 파일 하나를 분석한다. NAS 문제는 오류로, 파일 자체의 문제는 결과 상태로 돌려준다.
func (s *Storage) Probe(ctx context.Context, m *store.MediaRef, ffprobe string) (store.ProbeResult, error) {
	failed := func(note string) (store.ProbeResult, error) {
		return store.ProbeResult{Status: "failed", Note: note}, nil
	}
	o, err := s.open(ctx, s.scan, m.Path)
	if errors.Is(err, ErrFileMissing) {
		return failed("파일을 찾지 못함")
	}
	if err != nil {
		return store.ProbeResult{}, err
	}
	if !library.SameVersion(o.info.Size(), o.info.ModTime().UnixMilli(), m.Size, m.MtimeMS) {
		go o.f.Close()
		return failed("스캔 뒤에 파일이 바뀜. 다시 스캔해 주세요")
	}
	res, err := Do(ctx, s.scan, probeTimeout, func() (store.ProbeResult, error) {
		defer o.f.Close()
		res, err := ProbeMP4(o.f, o.info.Size())
		if err == nil || !errors.Is(err, errNotMP4) || ffprobe == "" {
			return res, err
		}
		return runFFprobe(ctx, ffprobe, o.f)
	}, nil)
	switch {
	case errors.Is(err, errNotMP4):
		return failed("영상 정보를 읽지 못함(복사 중이거나 손상된 파일일 수 있음)")
	case errors.Is(err, ErrBusy), errors.Is(err, context.Canceled):
		go o.f.Close()
	}
	return res, storageErr(err)
}

// runFFprobe 는 설정했을 때만, 내장 분석이 이해하지 못한 파일에 쓴다. 경로 대신 열린 파일을 넘긴다.
func runFFprobe(ctx context.Context, bin string, f *os.File) (store.ProbeResult, error) {
	ctx, cancel := context.WithTimeout(ctx, probeTimeout-5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, "-v", "error", "-probesize", "5M", "-analyzeduration", "5M", "-show_entries",
		"format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,pix_fmt", "-of", "json", "/dev/fd/3")
	cmd.ExtraFiles = []*os.File{f}
	cmd.WaitDelay = 2 * time.Second
	out, err := cmd.Output()
	if err != nil {
		return store.ProbeResult{}, errNotMP4
	}
	var v struct {
		Format  struct{ Duration string }
		Streams []struct {
			Type   string `json:"codec_type"`
			Codec  string `json:"codec_name"`
			Width  int
			Height int
			Rate   string `json:"avg_frame_rate"`
			Pix    string `json:"pix_fmt"`
		}
	}
	if json.Unmarshal(out, &v) != nil {
		return store.ProbeResult{}, errNotMP4
	}
	sec, _ := strconv.ParseFloat(v.Format.Duration, 64)
	if sec <= 0 {
		return store.ProbeResult{}, errNotMP4
	}
	p := store.ProbeResult{DurationMS: int64(math.Round(sec * 1000))}
	var profile byte
	for _, s := range v.Streams {
		switch {
		case s.Type == "video" && p.VideoCodec == "":
			p.VideoCodec, p.Width, p.Height = s.Codec, s.Width, s.Height
			if a, b, ok := strings.Cut(s.Rate, "/"); ok {
				x, _ := strconv.ParseFloat(a, 64)
				if y, _ := strconv.ParseFloat(b, 64); y > 0 {
					p.FPS = math.Round(x/y*100) / 100
				}
			}
			if s.Pix != "yuv420p" && s.Pix != "yuvj420p" {
				profile = 255
			}
		case s.Type == "audio" && p.AudioCodec == "":
			p.AudioCodec = s.Codec
		}
	}
	if info, err := f.Stat(); err == nil {
		p.Bitrate = int64(float64(info.Size()) * 8 / sec)
	}
	judge(&p, profile)
	if p.Note == "H.264 프로파일 255" {
		p.Note = "화소 형식이 8비트 4:2:0 이 아님"
	}
	return p, nil
}
