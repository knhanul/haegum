import { HWANG } from "./names";

/** 해금 조율과 운지. 유파와 곡에 따라 다르므로 모두 고칠 수 있는 시작값이다 */
export interface Position { id: string; name: string; base: number; shape: number[] } // base: 개방현에서 1지까지 반음 수, shape: 1지에서 각 손가락까지
export interface Setup { inner: number; outer: number; positions: Position[] }
export const tunings: { id: string; name: string; inner: number; outer: number; note: string }[] = [
  { id: "jeongak", name: "정악 (탁중·황)", inner: 56, outer: 63, note: "안줄 A♭3, 바깥줄 E♭4" },
  { id: "low", name: "창작곡 예 1", inner: 55, outer: 62, note: "안줄 G3, 바깥줄 D4" },
  { id: "high", name: "창작곡 예 2", inner: 57, outer: 64, note: "안줄 A3, 바깥줄 E4" },
];
export const defaultSetup: Setup = {
  inner: 56, outer: 63,
  positions: [
    { id: "p5", name: "중(仲) 자리", base: 5, shape: [0, 2, 4, 7] },
    { id: "p7", name: "임(林) 자리", base: 7, shape: [0, 2, 4, 7] },
    { id: "p10", name: "남·무 자리", base: 9, shape: [0, 2, 4, 7] },
    { id: "p12", name: "청황 자리", base: 12, shape: [0, 2, 4, 7] },
    { id: "p17", name: "높은 중 자리", base: 17, shape: [0, 2, 4, 7] },
  ],
};
export interface Fing { string: "in" | "out"; finger: number; position: string; near: number } // finger 0 은 개방현, near 는 기본 손모양에서 당기거나 미는 반음 수
/** 같은 음을 낼 수 있는 운지. 손모양에 가깝고 낮은 자리인 것부터 */
export function fingerings(midi: number, s: Setup): Fing[] {
  const out: (Fing & { cost: number })[] = [];
  for (const [string, open] of [["in", s.inner], ["out", s.outer]] as const) {
    if (midi === open) out.push({ string, finger: 0, position: "", near: 0, cost: 0.5 });
    s.positions.forEach((p, pi) => p.shape.forEach((f, i) => {
      const near = midi - (open + p.base + f);
      if (Math.abs(near) <= 1 && !(i === 0 && near !== 0)) out.push({ string, finger: i + 1, position: p.id, near, cost: pi + Math.abs(near) * 1.5 + (string === "out" ? 0 : 0.2) + i * 0.1 });
    }));
  }
  return out.sort((a, b) => a.cost - b.cost).map(({ cost: _, ...f }) => f);
}
/** 앞 음과 같은 자리를 지키는 쪽으로 고른 추천. 검토 전 값이다 */
export function suggest(midis: number[], s: Setup): (Fing | null)[] {
  let last = "";
  return midis.map((m) => { const l = fingerings(m, s), f = l.find((x) => x.position === last) ?? l[0] ?? null; if (f?.position) last = f.position; return f; });
}

export interface Scale { id: string; name: string; steps: number[]; own?: boolean }
export const scales: Scale[] = [
  { id: "major", name: "장음계", steps: [0, 2, 4, 5, 7, 9, 11] },
  { id: "minor", name: "자연단음계", steps: [0, 2, 3, 5, 7, 8, 10] },
  { id: "harmonic", name: "화성단음계", steps: [0, 2, 3, 5, 7, 8, 11] },
  { id: "penta", name: "장5음 (도레미솔라)", steps: [0, 2, 4, 7, 9] },
  { id: "mpenta", name: "단5음 (라도레미솔)", steps: [0, 3, 5, 7, 10] },
  { id: "pyeong", name: "평조 (황태중임남)", steps: [0, 2, 5, 7, 9] },
  { id: "gyemyeon", name: "계면조 (황협중임무)", steps: [0, 3, 5, 7, 10] },
  { id: "yul", name: "12율명", steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];
export const defaultRoot = (s: Scale) => (["pyeong", "gyemyeon", "yul"].includes(s.id) ? HWANG : 70);
export type Way = "up" | "down" | "both" | "random" | "weak";
/** 연습할 음 순서. weak 는 자주 틀린 음을 더 자주 낸다 */
export function sequence(root: number, steps: number[], octaves: number, way: Way, weak: Record<number, number> = {}, rnd = Math.random): number[] {
  const up = [...Array.from({ length: octaves }, (_, o) => steps.map((s) => root + s + 12 * o)).flat(), root + 12 * octaves];
  if (way === "up") return up;
  if (way === "down") return [...up].reverse();
  if (way === "both") return [...up, ...[...up].reverse().slice(1)];
  const w = up.map((m) => (way === "weak" ? 1 + 6 * (weak[m] ?? 0) : 1)), sum = w.reduce((a, b) => a + b, 0), out: number[] = [];
  while (out.length < up.length * 2) { let r = rnd() * sum, i = 0; while ((r -= w[i]) > 0 && i < up.length - 1) i++; if (up[i] !== out.at(-1)) out.push(up[i]); }
  return out;
}
