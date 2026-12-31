import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { context, leaveStage, now, takeStage, wake } from "../audio/engine";
import { click, janggu, loadPiano, piano, tone } from "../audio/sounds";
import { playSong } from "../audio/song";
import type { Hit } from "../music/jangdan";
import type { Phase } from "./phase";
import { Transport, type State } from "./transport";

interface On { phase?: (p: Phase, at: number) => void; end?: () => void; pause?: () => void }

/** 화면 하나가 쓰는 재생기. 탭을 숨기거나 화면을 떠나거나 다른 소리가 시작하면 멈춘다 */
export function useTransport(on: On = {}) {
  const [state, setState] = useState<State>("idle");
  const [phase, setPhase] = useState<Phase | null>(null);
  const [notice, setNotice] = useState("");
  const cb = useRef(on);
  cb.current = on;
  const t = useMemo(() => new Transport({
    now,
    play: (e, when, dur, p) => (e.k === "song" ? playSong(e.song!, when, dur, e.vol) : e.k === "piano" ? (e.tone && e.tone !== "piano" ? tone(e.tone, e.midi!, when, dur, e.vol) : piano(e.midi!, when, dur, e.vol)) : e.k === "click" ? click(when, e.acc, e.vol) : janggu(e.hit as Hit, when, e.vol)) ?? (p && null),
  }, {
    phase: (p, at) => { setPhase(p); cb.current.phase?.(p, at); },
    end: () => { setPhase(null); cb.current.end?.(); },
    state: setState,
  }), []);

  useEffect(() => {
    if (state !== "playing") return;
    const id = setInterval(() => t.tick(), 25);
    return () => clearInterval(id);
  }, [state, t]);

  const pause = useCallback((why = "") => { if (t.state !== "playing") return; t.pause(); leaveStage(t); setNotice(why); cb.current.pause?.(); }, [t]);
  const stop = useCallback(() => { t.stop(); leaveStage(t); setPhase(null); }, [t]);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") pause("화면이 가려져 멈췄습니다. 이어서 누르면 그 자리에서 다시 시작합니다."); };
    const broken = () => { if (context().state !== "running") pause("소리 장치가 바뀌어 멈췄습니다."); };
    document.addEventListener("visibilitychange", hidden);
    navigator.mediaDevices?.addEventListener?.("devicechange", broken);
    return () => { document.removeEventListener("visibilitychange", hidden); navigator.mediaDevices?.removeEventListener?.("devicechange", broken); t.stop(); leaveStage(t); };
  }, [t, pause]);
  useEffect(() => {
    if (state !== "playing") return;
    const c = context(), f = () => { if (c.state !== "running") pause("다른 앱이 소리를 써서 멈췄습니다."); };
    c.addEventListener("statechange", f);
    return () => c.removeEventListener("statechange", f);
  }, [state, pause]);

  const ready = useCallback(async (midis: Iterable<number>) => {
    try { await wake(); } catch (e) { setNotice((e as Error).message); return false; }
    setNotice("");
    takeStage(t, () => { if (t.state === "playing") { t.pause(); setNotice("다른 소리가 시작되어 멈췄습니다."); cb.current.pause?.(); } });
    if (!(await loadPiano(midis))) setNotice("피아노 음원을 받지 못해 전자음으로 들려 드립니다.");
    return true;
  }, [t]);
  const start = useCallback(async (source: Iterator<Phase>, midis: Iterable<number> = []) => { if (await ready(midis)) t.start(source, t.rate); }, [t, ready]);
  const resume = useCallback(async () => { if (await ready([])) t.resume(); }, [t, ready]);
  return { t, state, phase, notice, setNotice, start, resume, pause: () => pause(), stop };
}
export type Stage = ReturnType<typeof useTransport>;
