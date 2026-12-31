import type { Timeline } from "../music/timeline";
import type { Ev, Phase } from "./phase";
import type { Sync } from "./follow";

/** 반주 음원의 시각과 악보의 자리를 잇는다. sync 는 곡 전체의 연주 차례로 [마디 차례, 음원 ms] 다 */
export type SongMap = (visit: number) => number; // 그 차례의 마디가 시작하는 음원 ms. 마지막 다음 차례는 끝나는 자리

/**
 * 맞춘 자리 사이는 악보의 박 비율대로 나눈다. 앞뒤 바깥은 맞춘 곳의 평균 빠르기로 잇고, 한 곳만 맞췄으면 악보의 빠르기로 본다.
 * 하나도 없으면 음원 처음을 첫 마디로 보고 악보 빠르기로 잇는다.
 */
export function songMap(line: Timeline, sync: Sync): SongMap {
  const sec = (v: number) => line.visits[v]?.sec ?? line.sec, pts: [number, number][] = [];
  for (const [v, ms] of [...sync].sort((a, b) => a[0] - b[0])) if (v <= line.visits.length && (!pts.length || (sec(v) > pts.at(-1)![0] && ms > pts.at(-1)![1]))) pts.push([sec(v), ms]);
  if (!pts.length) pts.push([0, 0]);
  const a = pts[0], z = pts.at(-1)!, pace = pts.length > 1 ? (z[1] - a[1]) / (z[0] - a[0]) : 1000;
  return (v) => {
    const s = sec(v);
    if (s <= a[0]) return a[1] - (a[0] - s) * pace;
    if (s >= z[0]) return z[1] + (s - z[0]) * pace;
    const i = pts.findIndex((p) => p[0] > s), p = pts[i - 1], q = pts[i];
    return p[1] + ((s - p[0]) * (q[1] - p[1])) / (q[0] - p[0]);
  };
}

/** 고른 구간의 마디 차례를 곡 전체의 차례에 맞춘다. 되풀이하는 마디는 앞에서부터 차례대로 쓴다 */
export function wholeVisits(part: Timeline, whole: Timeline): number[] {
  const p = part.visits.map((v) => v.measure), w = whole.visits.map((v) => v.measure);
  const run = w.findIndex((_, i) => i + p.length <= w.length && p.every((m, k) => w[i + k] === m));
  if (run >= 0) return p.map((_, k) => run + k);
  let at = -1;
  return p.map((m) => { const n = w.indexOf(m, at + 1); at = n >= 0 ? n : w.indexOf(m); return at; });
}

const STEP = 1; // 한 번에 예약하는 길이(악보 초). 짧아야 멈추거나 빠르기를 바꿀 때 바로 따라온다
/** 토막마다 피아노가 울리는 만큼 반주 음원도 울린다. 혼자 켜기에서는 조용하고, 회마다 줄이기도 함께 따른다 */
export function addSong(p: Phase, visits: number[], map: SongMap): Phase {
  const line = p.line;
  if (!line || !p.cursor || p.piano <= 0) return p;
  const evs: Ev[] = [...p.evs], from = p.origin, to = p.origin + p.dur;
  line.visits.forEach((v, i) => {
    const w = visits[i], a = v.sec, b = line.visits[i + 1]?.sec ?? line.sec;
    if (w < 0 || b <= from + 1e-6 || a >= to - 1e-6 || b - a < 1e-3) return;
    const ma = map(w), mb = map(w + 1), at = (s: number) => ma + ((s - a) * (mb - ma)) / (b - a), x = Math.max(a, from), y = Math.min(b, to), n = Math.max(1, Math.ceil((y - x) / STEP - 1e-6));
    for (let k = 0; k < n; k++) { const s = x + ((y - x) * k) / n, e = x + ((y - x) * (k + 1)) / n; evs.push({ t: s - from, d: e - s, k: "song", song: [at(s), at(e)], vol: p.piano }); }
  });
  return { ...p, evs: evs.sort((x, y) => x.t - y.t) };
}

/** 소리가 커지기 시작하는 자리들(ms). 마디를 누를 때 손의 늦음을 바로잡는 데 쓴다 */
export function onsets(x: Float32Array, rate: number): number[] {
  const hop = Math.round(rate / 200), n = Math.floor(x.length / hop), e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = i * hop; k < (i + 1) * hop; k++) s += x[k] * x[k]; e[i] = Math.log10(s / hop + 1e-7); }
  const rise = e.map((v, i) => { let low = 0; for (let k = 1; k <= 6; k++) low += e[Math.max(0, i - k)]; return Math.max(0, v - low / 6); }), out: number[] = [];
  for (let i = 1; i < n - 1; i++) if (rise[i] > 0.35 && e[i] > -5 && rise[i] >= rise[i - 1] && rise[i] > rise[i + 1] && (!out.length || i * 5 - out.at(-1)! > 60)) {
    let k = i; while (k > 0 && i - k < 8 && rise[k - 1] > rise[i] * 0.3) k--; // 커지기 시작한 곳으로 물러난다
    out.push(k * 5);
  }
  return out;
}
/** 누른 시각에서 가까운 소리의 시작으로 옮긴다. 사람은 조금 늦게 누르므로 앞쪽을 더 멀리 본다 */
export function snap(ms: number, list: number[], back = 160, ahead = 60): number {
  let best = ms, d = Infinity;
  for (const o of list) if (o >= ms - back && o <= ms + ahead && Math.abs(o - ms) < d) { best = o; d = Math.abs(o - ms); }
  return Math.round(best);
}
