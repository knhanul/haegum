import type { Timbre } from "../audio/sounds";
import type { Pulse, Timeline } from "../music/timeline";

/** 소리와 화면이 함께 따라가는 한 토막. 시각은 악보 빠르기의 초이고 rate 로 나눠 연주한다 */
export type PhaseKind = "count" | "demo" | "play" | "answer" | "rest";
export interface Ev { t: number; d?: number; k: "piano" | "click" | "janggu" | "song"; song?: [number, number]; midi?: number; vol?: number; acc?: 0 | 1 | 2; hit?: string; part?: number; tone?: Timbre }
export interface Phase { kind: PhaseKind; label: string; round: number; rounds: number; rate: number; bpm: number; dur: number; evs: Ev[]; origin: number; cursor: boolean; piano: number; record: boolean; line?: Timeline; data?: unknown }

export type Mode = "listen" | "together" | "answer" | "single" | "alone" | "perform";
export const modeNames: Record<Mode, string> = { listen: "먼저 듣기", together: "함께 켜기", answer: "듣고 따라 하기", single: "한 음씩", alone: "혼자 켜기", perform: "실전·암보" };

export interface Plan {
  mode: Mode; rounds: number; // 0 은 멈출 때까지
  countIn: number; restSec: number; bpm: number; ramp: { on: boolean; step: number; target: number; stop?: boolean }; // stop 이면 목표 속도로 한 번 켜고 멈춘다
  fade: { on: boolean; levels: number[] }; chunk: number; // 듣고 따라 하기에서 한 번에 들을 마디 수. 0 은 구간 전체
  click: boolean; clickInAnswer: boolean; record: "none" | "last" | "all"; answerPiano: number; parts: Record<number, number>; tones?: Record<number, Timbre>; // 파트마다 다른 악기 소리로 들을 때
  voices?: Record<number, Timbre>; // 사용자가 파트마다 고른 소리
}
export const defaultPlan: Plan = {
  mode: "together", rounds: 3, countIn: 4, restSec: 3, bpm: 0, ramp: { on: false, step: 5, target: 0 }, fade: { on: false, levels: [100, 70, 40, 15, 0] }, chunk: 2,
  click: true, clickInAnswer: true, record: "none", answerPiano: 0, parts: {},
};

/** r 은 1부터. 속도는 목표를 넘지 않고, 피아노는 마지막 단계에 머문다 */
export const roundBpm = (p: Plan, r: number) => (p.ramp.on && p.ramp.target > p.bpm ? Math.min(p.ramp.target, p.bpm + p.ramp.step * (r - 1)) : p.bpm);
export const roundPiano = (p: Plan, r: number) => (p.fade.on && p.fade.levels.length ? p.fade.levels[Math.min(r - 1, p.fade.levels.length - 1)] / 100 : 1);
/** 정한 횟수. 40에서 5씩 70까지면 일곱 번이다 */
export const roundsOf = (p: Plan) => (p.ramp.on && p.ramp.stop && p.ramp.target > p.bpm && p.ramp.step > 0 ? Math.ceil((p.ramp.target - p.bpm) / p.ramp.step - 1e-9) + 1 : p.rounds);
const recorded = (p: Plan, r: number) => p.record === "all" || (p.record === "last" && roundsOf(p) > 0 && r === roundsOf(p));

const clicks = (list: Pulse[], from: number, to: number): Ev[] => list.filter((p) => p.sec >= from - 1e-6 && p.sec < to - 1e-6).map((p) => ({ t: p.sec - from, k: "click", acc: p.accent }));

export function countPhase(line: Timeline, beats: number, rate: number, bpm: number, round: number, rounds: number): Phase {
  const step = 60 / line.baseBpm;
  return { kind: "count", label: "예비 박", round, rounds, rate, bpm, dur: beats * step, origin: 0, cursor: false, piano: 0, record: false, line, evs: Array.from({ length: beats }, (_, i) => ({ t: i * step, k: "click", acc: i === 0 ? 2 : 0 })) };
}

