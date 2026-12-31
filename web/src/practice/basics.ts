import type { Ev, Phase } from "./phase";

const phase = (o: Partial<Phase> & Pick<Phase, "dur" | "evs" | "label" | "bpm" | "round">): Phase => ({ kind: "play", rounds: 0, rate: 1, origin: 0, cursor: true, piano: 0, record: false, ...o });

/** 세기: 0 약, 1 중, 2 강, 3 소리 없음 */
export type Accent = 0 | 1 | 2 | 3;
export interface Metronome {
  bpm: number; beats: number; unit: number; accents: Accent[]; sub: number; // sub: 한 박을 나누는 수
  countIn: number; play: number; mute: number; // play 마디 뒤에 mute 마디를 소리 없이 둔다. mute 가 0 이면 쓰지 않는다
  ramp: number; every: number; target: number; minutes: number; visual: boolean; sound: boolean;
}
export const defaultMetronome: Metronome = { bpm: 72, beats: 4, unit: 4, accents: [2, 0, 1, 0], sub: 1, countIn: 0, play: 2, mute: 0, ramp: 0, every: 4, target: 120, minutes: 0, visual: true, sound: true };
/** 박자표를 바꾸면 자연스러운 강세를 넣는다 */
export const accentsFor = (beats: number, unit: number): Accent[] => Array.from({ length: beats }, (_, i) => (i === 0 ? 2 : (unit === 8 && i % 3 === 0) || (unit !== 8 && beats === 4 && i === 2) ? 1 : 0));
/** 한 마디를 한 토막으로 만든다. 설정은 마디마다 다시 읽으므로 켠 채로 바꿔도 다음 마디부터 맞다 */
export function* metronomePhases(get: () => Metronome): Generator<Phase> {
  let elapsed = 0;
  const first = get();
  if (first.countIn > 0) { const step = 60 / first.bpm; yield phase({ kind: "count", label: "예비 박", bpm: first.bpm, round: 0, dur: first.countIn * step, evs: Array.from({ length: first.countIn }, (_, i) => ({ t: i * step, k: "click", acc: i ? 0 : 2 })) }); }
  for (let bar = 0; ; bar++) {
    const m = get(), step = metronomeBpm(m, bar);
    if (m.minutes > 0 && elapsed >= m.minutes * 60 - 1e-6) return;
    const s = 60 / step, silent = m.mute > 0 && bar % (m.play + m.mute) >= m.play, evs: Ev[] = [];
    for (let b = 0; b < m.beats; b++) for (let k = 0; k < m.sub; k++) {
      const a = m.accents[b] ?? 0;
      if (k === 0 && a === 3) continue;
      if (m.sound && !silent) evs.push({ t: (b + k / m.sub) * s, k: "click", acc: k ? 0 : (a as 0 | 1 | 2), vol: k ? 0.35 : 1 });
    }
    elapsed += m.beats * s;
    yield phase({ label: silent ? "소리 없는 마디" : "메트로놈", bpm: step, round: bar + 1, dur: m.beats * s, evs, data: { silent, beats: m.beats } });
  }
}
export const metronomeBpm = (m: Metronome, bar: number) => (m.ramp > 0 && m.target > m.bpm ? Math.min(m.target, m.bpm + m.ramp * Math.floor(bar / Math.max(1, m.every))) : m.bpm);

/** 두드린 간격의 가운데 값으로 빠르기를 정한다. 2초 넘게 쉬면 새로 센다 */
export class Tap {
  private at: number[] = [];
  hit(t: number): number | null {
    if (this.at.length && t - this.at.at(-1)! > 2000) this.at = [];
    this.at = [...this.at, t].slice(-8);
    if (this.at.length < 3) return null;
    const g = this.at.slice(1).map((x, i) => x - this.at[i]).sort((a, b) => a - b), m = g.length >> 1;
    return Math.min(300, Math.max(20, Math.round(60_000 / (g.length % 2 ? g[m] : (g[m - 1] + g[m]) / 2))));
  }
}

