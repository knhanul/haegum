import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, errorOf, uuid } from "./api";
import { loopTarget, MIN_LOOP, noLoop, outside, setA, setB, type Loop } from "./loop";
import { ProgressSaver, type SaveState } from "./saver";
import { WatchTracker } from "./tracker";
import type { Lesson, Progress } from "./types";
import { useVideoSource, type Quality } from "./video-source";

const SAVE_EVERY = 5000;

/** 한 강의의 재생, 반복, 기록 저장. 강의가 바뀌면 이 훅을 쓰는 화면을 새로 만든다 */
export function usePlayer(lesson: Lesson, startMs: number | null, defaultRate: number, endMs: number | null = null, loopMs: number | null = null) {
  const video = useRef<HTMLVideoElement>(null);
  const source = useVideoSource(video, lesson.video?.id, () => void failed()), { src, stream } = source;
  const saved = lesson.progress;
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [time, setTime] = useState((startMs ?? saved.position_ms) / 1000);
  const [length, setLength] = useState((lesson.video?.duration_ms ?? 0) / 1000);
  const [rate, setRateState] = useState(saved.version ? saved.playback_rate : defaultRate);
  const [loop, setLoopState] = useState<Loop>(() => { const a = loopMs ?? startMs; return a !== null && endMs !== null && endMs - a >= MIN_LOOP * 1000 ? { a: a / 1000, b: endMs / 1000, on: true } : noLoop; });
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [progress, setProgress] = useState<Progress>(saved);
  const [conflict, setConflict] = useState<Progress | null>(null);
  const [resumed, setResumed] = useState(false);

  const loopRef = useRef(loop);
  const rateRef = useRef(rate);
  const selfSeek = useRef(false); // 반복이나 이어보기처럼 사용자가 하지 않은 이동
  const restore = useRef(time); // 불러온 뒤 옮겨 갈 위치. 오류 뒤 재시도에서도 쓴다
  const ready = useRef(false);
  const wanted = useRef(false); // 아직 재생할 수 없을 때 누른 재생. 준비되면 시작한다
  const switching = useRef(false); // 화질을 바꾸는 중. 이어보기 안내를 다시 띄우지 않는다
  const tracker = useRef(new WatchTracker());
  const saver = useRef<ProgressSaver>(null);

  const setLoop = useCallback((l: Loop) => { loopRef.current = l; setLoopState(l); }, []);

  /** 지금까지 본 구간을 추적기에서 꺼내 저장 대기열에 넣는다 */
  const collect = useCallback(() => {
    const v = video.current;
    if (!v || !ready.current) return;
    const { watched, practice } = tracker.current.take();
    saver.current?.add({ watched, practice, position: v.currentTime * 1000 });
  }, []);
  const sample = useCallback(() => {
    const v = video.current;
    if (v && !v.paused && !v.seeking) tracker.current.tick(v.currentTime * 1000, performance.now(), rateRef.current);
  }, []);
  const save = useCallback((keepalive = false) => { collect(); return saver.current?.flush(keepalive); }, [collect]);

  useEffect(() => {
    const s = new ProgressSaver(saved.version, async (p, keepalive) => {
      try {
        return { ok: await api<Progress>("PUT", `/lessons/${lesson.id}/progress`, p, { keepalive }) };
      } catch (e) {
        if (e instanceof ApiError && e.code === "version_conflict") return { conflict: (e.body as { current: Progress }).current };
        throw e;
      }
    }, { state: setSaveState, progress: setProgress, conflict: setConflict }, uuid);
    saver.current = s;
    const v = video.current;
    const hidden = () => { if (document.visibilityState === "hidden") { sample(); void save(true); } };
    const leave = () => { sample(); void save(true); };
    document.addEventListener("visibilitychange", hidden);
    addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      removeEventListener("pagehide", leave);
      sample();
      collect();
      void s.close();
      // 화면을 떠나면 남은 버퍼와 연결을 바로 놓는다
      if (v) { v.pause(); v.removeAttribute("src"); v.load(); }
    };
    // lesson 은 화면의 key 이므로 바뀌지 않는다
  }, []);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => { sample(); void save(); }, SAVE_EVERY);
    return () => clearInterval(t);
  }, [playing, sample, save]);

  const jump = useCallback((t: number) => { const v = video.current!; selfSeek.current = true; v.currentTime = t; }, []);

  // timeupdate 는 0.25초 간격이라 구간 끝을 넘긴다. 화면이 보이는 동안은 프레임마다 확인한다
  const checkLoop = useCallback(() => {
    const v = video.current;
    if (!v || v.seeking) return;
    const to = loopTarget(loopRef.current, v.currentTime);
    if (to !== null) { sample(); tracker.current.reset(); jump(to); }
  }, [jump, sample]);
  useEffect(() => {
    if (!playing || !loop.on) return;
    let id = requestAnimationFrame(function step() { checkLoop(); id = requestAnimationFrame(step); });
    return () => cancelAnimationFrame(id);
  }, [playing, loop.on, checkLoop]);

  const seek = useCallback((t: number) => {
    const v = video.current;
    if (!v || !ready.current) { restore.current = Math.max(0, t); setTime(restore.current); return; }
    sample();
    selfSeek.current = false;
    v.currentTime = Math.min(Math.max(0, t), v.duration || t);
  }, [sample]);
  const play = useCallback(() => {
    const v = video.current;
    // 영상 끝에서 재생하면 브라우저가 0초로 옮긴다. 반복 중이면 그 전에 A 로 간다
    if (v?.ended && loopRef.current.on) jump(loopRef.current.a!);
    if (!ready.current) { wanted.current = true; setWaiting(true); }
    v?.play().catch((e: Error) => { if (e.name === "NotAllowedError") setNotice("재생 버튼을 한 번 더 눌러 주세요."); });
  }, [jump]);
  const toggle = useCallback(() => { const v = video.current; if (!v) return; if (v.paused && !wanted.current) play(); else { if (wanted.current) { wanted.current = false; setWaiting(false); } v.pause(); } }, [play]);

  const setRate = useCallback((r: number) => {
    sample();
    rateRef.current = r;
    setRateState(r);
    if (video.current) video.current.playbackRate = r;
    saver.current?.add({ rate: r });
    void saver.current?.flush();
  }, [sample]);

  const markA = useCallback(() => { setNotice(""); setLoop(setA(loopRef.current, video.current!.currentTime)); }, [setLoop]);
  const markB = useCallback(() => {
    const r = setB(loopRef.current, video.current!.currentTime);
    setNotice(r.error ?? "");
    setLoop(r.loop);
  }, [setLoop]);
  const clearLoop = useCallback(() => { setNotice(""); setLoop(noLoop); }, [setLoop]);
  const restartLoop = useCallback(() => { setNotice(""); setLoop({ ...loopRef.current, on: true }); tracker.current.reset(); jump(loopRef.current.a!); }, [jump, setLoop]);

  /** 정한 시각으로 옮기고, 끝이 있으면 그 사이를 되풀이한다 */
  const range = useCallback((a: number, b: number | null) => { setNotice(""); setLoop(b !== null && b - a >= MIN_LOOP ? { a, b, on: true } : noLoop); seek(a); play(); }, [setLoop, seek, play]);

  const mark = useCallback((patch: { complete?: boolean; favorite?: boolean }) => { saver.current?.add(patch); void saver.current?.flush(); }, []);
  const settle = useCallback((useOther: boolean) => {
    const c = conflict!;
    setConflict(null);
    if (useOther) { tracker.current.reset(); jump(c.position_ms / 1000); }
    void saver.current?.resolve(useOther ? c.position_ms : video.current!.currentTime * 1000);
  }, [conflict, jump]);

  const { reload, setQuality: setSource } = source;
  const retry = useCallback(() => { setError(""); ready.current = false; reload(); }, [reload]);
  /** 보던 자리에서 화질만 바꾼다 */
  const setQuality = useCallback((q: Quality) => {
    const v = video.current;
    if (!v || q === source.quality) return;
    wanted.current = wanted.current || !v.paused;
    if (ready.current) { sample(); void save(); restore.current = v.currentTime; switching.current = true; }
    v.pause();
    ready.current = false;
    setError("");
    setWaiting(wanted.current);
    setSource(q);
  }, [sample, save, setSource, source.quality]);
  // 재생하지 못한 까닭을 서버에 물어 알려 준다
  async function failed() {
    const code = video.current?.error?.code;
    if (!stream) return;
    setPlaying(false); setWaiting(false);
    wanted.current = false;
    ready.current = false; // 지금 위치를 0 으로 저장하지 않는다. restore 에 마지막 위치가 있다
    const res = await fetch(stream, { headers: { range: "bytes=0-0" } }).catch(() => null);
    if (!res) setError("서버에 연결할 수 없습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.");
    else if (!res.ok) setError((await errorOf(res)).message);
    else setError(code && code >= 3 ? "이 브라우저에서 재생할 수 없는 영상입니다. 원본은 그대로 있습니다." : "영상을 받는 중 연결이 끊겼습니다.");
  }

  const props = {
    ref: video, src, playsInline: true, preload: "metadata" as const,
    onLoadedMetadata: () => {
      const v = video.current!;
      setLength(v.duration);
      v.playbackRate = rateRef.current;
      let to = restore.current;
      if (startMs === null && !ready.current && to > v.duration - 3) to = 0; // 끝까지 본 강의는 처음부터
      if (to > 0) { jump(to); if (!switching.current) setResumed(startMs === null); }
      switching.current = false;
      ready.current = true;
      if (wanted.current) { wanted.current = false; play(); }
    },
    onTimeUpdate: () => {
      const v = video.current!;
      sample();
      checkLoop();
      if (ready.current && !v.seeking) { setTime(v.currentTime); restore.current = v.currentTime; }
    },
    onPlay: () => { setPlaying(true); setNotice(""); },
    onPlaying: () => { setWaiting(false); tracker.current.reset(); sample(); },
    onWaiting: () => { sample(); tracker.current.reset(); setWaiting(true); },
    onPause: () => {
      const v = video.current!;
      setPlaying(false); setWaiting(false);
      tracker.current.tick(v.currentTime * 1000, performance.now(), rateRef.current);
      tracker.current.reset();
      if (ready.current && !v.error) void save();
    },
    onSeeking: () => {
      const v = video.current!;
      tracker.current.reset();
      setTime(v.currentTime);
      if (selfSeek.current) return;
      if (outside(loopRef.current, v.currentTime)) {
        setLoop({ ...loopRef.current, on: false });
        setNotice("구간 밖으로 이동해 반복을 멈췄습니다.");
      }
    },
    onSeeked: () => {
      setWaiting(false);
      tracker.current.reset();
      sample();
      const own = selfSeek.current;
      selfSeek.current = false;
      if (!own && ready.current) void save();
    },
    onEnded: () => {
      const to = loopTarget(loopRef.current, video.current!.duration, true);
      if (to !== null) { jump(to); play(); }
    },
    onError: () => { if (src && video.current?.error) void failed(); }, // hls.js 는 스스로 되살린 뒤 안 될 때만 알린다
  };

  return {
    props, quality: source.quality, mobile: source.mobile, setQuality, playing, waiting, time, length, rate, loop, notice, error, saveState, progress, conflict, resumed,
    now: () => Math.round((ready.current ? video.current!.currentTime : restore.current) * 1000),
    seek, toggle, setRate, markA, markB, clearLoop, restartLoop, range, mark, settle, retry, save: () => void saver.current?.flush(),
    restart: () => { setResumed(false); seek(0); }, dismissResumed: () => setResumed(false), fullscreen: () => enterFullscreen(video.current!),
  };
}
export type Player = ReturnType<typeof usePlayer>;

function enterFullscreen(v: HTMLVideoElement & { webkitEnterFullscreen?: () => void }) {
  if (document.fullscreenElement) void document.exitFullscreen();
  else if (v.requestFullscreen) void v.requestFullscreen().catch(() => v.webkitEnterFullscreen?.());
  else v.webkitEnterFullscreen?.(); // iPhone 은 영상만 전체화면이 된다
}
