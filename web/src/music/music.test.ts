// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import fixture from "../../../e2e/fixtures/practice.musicxml?raw";
import { readScore, type Measure } from "./model";
import { buildTimeline, unroll } from "./timeline";
import { cents, hzMidi, midiHz, noteName, parseYul, solfege, yulMidi, yulName, yulOf } from "./names";

const m = (o: Partial<Measure> = {}): Measure => ({ index: 0, id: "", label: "", implicit: false, beats: 4, beatType: 4, fifths: 0, len: 4, nominal: 4, tempos: [], tempo: 60, forward: false, backward: false, times: 2, endings: [], lastEnding: 0, marks: new Set(), ...o });
const order = (list: Partial<Measure>[], a = 0, b = list.length - 1) => unroll(list.map(m), a, b).order;

export const xml = (measures: string[], attrs = "<divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>") =>
  `<score-partwise><part-list><score-part id="P1"><part-name>해금</part-name></score-part></part-list><part id="P1">${measures.map((c, i) => `<measure number="${i + 1}" id="m${i}">${i ? "" : `<attributes>${attrs}</attributes>`}${c}</measure>`).join("")}</part></score-partwise>`;
export const n = (p: string, d: number, extra = "") => `<note id="${p}${d}${Math.random().toString(36).slice(2)}">${p === "R" ? "<rest/>" : `<pitch><step>${p[0]}</step>${p.length > 2 ? `<alter>${p[1] === "b" ? -1 : 1}</alter>` : ""}<octave>${p.at(-1)}</octave></pitch>`}<duration>${d}</duration>${extra}</note>`;

describe("악보 읽기", () => {
  const s = readScore(fixture), t = buildTimeline(s);
  test("못갖춘마디, 붙임줄, 셋잇단, 파트를 읽는다", () => {
    expect(s.title).toBe("아침 활 연습");
    expect(s.parts.map((p) => p.name)).toEqual(["해금", "반주"]);
    expect(s.measures[0].len).toBe(1);
    expect(s.measures[0].implicit).toBe(true);
    expect(s.issues.filter((i) => i.kind === "short" || i.kind === "long")).toEqual([]);
    expect(s.notes.some((x) => x.tuplet?.[0] === 3 && Math.abs(x.dur - 1 / 3) < 0.01)).toBe(true);
    const tied = t.notes.filter((x) => x.ids.length > 1);
    expect(tied.length).toBeGreaterThan(0); // 붙임줄은 한 번만 울린다
    expect(tied[0].dur).toBeGreaterThan(tied[0].src.dur);
  });
  test("1·2번 끝, 박자와 빠르기 변화", () => {
    const seq = t.visits.map((v) => s.measures[v.measure].endings[0] ?? 0).filter(Boolean);
    expect(seq).toEqual([1, 2]);
    const tempos = s.measures.map((x) => x.tempo);
    expect(tempos[0]).toBe(90);
    expect(tempos.at(-1)).toBe(72);
    expect(t.sec).toBeCloseTo(t.toSec(t.beats), 6);
    expect(t.toBeat(t.toSec(7.3))).toBeCloseTo(7.3, 6);
    expect(s.measures.some((x) => x.beats === 3)).toBe(true);
  });
  test("못갖춘마디의 첫 박은 강박이 아니다", () => {
    expect(t.pulses[0].accent).toBe(0);
    expect(t.pulses[1].accent).toBe(2);
  });
});

describe("반복 풀기", () => {
  test("시작 표시 없는 반복과 끝맺음", () => {
    expect(order([{}, { backward: true }, {}])).toEqual([0, 1, 0, 1, 2]);
    expect(order([{}, { endings: [1], lastEnding: 2, backward: true }, { endings: [2], lastEnding: 2 }, {}])).toEqual([0, 1, 0, 2, 3]);
  });
  test("일부 구간만 고르면 짝이 없는 반복은 따르지 않고 마지막 끝맺음을 고른다", () => {
    const l: Partial<Measure>[] = [{ forward: true }, {}, { endings: [1], lastEnding: 2, backward: true }, { endings: [2], lastEnding: 2 }, {}];
    expect(order(l, 1, 4)).toEqual([1, 3, 4]);
    expect(order(l, 1, 2)).toEqual([1, 2]);
    expect(order(l, 0, 3)).toEqual([0, 1, 2, 0, 1, 3]);
  });
  test("D.C. al Fine, D.S. al Coda", () => {
    expect(order([{}, { marks: new Set(["fine"]) }, { marks: new Set(["dacapo"]) }])).toEqual([0, 1, 2, 0, 1]);
    expect(order([{}, { marks: new Set(["segno"]) }, { marks: new Set(["tocoda"]) }, { marks: new Set(["dalsegno"]) }, { marks: new Set(["coda"]) }])).toEqual([0, 1, 2, 3, 1, 2, 4]);
  });
});

describe("인식 점검", () => {
  test("박이 모자라거나 남는 마디, 한 옥타브 튄 음을 알린다", () => {
    const s = readScore(xml([n("C4", 16), n("C4", 8), n("C4", 20), n("D6", 16), n("C4", 16)]));
    expect(s.issues.map((i) => [i.measure, i.kind])).toEqual([[2, "long"], [1, "short"], [3, "octave"], [4, "octave"]].sort((a, b) => (a[1] === "octave" ? 1 : 0) - (b[1] === "octave" ? 1 : 0) || (a[0] as number) - (b[0] as number)));
  });
  test("깨진 파일은 이유를 알린다", () => { expect(() => readScore("<html/>")).toThrow("악보 파일을 읽지 못했습니다."); });
});

describe("음 이름과 율명", () => {
  test("황종 기준을 바꾸면 실음도 바뀐다", () => {
    expect(noteName(yulMidi(0, 0))).toBe("E♭4");
    expect(noteName(yulMidi(5, 0))).toBe("A♭4");
    expect(noteName(yulMidi(0, 0, 60))).toBe("C4");
    expect(yulOf(75)).toEqual({ i: 0, oct: 1 });
    expect(yulName(0, 1)).toBe("청황");
    expect(yulName(5, -1)).toBe("탁중");
    expect(parseYul("청황")).toEqual({ i: 0, oct: 1 });
    expect(parseYul("중")).toEqual({ i: 5, oct: 0 });
    expect(parseYul("배탁임")).toEqual({ i: 7, oct: -2 });
    expect(parseYul("林")).toEqual({ i: 7, oct: 0 });
    expect(parseYul("덩")).toBeNull();
  });
  test("센트와 계이름", () => {
    expect(cents(midiHz(69) * 2 ** (10 / 1200), 440)).toBeCloseTo(10);
    expect(hzMidi(442, 442)).toBe(69);
    expect(solfege(70, -2)).toBe("도");
    expect(solfege(65, -2)).toBe("솔");
    expect(solfege(67, 1)).toBe("도");
  });
});
