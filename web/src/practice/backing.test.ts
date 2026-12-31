// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import fixture from "../../../e2e/fixtures/practice.musicxml?raw";
import { stretch, type Joint } from "../audio/stretch";
import { readScore } from "../music/model";
import { buildTimeline } from "../music/timeline";
import { addSong, onsets, snap, songMap, wholeVisits } from "./backing";
import { defaultPlan, planPhases, type Ev } from "./phase";
import { Transport, type Voice } from "./transport";

const score = readScore(fixture), whole = buildTimeline(score), N = whole.visits.length;
const sine = (hz: number, sec: number, rate = 48000) => Float32Array.from({ length: sec * rate }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate) * 0.5);
const pitchOf = (x: Float32Array, rate = 48000) => { let first = -1, last = 0, n = 0; for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) { const at = i - x[i] / (x[i] - x[i - 1]); if (first < 0) first = at; else n++; last = at; } return (n * rate) / (last - first); };

describe("반주 음원과 악보 잇기", () => {
  test("맞춘 자리는 그대로, 사이는 박 비율대로, 바깥은 평균 빠르기로 잇는다", () => {
    const sec = (v: number) => whole.visits[v]?.sec ?? whole.sec, m = songMap(whole, [[1, 5000], [3, 5000 + (sec(3) - sec(1)) * 1500]]);
    expect(m(1)).toBe(5000);
    expect(m(2)).toBeCloseTo(5000 + (sec(2) - sec(1)) * 1500, 3);
    expect(m(N)).toBeCloseTo(5000 + (whole.sec - sec(1)) * 1500, 3);
    expect(m(0)).toBeCloseTo(5000 - (sec(1) - sec(0)) * 1500, 3);
    expect(songMap(whole, [[0, 700]])(2) - 700).toBeCloseTo(sec(2) * 1000, 3); // 한 곳만 맞추면 악보 빠르기
  });
  test("고른 구간은 곡 전체의 차례 가운데 이어진 곳을 쓴다", () => {
    const from = 2, part = buildTimeline(score, from, from + 1), v = wholeVisits(part, whole);
    expect(v).toHaveLength(part.visits.length);
    v.forEach((w, i) => expect(whole.visits[w].measure).toBe(part.visits[i].measure));
    expect(v[1] - v[0]).toBe(1);
  });
  test("시범에는 울리고 따라 하기와 혼자 켜기에서는 조용하다. 토막은 빈틈없이 이어진다", () => {
    const map = songMap(whole, [[0, 1000]]), ids = whole.visits.map((_, i) => i), of = (mode: "answer" | "alone" | "together") => [...planPhases(whole, { ...defaultPlan, mode, rounds: 1, bpm: whole.baseBpm })].map((p) => addSong(p, ids, map));
    expect(of("alone").every((p) => p.evs.every((e) => e.k !== "song"))).toBe(true);
    const a = of("answer"); expect(a.filter((p) => p.kind === "demo").every((p) => p.evs.some((e) => e.k === "song"))).toBe(true); expect(a.filter((p) => p.kind === "answer").some((p) => p.evs.some((e) => e.k === "song"))).toBe(false);
    const s = of("together").find((p) => p.kind === "play")!.evs.filter((e) => e.k === "song");
    expect(s[0].song![0]).toBeCloseTo(1000, 3);
    for (let i = 1; i < s.length; i++) { expect(s[i].t).toBeCloseTo(s[i - 1].t + s[i - 1].d!, 6); expect(s[i].song![0]).toBeCloseTo(s[i - 1].song![1], 3); }
    expect(s.at(-1)!.t + s.at(-1)!.d!).toBeCloseTo(whole.sec, 6);
  });
  test("멈췄다 잇거나 빠르기를 바꾸면 음원도 그 자리에서 남은 만큼 이어진다", () => {
    let now = 0; const log: { ev: Ev; when: number; dur: number; cut?: number }[] = [];
    const t = new Transport({ now: () => now, play: (ev, when, dur): Voice => { const r: (typeof log)[0] = { ev, when, dur }; log.push(r); return { when, long: ev.k === "song", stop: (at) => { r.cut ??= at; } }; } });
    const run = (s: number) => { const z = now + s; while (now < z - 1e-9) { now += 0.025; t.tick(); } };
    t.start([{ kind: "play", label: "", round: 1, rounds: 1, rate: 1, bpm: 60, dur: 4, origin: 0, cursor: true, piano: 1, record: false, evs: [0, 1, 2, 3].map((x): Ev => ({ t: x, d: 1, k: "song", song: [x * 2000, (x + 1) * 2000] })) }].values() as Iterator<never>);
    run(1.56); t.setRate(0.5);
    const p = t.position()!.t, r = log.at(-1)!;
    expect(r.ev.song![0]).toBeCloseTo(p * 2000, 0); expect(r.ev.song![1]).toBe(4000); expect(r.dur).toBeCloseTo((2 - p) / 0.5, 3);
    expect(log.filter((x) => x !== r && x.when + x.dur > now).every((x) => x.cut !== undefined)).toBe(true); // 겹쳐 울리지 않는다
    run(0.5); t.pause(); const q = t.position()!.t; run(1); t.resume();
    expect(log.at(-1)!.ev.song![0]).toBeCloseTo(q * 2000, 0);
  });
});

describe("길이 바꾸기", () => {
  test.each([[0.5], [0.8], [1.25]])("빠르기를 %f배로 바꿔도 음높이가 그대로이고 이음매에서 튀지 않는다", (k) => {
    const x = sine(440, 4), all: number[] = []; let j: Joint | null = null;
    const n = Math.round(48000 / k), extra = 576; let prev: Float32Array | null = null;
    for (let i = 0; i < 3; i++) {
      const r = stretch([x], 48000, i * 48000, (i + 1) * 48000, n, extra, j); j = r.joint;
      const o = r.out[0].slice(0, n); if (prev) for (let q = 0; q < extra; q++) o[q] = (o[q] * q) / extra + (prev[n + q] * (extra - q)) / extra;
      all.push(...o); prev = r.out[0];
    }
    const y = Float32Array.from(all);
    expect(y.length).toBe(n * 3);
    expect(Math.abs(1200 * Math.log2(pitchOf(y.subarray(3000)) / 440))).toBeLessThan(3);
    let jump = 0, low = 1; for (let i = 3000; i < y.length - 1; i++) jump = Math.max(jump, Math.abs(y[i] - y[i - 1]));
    for (let i = 3000; i + 480 < y.length; i += 480) low = Math.min(low, Math.max(...y.subarray(i, i + 480)));
    expect(jump).toBeLessThan(0.06); expect(low).toBeGreaterThan(0.4); // 물결이 서로 지워지지 않는다
  });
  test("소리의 시작을 찾아 늦게 누른 것을 바로잡는다", () => {
    const x = new Float32Array(48000 * 3); for (const at of [0.5, 1.2, 2.1]) { const s = sine(330, 0.4); s.forEach((v, i) => { x[Math.round(at * 48000) + i] = v * Math.exp(-i / 9000); }); }
    const o = onsets(x, 48000); expect(o).toHaveLength(3); [500, 1200, 2100].forEach((t, i) => expect(Math.abs(o[i] - t)).toBeLessThanOrEqual(12));
    expect(Math.abs(snap(1290, o) - 1200)).toBeLessThanOrEqual(12); expect(snap(1700, o)).toBe(1700);
  });
});
