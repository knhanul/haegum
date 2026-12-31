import { cents, hzMidi } from "../music/names";
import type { Frame } from "./yin";

export const median = (a: number[]) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const quantile = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0; };

export interface Target { id: string; at: number; dur: number; midi: number; soft: boolean; finger?: string; string?: string } // at, dur 은 실제 초
export interface NoteResult {
  id: string; midi: number; at: number; verdict: "stable" | "expressive" | "held"; reason?: string; // held 는 판단 보류
  cents?: number; spread?: number; nearest?: number; onset?: number; steadySec?: number; finger?: string; string?: string;
}
export interface TakeResult { notes: NoteResult[]; judged: number; held: number; cents: number | null; timing: number | null; timingCount: number; leak: boolean }

/** 옥타브가 튀는 한두 프레임을 앞뒤 값으로 맞춘다. 오래 이어지는 옥타브 차이는 실제 연주로 보고 남긴다 */
export function smooth(frames: Frame[]): Frame[] {
  return frames.map((f, i) => {
    if (!f.hz) return f;
    const near = frames.slice(Math.max(0, i - 4), i + 5).filter((x) => x.hz).map((x) => x.hz);
    const m = median(near), r = f.hz / m;
    return Math.abs(r - 2) < 0.06 || Math.abs(r - 0.5) < 0.03 ? { ...f, hz: r > 1 ? f.hz / 2 : f.hz * 2 } : f;
  });
}

/** 소리가 새로 시작한 때. 세기가 갑자기 커지거나, 끊김 없이 다른 음으로 옮겨 자리 잡은 곳이다 */
export function onsets(frames: Frame[]): number[] {
  const out: number[] = [];
  const add = (t: number) => { if (!out.length || t - out.at(-1)! > 0.09) out.push(t); };
  let ref = 0, last = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const before = frames.slice(Math.max(0, i - 7), i);
    const low = before.length ? Math.min(...before.map((x) => x.rms)) : 0;
    const rise = f.rms > 0.006 && f.rms > low * 2.2 && f.rms - low > 0.004;
    if (rise && f.t - last > 0.12) { last = f.t; const quiet = before.findLastIndex((x) => x.rms <= low * 1.5 + 0.001); add(before[quiet + 1]?.t ?? f.t); }
    if (!f.hz) continue;
    const next = frames.slice(i, i + 6);
    if (next.length < 6 || next.some((x) => !x.hz)) continue;
    const m = median(next.map((x) => hzMidi(x.hz)));
    if (next.some((x) => Math.abs(hzMidi(x.hz) - m) > 0.35)) continue;
    if (ref && Math.abs(m - ref) > 0.7) add(f.t);
    ref = m;
  }
  return out;
}

export interface AnalyzeOptions { a4: number; latency: number; vibrato: number; style: "basic" | "song" | "gugak" }

/**
 * 악보의 목표음과 실제 소리를 견준다. 불확실한 음은 이유를 달아 빼고, 흔드는 음은 오답으로 세지 않는다.
 * latency 는 스피커에서 마이크까지 걸리는 시간(초)이다.
 */
