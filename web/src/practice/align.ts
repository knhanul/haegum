/** 녹음의 시각과 악보의 시각을 잇는다. mark 는 [녹음 초, 악보 초, 배속] */
export type Mark = [number, number, number?];
export interface Lap { rec: number; score: number; rate: number; end: number }
export function laps(marks: Mark[] | undefined, durSec: number): Lap[] { const m = marks ?? []; return m.map(([rec, score, rate], i) => ({ rec, score, rate: rate || 1, end: m[i + 1]?.[0] ?? durSec })).filter((l) => l.end - l.rec > 0.3); }
/** a 의 시각 t 와 같은 악보 자리를 b 에서 찾는다. 없으면 null */
export function samePlace(a: Lap, t: number, list: Lap[], prefer = 0): number | null {
  const at = a.score + (t - a.rec) * a.rate, ok = (l: Lap) => { const x = l.rec + (at - l.score) / l.rate; return x >= l.rec - 0.05 && x < l.end ? x : null; };
  const first = list[prefer] && ok(list[prefer]);
  if (first !== null && first !== undefined) return first;
  for (const l of list) { const x = ok(l); if (x !== null) return x; }
  return null;
}
