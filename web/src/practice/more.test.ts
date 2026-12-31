// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fullCorners, homography } from "../lib/image";
import { jangdanChain, jangdans } from "../music/jangdan";
import { period } from "../pages/journal";
import { measureDelay } from "../pitch/calibrate";
import { laps, samePlace } from "./align";

describe("녹음 비교에서 같은 자리 찾기", () => {
  it("배속이 다른 두 녹음에서 같은 악보 자리를 찾는다", () => {
    const a = laps([[0, 0, 1], [10, 0, 1]], 20), b = laps([[2, 0, 0.5]], 30);
    expect(samePlace(a[0], 4, b)).toBeCloseTo(10); // 악보 4초는 반 속도 녹음의 2 + 8초
    expect(samePlace(a[1], 14, b)).toBeCloseTo(10);
    expect(samePlace(b[0], 10, a, 1)).toBeCloseTo(14); // 고른 회차를 먼저 본다
    expect(samePlace(b[0], 29, a)).toBeNull(); // 악보 13.5초는 a 에 없다
  });
  it("너무 짧은 토막은 회차로 세지 않는다", () => expect(laps([[0, 0], [0.1, 5]], 9)).toHaveLength(1));
});

describe("사진 펴기", () => {
  it("네 꼭짓점이 정확히 옮겨지고, 그대로면 아무것도 바꾸지 않는다", () => {
    const c: [number, number][] = [[0.1, 0.12], [0.93, 0.05], [0.9, 0.97], [0.04, 0.88]], h = homography(c);
    ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).forEach(([u, v], i) => { const p = h(u, v); expect(p[0]).toBeCloseTo(c[i][0], 6); expect(p[1]).toBeCloseTo(c[i][1], 6); });
    const same = homography(fullCorners)(0.3, 0.7);
    expect(same[0]).toBeCloseTo(0.3); expect(same[1]).toBeCloseTo(0.7);
  });
});

describe("소리 지연 재기", () => {
  const rate = 48000, played = Array.from({ length: 8 }, (_, i) => 1 + i * 0.6);
  const make = (delays: number[], noise = 0.001) => {
    const x = new Float32Array(rate * 7);
    let s = 7;
    for (let i = 0; i < x.length; i++) { s = (s * 16807) % 2147483647; x[i] = (s / 2147483647 - 0.5) * noise; }
    played.forEach((t, k) => { const a = Math.round((t + delays[k % delays.length]) * rate); for (let i = 0; i < 2000; i++) x[a + i] += Math.sin(i * 0.3) * Math.exp(-i / 300) * 0.4; });
    return x;
  };
  it("일정한 지연을 5ms 안으로 잰다", () => expect(Math.abs(measureDelay(make([0.137]), rate, 0, played)!.delay - 0.137)).toBeLessThan(0.005));
  it("흩어지거나 소리가 없으면 재지 않는다", () => {
    expect(measureDelay(make([0.05, 0.12, 0.2, 0.3]), rate, 0, played)).toBeNull();
    expect(measureDelay(make([0.1]).fill(0), rate, 0, played)).toBeNull();
  });
});

describe("일지 기간", () => {
  it("한국 시각으로 하루, 월요일부터 한 주, 한 달을 나눈다", () => {
    const now = Date.UTC(2026, 11, 27, 16, 0); // 한국 12월 28일 월요일 01시
    const d = period("day", 0, now), w = period("week", 0, now), m = period("month", 1, now);
    expect(new Date(d.from).toISOString()).toBe("2026-12-27T15:00:00.000Z");
    expect(d.to - d.from).toBe(86_400_000);
    expect(w.from).toBe(d.from);
    expect(w.to - w.from).toBe(7 * 86_400_000);
    expect(new Date(m.from).toISOString()).toBe("2026-10-31T15:00:00.000Z");
    expect(new Date(m.to).toISOString()).toBe("2026-11-30T15:00:00.000Z");
  });
});

describe("장단 잇기", () => {
  it("정한 수만큼 친 뒤 다음 장단으로 넘어가고 처음으로 돌아온다", () => {
    const g = jangdans.find((x) => x.id === "gutgeori")!, j = jangdans.find((x) => x.id === "jajinmori")!;
    const o = () => ({ bpm: 1, mute: "none" as const, every: 0, random: 0, click: false, bars: 0, seed: 7 });
    const list = [...jangdanChain([{ j: g, bars: 2, bpm: 80 }, { j, bars: 1, bpm: 100 }], o, 2)];
    expect(list.map((p) => p.label)).toEqual([g.name, g.name, j.name, g.name, g.name, j.name]);
    expect(list[0].dur).toBeCloseTo(3); expect(list[2].dur).toBeCloseTo(2.4); // 큰박 넷
    expect(list[2].evs.length).toBe(j.strokes.length);
  });
});
