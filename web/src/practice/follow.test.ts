// @vitest-environment jsdom
import { expect, test } from "vitest";
import fixture from "../../../e2e/fixtures/practice.musicxml?raw";
import { readScore } from "../music/model";
import { buildTimeline } from "../music/timeline";
import { fine, followMap, followSteps, parseTime, tap } from "./follow";

const score = readScore(fixture), line = buildTimeline(score), flat = buildTimeline(score, 0, score.measures.length - 1, true);

test("반복을 따르거나 적힌 차례대로 한 번만 간다", () => {
  expect(flat.visits.map((v) => v.measure)).toEqual(score.measures.map((m) => m.index));
  expect(line.visits.length).toBeGreaterThan(flat.visits.length);
});
test("맞추기 전에는 구간을 악보 길이로 고르게 나눈다", () => {
  const m = followMap(line, 10_000, 30_000);
  expect(m.exact).toBe(false);
  expect(m.toScore(10_000)).toBeCloseTo(0);
  expect(m.toScore(20_000)).toBeCloseTo(line.sec / 2);
  expect(m.toVideo(line.sec)).toBe(30_000);
  expect(m.toScore(9_000)).toBeNull();
});
test("맞춘 마디에서는 정확히 그 시각이고 왕복해도 같다", () => {
  const sync = line.visits.map((v, i) => [i, 12_000 + v.sec * 1500 + (i % 2) * 120] as [number, number]).slice(0, 4), m = followMap(line, 10_000, 60_000, sync);
  sync.forEach(([v, ms]) => { expect(m.toVideo(line.visits[v].sec)).toBeCloseTo(ms); expect(m.toScore(ms)).toBeCloseTo(line.visits[v].sec); });
  expect(m.toScore(11_000)).toBeNull(); // 첫 음 전의 인사나 준비
  expect(m.toVideo(line.visits[5].sec)).toBeGreaterThan(sync[3][1]);
  expect(m.toVideo(line.sec)).toBeLessThanOrEqual(60_000);
});
test("다시 누르면 차례가 뒤바뀐 옛 값만 지운다", () => {
  const s = tap(tap(tap([], 0, 1000), 1, 2000), 2, 3000);
  expect(tap(s, 1, 2100)).toEqual([[0, 1000], [1, 2100], [2, 3000]]);
  expect(tap(s, 1, 3500)).toEqual([[0, 1000], [1, 3500]]);
});
test("듣고 따라 하기는 같은 자리를 소리와 함께, 소리 없이 차례로 지난다", () => {
  const m = followMap(line, 0, 40_000), n = line.visits.length, s = followSteps(line, m, 0, n - 1, "answer", 2, 0, 40_000);
  expect(s.length).toBe(Math.ceil(n / 2) * 2);
  expect([s[0].mine, s[1].mine, s[0].a === s[1].a, s[1].b === s[2].a]).toEqual([false, true, true, true]);
  const all = followSteps(line, m, 0, n - 1, "together", 2, 0, 40_000);
  expect(all).toEqual([{ a: 0, b: 40_000, from: 0, to: n - 1, mine: false }]);
});
test("시각을 0.1초까지 적고 읽는다", () => {
  expect([fine(83_450), fine(3_725_000), parseTime("1:23.4"), parseTime("1:02:05"), parseTime("1:x")]).toEqual(["1:23.5", "1:02:05.0", 83_400, 3_725_000, NaN]);
});