export function analyzeTake(raw: Frame[], targets: Target[], o: AnalyzeOptions): TakeResult {
  const frames = smooth(raw).map((f) => ({ ...f, t: f.t - o.latency }));
  const on = onsets(frames);
  const notes: NoteResult[] = targets.map((n, i) => {
    const base = { id: n.id, midi: n.midi, at: n.at, finger: n.finger, string: n.string };
    const hold = (reason: string): NoteResult => ({ ...base, verdict: "held", reason });
    const skip = Math.min(0.09, n.dur * 0.25); // 활이 바뀌고 음이 자리 잡는 동안
    const inside = frames.filter((f) => f.t >= n.at + skip && f.t < n.at + n.dur - Math.min(0.04, n.dur * 0.1));
    if (n.dur < 0.12) return hold("너무 짧은 음");
    if (inside.length < 5) return hold("분석할 소리가 없음");
    if (median(inside.map((f) => f.rms)) < 0.005) return hold("소리가 작거나 쉼");
    const good = inside.filter((f) => f.hz && f.clarity > 0.85);
    if (good.length < Math.max(5, inside.length * 0.5)) return hold("잡음이나 여러 음이 섞임");
    const target = 440 * 2 ** ((n.midi - 69) / 12) * (o.a4 / 440);
    const cs = good.map((f) => cents(f.hz, target));
    const mid = median(cs), spread = quantile(cs, 0.9) - quantile(cs, 0.1);
    if (Math.abs(Math.abs(mid) - 1200) < 60) return { ...hold("옥타브가 다르게 들림"), cents: mid, nearest: Math.round(hzMidi(median(good.map((f) => f.hz)), o.a4)) };
    const r: NoteResult = { ...base, verdict: spread > o.vibrato ? "expressive" : "stable", cents: Math.round(mid * 10) / 10, spread: Math.round(spread), nearest: Math.round(hzMidi(median(good.map((f) => f.hz)), o.a4)), steadySec: good.filter((f) => Math.abs(cents(f.hz, target) - mid) < 25).length * (frames[1] ? frames[1].t - frames[0].t : 0.01) };
    // 이음줄로 이어진 음은 시작점이 분명하지 않아 박자에서 뺀다
    if (!n.soft) {
      const prevEnd = i ? targets[i - 1].at + targets[i - 1].dur : -1;
      const win = Math.min(0.3, n.dur * 0.6);
      const near = on.filter((t) => Math.abs(t - n.at) < win).sort((a, b) => Math.abs(a - n.at) - Math.abs(b - n.at))[0];
      if (near !== undefined && (prevEnd < 0 || near > targets[Math.max(0, i - 1)].at + 0.05)) r.onset = Math.round((near - n.at) * 1000);
    }
    return r;
  });
  const judged = notes.filter((n) => n.verdict !== "held"), steady = notes.filter((n) => n.verdict === "stable");
  const pitchSet = o.style === "gugak" ? judged : steady.length ? steady : judged;
  const time = judged.filter((n) => n.onset !== undefined).map((n) => n.onset!);
  const enough = judged.length >= Math.max(3, targets.length * 0.3);
  return { notes, judged: judged.length, held: notes.length - judged.length, cents: enough ? Math.round(median(pitchSet.map((n) => Math.abs(n.cents!)))) : null, timing: time.length >= 3 ? Math.round(median(time)) : null, timingCount: time.length, leak: false };
}

/** 스피커 소리가 마이크로 들어오는지: 연주하지 않는 시범 동안 목표음과 거의 같은 소리가 계속 잡히면 의심한다 */
export function suspectLeak(frames: Frame[], demo: Target[], a4: number): boolean {
  let hit = 0, all = 0;
  for (const n of demo) for (const f of frames) if (f.t > n.at + 0.08 && f.t < n.at + n.dur) { all++; if (f.hz && Math.abs(cents(f.hz, 440 * 2 ** ((n.midi - 69) / 12) * (a4 / 440))) < 12) hit++; }
  return all > 30 && hit / all > 0.5;
}

/** 농현의 주기와 폭. 높낮이가 규칙적으로 오가지 않으면 null */
export function vibrato(frames: Frame[], a4 = 440): { hz: number; width: number; center: number } | null {
  const v = frames.filter((f) => f.hz);
  if (v.length < 30) return null;
  const y = v.map((f) => hzMidi(f.hz, a4) * 100), center = median(y);
  // 느린 흐름을 빼고 0 을 지나는 때를 센다
  const w = 25, flat = y.map((c, i) => { const s = y.slice(Math.max(0, i - w), i + w + 1); return c - s.reduce((a, b) => a + b, 0) / s.length; });
  const width = quantile(flat, 0.95) - quantile(flat, 0.05);
  if (width < 15) return null;
  const cross: number[] = [];
  for (let i = 1; i < flat.length; i++) if (flat[i - 1] < 0 && flat[i] >= 0) cross.push(v[i - 1].t + ((v[i].t - v[i - 1].t) * -flat[i - 1]) / (flat[i] - flat[i - 1] || 1));
  if (cross.length < 3) return null;
  const gaps = cross.slice(1).map((t, i) => t - cross[i]), g = median(gaps);
  if (g < 0.08 || g > 1.2 || gaps.filter((x) => Math.abs(x - g) < g * 0.35).length < gaps.length * 0.6) return null;
  return { hz: Math.round((1 / g) * 10) / 10, width: Math.round(width), center: Math.round(center) / 100 };
}
