// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import fixture from "../../../e2e/fixtures/practice.musicxml?raw";
import { readScore } from "../music/model";
import { buildTimeline } from "../music/timeline";
import { chunks, defaultPlan, planPhases, roundBpm, type Phase, type Plan } from "./phase";
import { Transport, type Voice } from "./transport";

const score = readScore(fixture);
const line = buildTimeline(score);
const plan = (o: Partial<Plan>): Plan => ({ ...defaultPlan, bpm: 90, ...o });
const all = (p: Plan, at = 0) => [...planPhases(line, p, at)];

describe("연습 계획", () => {
  test("5번 연습: 속도는 목표를 넘지 않고 피아노는 100, 70, 40, 15, 0", () => {
    const p = plan({ rounds: 5, bpm: 60, ramp: { on: true, step: 5, target: 72 }, fade: { on: true, levels: [100, 70, 40, 15, 0] } });
    const play = all(p).filter((x) => x.kind === "play");
    expect(play.map((x) => x.bpm)).toEqual([60, 65, 70, 72, 72]);
    expect(play.map((x) => x.piano)).toEqual([1, 0.7, 0.4, 0.15, 0]);
    expect(play[4].evs.some((e) => e.k === "piano")).toBe(false);
    expect(play[4].evs.some((e) => e.k === "click")).toBe(true);
    expect(roundBpm(p, 40)).toBe(72);
    expect(all(p).filter((x) => x.kind === "rest").length).toBe(4); // 마지막 회 뒤에는 쉬지 않는다
  });
  test("듣고 따라 하기: 시범과 따라 하기가 번갈고 마지막 모자란 토막도 지난다", () => {
    const list = all(plan({ mode: "answer", rounds: 1, chunk: 2, countIn: 4 })).filter((x) => x.kind !== "count");
    expect(list.length).toBe(Math.ceil(line.visits.length / 2) * 2);
    list.forEach((x, i) => expect(x.kind).toBe(i % 2 ? "answer" : "demo"));
    expect(list.filter((x) => x.kind === "answer").every((x) => x.evs.every((e) => e.k === "click"))).toBe(true);
    // 시범의 마지막 음은 토막 끝을 넘지 않아 따라 하는 동안 남은 소리가 없다
    for (const x of list) for (const e of x.evs) if (e.k === "piano") expect(e.t + e.d!).toBeLessThanOrEqual(x.dur + 1e-6);
    expect(chunks(line, 2).at(-1)![1]).toBeCloseTo(line.sec);
    expect(chunks(line, 0)).toEqual([[0, line.sec]]);
  });
  test("멈출 때까지 반복하면 끝없이 나온다", () => {
    const g = planPhases(line, plan({ rounds: 0, countIn: 0, restSec: 0 }));
    for (let i = 0; i < 300; i++) expect(g.next().value!.round).toBe(i + 1);
  });
  test("중간부터 시작하면 첫 회만 그 자리에서 시작한다", () => {
    const list = all(plan({ rounds: 2, countIn: 4 }), line.visits[3].sec).filter((x) => x.kind === "play");
    expect(list[0].origin).toBeCloseTo(line.visits[3].sec);
    expect(list[1].origin).toBe(0);
  });
  test("파트별 음량과 음소거", () => {
    const p = all(plan({ rounds: 1, parts: { 1: 0 } })).find((x) => x.kind === "play")!;
    expect(new Set(p.evs.filter((e) => e.k === "piano").map((e) => e.part))).toEqual(new Set([0]));
  });
});

/** 가짜 오디오 시계. 울린 소리와 거둔 때를 기록한다 */
function rig() {
  let now = 0;
  const log: { when: number; dur: number; k: string; midi?: number; cut?: number }[] = [];
  const phases: [string, number][] = [];
  let ended = 0;
  const t = new Transport({ now: () => now, play: (e, when, dur): Voice => { const r = { when, dur, k: e.k, midi: e.midi } as (typeof log)[0]; log.push(r); return { when, stop: (at) => { r.cut = Math.min(r.cut ?? Infinity, at); } }; } }, { phase: (p, at) => phases.push([p.label, at]), end: () => ended++ });
  const run = (sec: number) => { const end = now + sec; while (now < end - 1e-9) { now = Math.min(end, now + 0.025); t.tick(); } };
  return { t, log, phases, run, now: () => now, ended: () => ended, heard: () => log.filter((x) => x.cut === undefined || x.cut > x.when) };
}
const simple = (n: number, rate = 1): Phase => ({ kind: "play", label: `회${n}`, round: n, rounds: 0, rate, bpm: 60, dur: 4, origin: 0, cursor: true, piano: 1, record: false, evs: [0, 1, 2, 3].map((t) => ({ t, d: 0.9, k: "piano", midi: 60 + t })) });

describe("재생 시계", () => {
  test("토막이 이어져도 한 음도 빠지거나 밀리지 않는다", () => {
    const r = rig();
    r.t.start([simple(1), simple(2)].values());
    r.run(9);
    expect(r.heard().map((x) => +(x.when - 0.06).toFixed(3))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(r.ended()).toBe(1);
    expect(r.t.state).toBe("idle");
  });
  test("일시정지하면 예약한 소리가 사라지고, 다시 누르면 같은 자리에서 이어진다", () => {
    const r = rig();
    r.t.start([simple(1)].values());
    r.run(1.9);
    r.t.pause();
    const at = r.t.position()!.t;
    expect(at).toBeCloseTo(1.84, 2);
    expect(r.log.filter((x) => x.when > r.now()).every((x) => x.cut !== undefined)).toBe(true);
    r.run(5);
    expect(r.t.position()!.t).toBe(at);
    r.t.resume();
    r.run(0.5);
    expect(r.heard().filter((x) => x.midi === 62).length).toBe(1);
    expect(r.heard().find((x) => x.midi === 62)!.when).toBeCloseTo(6.9 + 0.06 + (2 - at), 2);
  });
  test("연주 중 속도를 바꿔도 박자가 이어진다", () => {
    const r = rig();
    r.t.start([simple(1), simple(2)].values());
    r.run(1.56); // 토막의 1.5 지점
    r.t.setRate(2);
    r.run(3);
    const w = r.heard().map((x) => +(x.when - 0.06).toFixed(2));
    expect(w.slice(0, 6)).toEqual([0, 1, 1.75, 2.25, 2.75, 3.25]);
  });
  test("멈추면 이후 아무 소리도 나지 않는다", () => {
    const r = rig();
    r.t.start(planPhases(line, plan({ mode: "answer", rounds: 0 })));
    r.run(7);
    r.t.stop();
    const n = r.log.length;
    r.run(20);
    expect(r.log.length).toBe(n);
    expect(r.log.filter((x) => x.when > 7.0001).every((x) => x.cut !== undefined)).toBe(true);
  });
  test("옮기면 그 자리의 음이 남은 길이만큼 울린다", () => {
    const r = rig();
    r.t.start([simple(1)].values());
    r.run(0.5);
    r.t.seek(2.3);
    expect(r.log.at(-1)!.midi).toBe(62);
    expect(r.log.at(-1)!.dur).toBeCloseTo(0.6);
    r.run(0.8);
    expect(r.t.position()!.t).toBeGreaterThan(3);
  });
});
