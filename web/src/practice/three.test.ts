// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ask, find, hardness, songs } from "../lib/ask";
import { clockOffset } from "../lib/link";
import type { Facts } from "../lib/shop";
import type { Piece, PracticeStats } from "../lib/types";
import { quiet } from "../audio/mix";
import { without } from "../music/arrange";
import { judgeTaps, tapQuestion, within, mineQuestion, rhythmQuestion, readQuestion, weighted } from "../music/drill";
import { excerpt } from "../music/excerpt";
import { readScore } from "../music/model";
import { defaultPlan, roundBpm, roundsOf } from "./phase";
import { suggest } from "./suggest";

const dice = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const piece = (id: string, title: string, more: Partial<Piece> = {}): Piece => ({ id, title, composer: "", genre: "", form: "", jangdan: "", tags: [], favorite: false, practicing: false, shared: false, goal: "", state: {}, ...more }) as unknown as Piece;
const facts = (id: string, o: { meter?: string; measures?: number; high?: number; leaps?: number; fastest?: number; marked?: number }): Facts => ({ piece_id: id, score_id: id, instrument: "", marked: o.marked ?? 0, unknown_lines: 0, analysis: { melody: 0, accomp: [], chords: 0, seconds: 100, measures: o.measures ?? 40, keys: [{}], meters: [{ text: o.meter ?? "4/4" }], tempos: [{ value: 80 }], parts: [{ low: 60, high: o.high ?? 74, sung: 100, leaps: o.leaps ?? 0, accidentals: 0, fastest: o.fastest ?? 2, lyrics: 0 }] } }) as unknown as Facts;

describe("속도 올리기", () => {
  it("40에서 5씩 70까지는 일곱 번이고 마지막이 70이다", () => {
    const p = { ...defaultPlan, bpm: 40, ramp: { on: true, step: 5, target: 70, stop: true } };
    expect(roundsOf(p)).toBe(7);
    expect(Array.from({ length: 7 }, (_, i) => roundBpm(p, i + 1))).toEqual([40, 45, 50, 55, 60, 65, 70]);
    expect(roundsOf({ ...p, ramp: { ...p.ramp, step: 7 } })).toBe(6); // 40 47 54 61 68 70
    expect(roundsOf({ ...p, ramp: { ...p.ramp, stop: false } })).toBe(defaultPlan.rounds);
  });
});

describe("말로 찾기", () => {
  const list = songs([piece("a", "봄길"), piece("b", "가을 왈츠", { tags: ["쉬운곡"] }), piece("c", "어려운 노래")], [facts("a", { measures: 40 }), facts("b", { meter: "3/4", measures: 50 }), facts("c", { meter: "3/4", measures: 120, high: 96, leaps: 20, fastest: 9 })]);
  const titles = (q: string) => find(list, q).list.map((s) => s.piece.title);
  it("쉬운 3/4박자 60마디 이하", () => { expect(titles("쉬운 3/4박자 60마디 이하")).toEqual(["가을 왈츠"]); expect(ask("쉬운 3/4박자 60마디 이하 곡 찾아줘").words).toEqual([]); });
  it("알아듣지 못한 말은 곡 이름에서 찾는다", () => { expect(titles("봄길")).toEqual(["봄길"]); expect(titles("없는 말")).toEqual([]); });
  it("난이도에는 까닭이 붙는다", () => { const h = hardness(facts("c", { high: 96, leaps: 20, fastest: 9 })); expect(h.name).toBe("어려움"); expect(h.why.length).toBeGreaterThan(2); });
});

describe("문제 풀기", () => {
  it("답이 보기 안에 있고, 틀린 음이 더 자주 나온다", () => {
    const r = dice(7);
    for (let i = 0; i < 50; i++) { const q = readQuestion("read", {}, r); expect(q.options[q.answer]).toBeTruthy(); expect(readScore(q.xml!).notes[0].midi).toBe(q.play[0].midi); }
    let n = 0; for (let i = 0; i < 400; i++) if (weighted(["x", "y", "z"], { y: 3 }, r) === "y") n++;
    expect(n).toBeGreaterThan(250);
  });
  it("리듬 보기 셋은 서로 다르고 한 마디를 꼭 채운다", () => { for (let s = 1; s < 30; s++) { const q = rhythmQuestion(dice(s)); expect(new Set(q.options.map((o) => o.xml)).size).toBe(3); for (const o of q.options) expect([...o.xml!.matchAll(/<duration>(\d+)/g)].reduce((a, m) => a + Number(m[1]), 0)).toBe(16); } });
});

