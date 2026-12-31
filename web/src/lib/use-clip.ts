import { useCallback, useEffect, useRef, useState } from "react";
import { errorOf } from "./api";
import { useVideoSource } from "./video-source";

/** 강의 영상의 한 부분만 다룬다. 강의 진도에는 남기지 않는다 */
export function useClip(videoId: string | null | undefined, startMs: number, onFrame?: (ms: number) => void) {
  const video = useRef<HTMLVideoElement>(null), frame = useRef(onFrame), at = useRef(startMs), ready = useRef(false), rateRef = useRef(1);
  frame.current = onFrame;
  const [time, setTime] = useState(startMs), [length, setLength] = useState(0), [playing, setPlaying] = useState(false), [waiting, setWaiting] = useState(false), [error, setError] = useState(""), [rate, setRateState] = useState(1);
  const wanted = useRef(false), { src, stream, reload } = useVideoSource(video, videoId, () => void failed());

  useEffect(() => {
    if (!playing) return;
    let id = requestAnimationFrame(function step() {
      const v = video.current;
      if (v && !v.seeking) frame.current?.(v.currentTime * 1000);
      id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [playing]);
  useEffect(() => {
    const v = video.current;
    return () => { if (v) { v.pause(); v.removeAttribute("src"); v.load(); } }; // 화면을 떠나면 연결을 바로 놓는다
  }, []);

  const seek = useCallback((ms: number) => {
    const v = video.current, t = Math.max(0, ms);
    at.current = t; setTime(t);
    if (v && ready.current) v.currentTime = Math.min(t / 1000, v.duration || t / 1000);
  }, []);
  const play = useCallback(() => { if (!ready.current) wanted.current = true; video.current?.play().catch((e: Error) => { if (e.name === "NotAllowedError") setError("재생 단추를 한 번 더 눌러 주세요."); }); }, []);
  const pause = useCallback(() => { wanted.current = false; video.current?.pause(); }, []);
  const setRate = useCallback((r: number) => { rateRef.current = r; setRateState(r); if (video.current) video.current.playbackRate = r; }, []);
  const mute = useCallback((on: boolean) => { if (video.current) video.current.muted = on; }, []);
  const retry = useCallback(() => { setError(""); ready.current = false; reload(); }, [reload]);
  async function failed() {
    if (!stream) return;
    setPlaying(false); setWaiting(false); ready.current = false; wanted.current = false;
    const r = await fetch(stream, { headers: { range: "bytes=0-0" } }).catch(() => null);
    setError(!r ? "서버에 연결할 수 없습니다." : !r.ok ? (await errorOf(r)).message : "영상을 재생하지 못했습니다.");
  }

  const props = {
    ref: video, src, playsInline: true, preload: "auto" as const,
    onLoadedMetadata: () => { const v = video.current!; setLength(v.duration * 1000); v.playbackRate = rateRef.current; ready.current = true; if (at.current > 0) v.currentTime = at.current / 1000; if (wanted.current) { wanted.current = false; play(); } },
    onTimeUpdate: () => { const v = video.current!; if (ready.current && !v.seeking) { at.current = v.currentTime * 1000; setTime(at.current); } },
    onSeeked: () => { const v = video.current!; at.current = v.currentTime * 1000; setTime(at.current); setWaiting(false); if (v.paused) frame.current?.(at.current); },
    onPlay: () => { setError(""); setPlaying(true); }, onPause: () => { setPlaying(false); setWaiting(false); }, onEnded: () => frame.current?.(Infinity),
    onWaiting: () => setWaiting(true), onPlaying: () => setWaiting(false),
    onError: () => { if (src && video.current?.error) void failed(); },
  };
  const now = useCallback(() => (ready.current && video.current ? video.current.currentTime * 1000 : at.current), []);
  return { props, video, time, length, playing, waiting, error, rate, now, seek, play, pause, toggle: () => (video.current?.paused ? play() : pause()), setRate, mute, retry };
}
export type Clip = ReturnType<typeof useClip>;
