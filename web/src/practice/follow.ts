import type { Link } from "../lib/types";
import type { Timeline } from "../music/timeline";

/** 연주 영상의 시각과 악보의 자리를 잇는다. sync 는 [마디 차례, 영상 ms] 이고, 그 사이는 악보의 박 비율대로 나눈다 */
export type Sync = [number, number][];
export interface FollowMap { toScore: (ms: number) => number | null; toVideo: (sec: number) => number; exact: boolean }

export function followMap(line: Timeline, start: number, end: number, sync: Sync = []): FollowMap {
  const pts: [number, number][] = [];
  for (const [v, ms] of [...sync].sort((a, b) => a[0] - b[0])) {
    const visit = line.visits[v];
    if (visit && (!pts.length || (ms > pts.at(-1)![1] && visit.sec > pts.at(-1)![0]))) pts.push([visit.sec, ms]);
  }
  const exact = pts.length > 0;
  if (!exact) pts.push([0, start]);
  const last = pts.at(-1)!, prev = pts.at(-2);
  // 마지막으로 맞춘 자리 뒤로는 바로 앞의 빠르기를 이어 가되 구간 끝을 넘기지 않는다
  if (line.sec > last[0] + 1e-6) {
    const pace = prev && pts.length > 2 ? (last[1] - pts[0][1]) / (last[0] - pts[0][0]) : 0;
    pts.push([line.sec, Math.max(last[1] + 1, pace ? Math.min(end, last[1] + (line.sec - last[0]) * pace) : end)]);
  }
  const seg = (v: number, k: 0 | 1) => { let i = 0; while (i < pts.length - 2 && pts[i + 1][k] <= v) i++; return i; };
  const at = (v: number, k: 0 | 1) => { if (pts.length < 2) return pts[0][1 - k]; const i = seg(v, k), a = pts[i], b = pts[i + 1]; return a[1 - k] + ((v - a[k]) * (b[1 - k] - a[1 - k])) / (b[k] - a[k]); };
  return { exact, toScore: (ms) => (ms < pts[0][1] - 1 || ms > pts.at(-1)![1] ? null : Math.max(0, at(ms, 1))), toVideo: (sec) => Math.min(end, Math.max(start, at(sec, 0))) };
}

/** 영상을 보며 누른 시각을 넣는다. 차례가 뒤바뀌는 앞뒤의 옛 값은 지운다 */
export const tap = (sync: Sync, visit: number, ms: number): Sync => [...sync.filter(([v, t]) => (v < visit && t < ms) || (v > visit && t > ms)), [visit, Math.round(ms)] as [number, number]].sort((a, b) => a[0] - b[0]);
export const shift = (sync: Sync, by: number, min: number): Sync => sync.map(([v, t]) => [v, Math.max(min, t + by)]);

export type FollowMode = "together" | "answer" | "mute";
export const followModes: Record<FollowMode, string> = { together: "영상과 함께", answer: "듣고 따라 하기", mute: "영상 소리 끄고" };
export interface Step { a: number; b: number; mine: boolean; from: number; to: number } // mine: 영상 소리를 끄고 내가 켜는 차례

/** 고른 마디에서 영상이 지나갈 차례를 만든다. from, to 는 마디 차례(visit)다 */
export function followSteps(line: Timeline, map: FollowMap, from: number, to: number, mode: FollowMode, chunk: number, start: number, end: number): Step[] {
  const edge = (v: number) => (v <= 0 && !map.exact ? start : v >= line.visits.length ? (map.exact ? map.toVideo(line.sec) : end) : map.toVideo(line.visits[v].sec));
  const steps: Step[] = [], size = mode === "answer" && chunk > 0 ? chunk : to - from + 1;
  for (let v = from; v <= to; v += size) {
    const z = Math.min(to, v + size - 1), s = { a: edge(v), b: edge(z + 1), from: v, to: z };
    if (s.b - s.a < 50) continue;
    if (mode === "answer") steps.push({ ...s, mine: false }, { ...s, mine: true }); else steps.push({ ...s, mine: mode === "mute" });
  }
  return steps;
}

export const isClip = (l: Link) => !!l.anchor.play && l.start_ms !== null && l.end_ms !== null && !!l.score_id;
export const clipPath = (l: Pick<Link, "id" | "lesson_id">, back = "") => `/follow/${l.lesson_id}/${l.id}${back ? `?back=${encodeURIComponent(back)}` : ""}`;
/** 0.1초까지 적는 시각. 1:23.4 */
export const fine = (ms: number) => { const t = Math.max(0, Math.round(ms / 100)), s = Math.floor(t / 10), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}.${t % 10}`; };
export const parseTime = (t: string): number => { const p = t.trim().split(":"); return !t.trim() || p.length > 3 || p.some((x) => !/^\d+(\.\d+)?$/.test(x)) ? NaN : Math.round(p.reduce((a, x) => a * 60 + Number(x), 0) * 1000); };