const two = `<score-partwise version="3.1"><part-list><score-part id="A"><part-name>가락</part-name></score-part><score-part id="B"><part-name>반주</part-name></score-part></part-list>${["A", "B"].map((id, k) => `<part id="${id}">${[1, 2, 3].map((m) => `<measure number="${m}">${m === 1 ? `<attributes><divisions>1</divisions><key><fifths>2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>${k ? "F" : "G"}</sign><line>${k ? 4 : 2}</line></clef></attributes>` : ""}<note id="${id}${m}"><pitch><step>${"CDE"[m - 1]}</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure>`).join("")}</part>`).join("")}</score-partwise>`;
describe("악보 일부", () => {
  it("뒤 마디만 떼도 조표와 음표 id 가 남는다", () => { const x = excerpt(two, 0, 2, 2), s = readScore(x); expect(s.notes.map((n) => n.id)).toEqual(["A3"]); expect(x).toContain("<fifths>2</fifths>"); expect(x).toContain('id="x2"'); });
  it("숨긴 파트만 빠지고 첫 파트는 남는다", () => { expect(readScore(without(two, [0, 1])).parts).toHaveLength(1); expect(without(two, [])).toBe(two); });
});

describe("기기 사이 시각", () => {
  it("가장 빨리 다녀온 값으로 맞추고, 들쭉날쭉하면 박자 판정에 쓰지 않는다", () => {
    expect(clockOffset([{ rtt: 90, off: 30 }, { rtt: 20, off: 12 }, { rtt: 40, off: 15 }])).toMatchObject({ off: 12, good: true });
    expect(clockOffset([{ rtt: 20, off: 12 }]).good).toBe(false);
    expect(clockOffset([{ rtt: 20, off: 0 }, { rtt: 400, off: 0 }, { rtt: 500, off: 0 }, { rtt: 600, off: 0 }]).good).toBe(false);
    expect(clockOffset([{ rtt: 300, off: 0 }, { rtt: 310, off: 0 }, { rtt: 320, off: 0 }]).good).toBe(false);
  });
});

describe("녹음 편집과 제안", () => {
  it("잡음은 줄이고 연주 소리는 그대로 둔다", () => {
    const rate = 8000, r = dice(3), x = Float32Array.from({ length: rate * 2 }, (_, i) => (r() - 0.5) * 0.01 + (i >= rate ? Math.sin((i / rate) * 440 * 6.283) * 0.4 : 0)), y = quiet(x, rate, 0.8), rms = (a: Float32Array, f: number, t: number) => Math.sqrt(a.subarray(f, t).reduce((s, v) => s + v * v, 0) / (t - f));
    expect(rms(y, 0, rate * 0.9)).toBeLessThan(rms(x, 0, rate * 0.9) * 0.4);
    expect(rms(y, rate * 1.1, rate * 2) / rms(x, rate * 1.1, rate * 2)).toBeCloseTo(1, 2);
    expect(quiet(x, rate, 0)).toBe(x);
  });
  it("기록이 없으면 권하지 않고, 있으면 까닭을 말한다", () => {
    const now = 1e12, last = { score_id: "s", at: now - 1000 }, stats = { days: [], pieces: [{ piece_id: "a", rounds: 6 }] } as unknown as PracticeStats;
    expect(suggest([piece("a", "가")], stats, undefined, now)).toEqual([]);
    const l = suggest([piece("a", "가", { state: { last } as Piece["state"] }), piece("b", "나", { practicing: true, state: { last: { ...last, at: now - 9 * 86400_000 } } as Piece["state"] })], stats, undefined, now);
    expect(l.length).toBeGreaterThan(1); expect(l.every((t) => t.why && t.to)).toBe(true); expect(l.some((t) => t.why.includes("9일"))).toBe(true);
  });
});

describe("리듬 따라치기와 내 악보 읽기", () => {
  it("첫 음에 맞춰 견주고, 놓침과 남는 두드림을 센다", () => {
    const want = tapQuestion()!.taps!;
    expect(want[0]).toBe(0);
    expect(judgeTaps([0, 0.5, 1], [3, 3.52, 3.97]).ok).toBe(true);
    expect(judgeTaps([0, 0.5, 1], [3, 3.97])).toMatchObject({ ok: false, extra: 0 });
    expect(judgeTaps([0, 0.5, 1], [3, 3.5, 3.75, 4])).toMatchObject({ ok: false, extra: 1 });
    expect(judgeTaps([0, 0.5, 1], []).ok).toBe(false);
  });
  it("고른 구간의 음만 묻는다", () => {
    const mk = (m: number, midi: number) => ({ id: `${m}`, part: 0, measure: m, midi, at: 0, dur: 1, voice: "1", pitch: { step: "C", alter: 0, octave: 4 } }), s = { notes: [mk(0, 60), mk(1, 62), mk(2, 64)], measures: [0, 1, 2].map((index) => ({ index, fifths: 0 })) } as never;
    for (let i = 0; i < 10; i++) { const q = mineQuestion(within(s, 1, 1), { version: "v", score: "s", title: "t" }, (m) => ["도", "레", "미"][(m - 60) / 2], {})!; expect(q.source!.measure).toBe(1); expect(q.options[q.answer].label).toBe("레"); }
  });
});
