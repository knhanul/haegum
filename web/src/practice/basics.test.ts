import { describe, expect, test } from "vitest";
import { accentsFor, bowingPhases, defaultBowing, defaultMetronome, metronomePhases, Tap, type BowData, type Metronome } from "./basics";

const take = (g: Generator<any>, n: number) => Array.from({ length: n }, () => g.next().value);
describe("메트로놈", () => {
  const m = (o: Partial<Metronome>): Metronome => ({ ...defaultMetronome, ...o });
  test("소리 없는 마디 뒤에도 같은 박으로 돌아온다", () => {
    const l = take(metronomePhases(() => m({ play: 2, mute: 1, bpm: 60 })), 6);
    expect(l.map((p) => p.evs.length)).toEqual([4, 4, 0, 4, 4, 0]);
    expect(l.every((p) => p.dur === 4)).toBe(true);
  });
  test("단계 가속은 목표에서 멈추고 켠 채로 바꾼 설정은 다음 마디부터 쓴다", () => {
    expect(take(metronomePhases(() => m({ ramp: 10, every: 2, target: 85 })), 6).map((p) => p.bpm)).toEqual([72, 72, 82, 82, 85, 85]);
    let bpm = 60;
    const g = metronomePhases(() => m({ bpm }));
    g.next(); bpm = 90;
    expect(g.next().value!.bpm).toBe(90);
  });
  test("분할, 강세, 타이머, 예비 박", () => {
    const l = [...metronomePhases(() => m({ beats: 3, accents: [2, 3, 0], sub: 2, minutes: 0.1, bpm: 60, countIn: 3 }))];
    expect(l[0].kind).toBe("count");
    expect(l.length).toBe(3); // 6초 = 두 마디
    expect(l[1].evs.map((e) => e.t)).toEqual([0, 0.5, 1.5, 2, 2.5]);
    expect(accentsFor(6, 8)).toEqual([2, 0, 0, 1, 0, 0]);
    expect(accentsFor(4, 4)).toEqual([2, 0, 1, 0]);
  });
  test("두드려서 빠르기 정하기", () => {
    const t = new Tap();
    expect([0, 500, 1010, 1500, 2000].map((x) => t.hit(x)).at(-1)).toBe(120);
    expect(t.hit(9000)).toBeNull();
  });
});
describe("운궁", () => {
  test("밀기와 당기기가 번갈고 두 활마다 줄이 바뀐다", () => {
    const l = take(bowingPhases(() => ({ ...defaultBowing, countIn: 0, beats: 8 }), () => 60), 6).map((p) => p.data as BowData);
    expect(l.map((d) => d.dir)).toEqual(["pull", "push", "pull", "push", "pull", "push"]);
    expect(l.map((d) => d.string)).toEqual(["in", "in", "out", "out", "in", "in"]);
    expect(l[0].next).toBe("push");
  });
  test("정한 활 수에서 끝나고 길이는 박 수와 같다", () => {
    const l = [...bowingPhases(() => ({ ...defaultBowing, countIn: 0, beats: 16, bows: 3, bpm: 120, guide: "piano", notes: 4 }), () => 60)];
    expect(l.length).toBe(3);
    expect(l[0].dur).toBe(8);
    expect(l[0].evs.filter((e) => e.k === "piano").length).toBe(4);
  });
});