export interface Bowing { bpm: number; beats: number; string: "in" | "out" | "alt" | "double"; first: "pull" | "push"; bows: number; shape: "even" | "cresc" | "decresc" | "swell"; gap: number; notes: number; guide: "none" | "piano"; countIn: number } // gap: 활 끝의 쉬는 비율, notes: 한 활에 켤 음 수
export const defaultBowing: Bowing = { bpm: 60, beats: 4, string: "alt", first: "pull", bows: 0, shape: "even", gap: 0, notes: 1, guide: "none", countIn: 4 };
export const bowPresets: { id: string; name: string; tip: string; set: Partial<Bowing> }[] = [
  { id: "long", name: "긴 활", tip: "활 처음부터 끝까지 같은 세기로 천천히 켭니다.", set: { beats: 8, bpm: 60, shape: "even", gap: 0, notes: 1 } },
  { id: "short", name: "짧은 활", tip: "한 박에 한 번씩, 활이 바뀔 때 소리가 끊기지 않게 켭니다.", set: { beats: 1, bpm: 72, shape: "even", gap: 0.15, notes: 1 } },
  { id: "slur", name: "여러 음 한 활", tip: "활은 그대로 가고 왼손만 바꿉니다.", set: { beats: 4, bpm: 60, shape: "even", gap: 0, notes: 4 } },
  { id: "cresc", name: "점점 세게", tip: "약하게 시작해 활 끝에서 가장 세게 켭니다.", set: { beats: 4, bpm: 60, shape: "cresc", gap: 0, notes: 1 } },
  { id: "decresc", name: "점점 여리게", tip: "세게 시작해 활 끝에서 가장 여리게 켭니다.", set: { beats: 4, bpm: 60, shape: "decresc", gap: 0, notes: 1 } },
];
export interface BowData { dir: "pull" | "push"; string: "in" | "out" | "double"; beats: number; shape: Bowing["shape"]; gap: number; next: "pull" | "push" }
const other = (d: "pull" | "push") => (d === "pull" ? "push" : "pull");
/** 안내하는 방향이다. 마이크로 실제 활 방향을 재지 않는다 */
export function* bowingPhases(get: () => Bowing, pitch: (string: "in" | "out", k: number) => number): Generator<Phase> {
  const f = get();
  if (f.countIn > 0) { const s = 60 / f.bpm; yield phase({ kind: "count", label: "예비 박", bpm: f.bpm, round: 0, dur: f.countIn * s, evs: Array.from({ length: f.countIn }, (_, i) => ({ t: i * s, k: "click", acc: i ? 0 : 2 })) }); }
  for (let i = 0; get().bows === 0 || i < get().bows; i++) {
    const b = get(), s = 60 / b.bpm, dir = i % 2 ? other(b.first) : b.first, string = b.string === "alt" ? (Math.floor(i / 2) % 2 ? "out" : "in") : b.string;
    const evs: Ev[] = Array.from({ length: Math.max(1, Math.round(b.beats)) }, (_, k) => ({ t: k * s, k: "click", acc: k ? 0 : 2 }));
    if (b.guide === "piano") for (let k = 0; k < b.notes; k++) for (const x of string === "double" ? (["in", "out"] as const) : [string]) evs.push({ t: (k * b.beats * s) / b.notes, d: (b.beats * s) / b.notes, k: "piano", midi: pitch(x, k), vol: 0.7 });
    evs.sort((x, y) => x.t - y.t);
    yield phase({ label: dir === "pull" ? "당기기" : "밀기", bpm: b.bpm, round: i + 1, rounds: b.bows, dur: b.beats * s, evs, data: { dir, string, beats: b.beats, shape: b.shape, gap: b.gap, next: other(dir) } satisfies BowData });
  }
}
/** 활의 이 지점(0~1)에서 낼 세기 목표(0~1) */
export const dynamicAt = (shape: Bowing["shape"], x: number) => ({ even: 0.6, cresc: 0.2 + 0.75 * x, decresc: 0.95 - 0.75 * x, swell: 0.25 + 0.7 * Math.sin(Math.PI * x) })[shape];
