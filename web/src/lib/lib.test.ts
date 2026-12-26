import { describe, expect, test, vi } from "vitest";
import { clock, duration, plain } from "./format";
import { loopTarget, noLoop, outside, setA, setB } from "./loop";
import { ProgressSaver, type Payload, type SendResult } from "./saver";
import { WatchTracker } from "./tracker";
import type { Progress } from "./types";

describe("시청 구간", () => {
  /** from 부터 to 까지 0.25초마다 재생한 것처럼 부른다 */
  function play(t: WatchTracker, from: number, to: number, rate = 1, wall = 0) {
    for (let m = from; m <= to; m += 250 * rate) t.tick(m, wall + (m - from) / rate, rate);
  }
  test("탐색으로 건너뛴 시간은 넣지 않는다", () => {
    const t = new WatchTracker();
    play(t, 0, 2000);
    t.reset();
    play(t, 2_700_000, 2_702_000, 1, 2000);
    expect(t.take()).toEqual({ watched: [[0, 2000], [2_700_000, 2_702_000]], practice: 4000 });
    expect(t.take()).toEqual({ watched: [], practice: 0 });
  });
  test("탐색 이벤트를 놓쳐도 갑자기 멀어지면 넣지 않는다", () => {
    const t = new WatchTracker();
    t.tick(0, 0, 1);
    t.tick(60_000, 250, 1);
    expect(t.take().watched).toEqual([]);
  });
  test("20초를 다섯 번 보면 실재생 100초", () => {
    const t = new WatchTracker();
    for (let i = 0; i < 5; i++) { play(t, 0, 20_000, 1, i * 20_000); t.reset(); }
    const r = t.take();
    expect(r.practice).toBe(100_000);
    expect(r.watched).toHaveLength(5);
  });
  test("2배속은 실제 걸린 시간만 더하고 버퍼링은 뺀다", () => {
    const t = new WatchTracker();
    play(t, 0, 10_000, 2);
    t.tick(10_000, 9000, 2); // 4초 동안 멈춰 있었다
    expect(t.take()).toEqual({ watched: [[0, 10_000]], practice: 5000 });
  });
});

describe("A-B 반복", () => {
  test("B 는 A 보다 늦어야 한다", () => {
    expect(setB(noLoop, 5).error).toBeTruthy();
    const a = setA(noLoop, 10);
    expect(setB(a, 9).error).toBeTruthy();
    expect(setB(a, 10.2).error).toBeTruthy();
    expect(setB(a, 12).loop).toEqual({ a: 10, b: 12, on: true });
    expect(setA({ a: 1, b: 5, on: true }, 7)).toEqual({ a: 7, b: null, on: false });
  });
  test("끝에 닿거나 영상이 끝나면 A 로 돌아간다", () => {
    const l = { a: 10, b: 12, on: true };
    expect(loopTarget(l, 11.9)).toBeNull();
    expect(loopTarget(l, 11.99)).toBe(10);
    expect(loopTarget(l, 11.5, true)).toBe(10);
    expect(loopTarget({ ...l, on: false }, 13)).toBeNull();
    expect([outside(l, 9), outside(l, 11), outside(l, 13)]).toEqual([true, false, true]);
  });
});

describe("저장", () => {
  const progress = (version: number, position_ms = 0): Progress => ({ position_ms, watched_ms: 0, practice_ms: 0, playback_rate: 1, completion_mode: "none", completed: false, favorite: false, version, studied_at: null, percent: 0 });
  function make(replies: (SendResult | Error)[], version = 0) {
    const sent: Payload[] = [];
    const on = { state: vi.fn(), progress: vi.fn(), conflict: vi.fn() };
    let id = 0;
    const s = new ProgressSaver(version, async (p) => {
      sent.push(structuredClone(p));
      const r = replies.shift()!;
      if (r instanceof Error) throw r;
      return r;
    }, on, () => `r${++id}`);
    return { s, sent, on };
  }

  test("실패하면 같은 요청 번호로 다시 보낸다", async () => {
    vi.useFakeTimers();
    const { s, sent, on } = make([new Error("offline"), { ok: progress(1) }, { ok: progress(2) }]);
    s.add({ watched: [[0, 5000]], practice: 5000, position: 5000 });
    await s.flush();
    expect(on.state).toHaveBeenLastCalledWith("unsaved");
    s.add({ position: 6000 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent[1]).toEqual(sent[0]);
    await s.flush();
    expect(sent[2]).toMatchObject({ request_id: "r2", base_version: 1, position_ms: 6000 });
    expect(on.state).toHaveBeenLastCalledWith("saved");
    vi.useRealTimers();
  });

  test("다른 기기가 앞서 저장했으면 시청 기록만 더하고 위치는 묻는다", async () => {
    const { s, sent, on } = make([{ conflict: progress(7, 900_000) }, { ok: progress(8, 900_000) }, { ok: progress(9, 6000) }]);
    s.add({ watched: [[0, 5000]], practice: 5000, position: 5000 });
    await s.flush();
    expect(on.conflict).toHaveBeenCalledOnce();
    expect(sent[1]).toMatchObject({ base_version: 7, watched: [[0, 5000]], practice_ms: 5000 });
    expect(sent[1].position_ms).toBeUndefined();
    s.add({ position: 5500 });
    await s.flush();
    expect(sent).toHaveLength(2);
    await s.resolve(6000);
    expect(sent[2]).toMatchObject({ base_version: 8, position_ms: 6000 });
  });

  test("보내는 중에 쌓인 기록도 이어서 보낸다", async () => {
    const { s, sent } = make([{ ok: progress(1) }, { ok: progress(2) }]);
    s.add({ position: 1000 });
    const first = s.flush();
    s.add({ position: 2000 });
    await s.close();
    await first;
    expect(sent.map((p) => [p.base_version, p.position_ms])).toEqual([[0, 1000], [1, 2000]]);
  });
});

test("표시 형식", () => {
  expect([clock(65_000), clock(3_725_000), duration(46 * 60_000), duration(3_600_000), duration(10)]).toEqual(["1:05", "1:02:05", "46분", "1시간", "1분 미만"]);
  expect(plain("Moon River".normalize("NFD"))).toBe("moonriver");
  expect(plain("반 달".normalize("NFD"))).toBe("반달");
});