function slice(line: Timeline, from: number, to: number, o: { kind: PhaseKind; label: string; round: number; rounds: number; rate: number; bpm: number; piano: number; click: boolean; cursor?: boolean; record?: boolean; parts: Record<number, number>; tones?: Record<number, Timbre> }): Phase {
  const evs: Ev[] = o.click ? clicks(line.pulses, from, to) : [];
  // 피아노가 0 이면 소리를 만들지 않는다. 남은 울림이 응답 구간으로 넘어가지도 않게 구간 끝에서 자른다
  if (o.piano > 0) for (const n of line.notes) {
    if (n.sec < from - 1e-6 || n.sec >= to - 1e-6) continue;
    const vol = o.piano * (o.parts[n.part] ?? 1);
    if (vol > 0) evs.push({ t: n.sec - from, d: Math.min(n.durSec, to - n.sec), k: "piano", midi: n.midi, vol, part: n.part, tone: o.tones?.[n.part] });
  }
  evs.sort((a, b) => a.t - b.t);
  return { kind: o.kind, label: o.label, round: o.round, rounds: o.rounds, rate: o.rate, bpm: o.bpm, dur: to - from, evs, origin: from, cursor: o.cursor ?? true, piano: o.piano, record: o.record ?? false, line };
}

const restPhase = (sec: number, round: number, rounds: number, bpm: number): Phase => ({ kind: "rest", label: "쉬기", round, rounds, rate: 1, bpm, dur: sec, evs: [], origin: 0, cursor: false, piano: 0, record: false });

/** 듣고 따라 하기의 토막. 마지막 토막은 마디가 모자라도 그대로 쓴다 */
export function chunks(line: Timeline, size: number): [number, number][] {
  if (size <= 0) return [[0, line.sec]];
  const out: [number, number][] = [];
  for (let i = 0; i < line.visits.length; i += size) out.push([line.visits[i].sec, line.visits[i + size]?.sec ?? line.sec]);
  return out;
}

/** 한 번에 한 토막씩 만들므로 끝없는 반복도 된다. startAt 은 첫 회만 건너뛸 위치(악보 초)다 */
export function* planPhases(line: Timeline, p: Plan, startAt = 0): Generator<Phase> {
  const rounds = p.mode === "listen" ? Math.max(1, p.rounds === 0 ? 0 : 1) : p.mode === "perform" ? 1 : roundsOf(p);
  for (let r = 1; rounds === 0 || r <= rounds; r++) {
    const bpm = roundBpm(p, r), rate = bpm / line.baseBpm, piano = roundPiano(p, r);
    const base = { round: r, rounds, rate, bpm, parts: p.parts, tones: p.tones };
    const from = r === 1 ? startAt : 0;
    if (p.mode === "listen") { yield slice(line, from, line.sec, { ...base, kind: "demo", label: "듣기", piano: 1, click: p.click }); continue; }
    if (p.countIn > 0) yield countPhase(line, p.countIn, rate, bpm, r, rounds);
    if (p.mode === "answer") {
      const list = chunks(line, p.chunk).filter(([, b]) => b > from + 1e-6);
      for (const [a, b] of list) {
        yield slice(line, a, b, { ...base, kind: "demo", label: "시범", piano, click: p.click });
        yield slice(line, a, b, { ...base, kind: "answer", label: "따라 하기", piano: p.answerPiano, click: p.clickInAnswer, record: recorded(p, r) });
      }
    } else {
      const solo = p.mode === "alone" || p.mode === "perform";
      yield slice(line, from, line.sec, { ...base, kind: "play", label: solo ? "혼자 켜기" : "함께 켜기", piano: solo ? 0 : piano, click: p.click, record: recorded(p, r) || (p.mode === "perform" && p.record !== "none"), cursor: true });
    }
    if (p.restSec > 0 && (rounds === 0 || r < rounds)) yield restPhase(p.restSec, r, rounds, bpm);
  }
}
