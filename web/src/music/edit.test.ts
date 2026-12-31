import { transposeAll as transpose } from "./arrange";
// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import fixture from "../../../e2e/fixtures/practice.musicxml?raw";
import { Editor, reanchor, spell, withMarks } from "./edit";
import { readScore, toMidi } from "./model";
import { buildTimeline } from "./timeline";
import { midiToXml } from "./midi";
import { fromScore, formatCell, jeongganTimeline, newJeonggan, parseCell, toStaff } from "./jeonggan";
import { jangdanPhases, jangdans, sobak, type JangdanPlay } from "./jangdan";
import { defaultSetup, fingerings, scales, sequence, suggest } from "./haegum";
import { yulMidi } from "./names";

// 서버가 가져올 때 붙이는 것과 같은 id
const withIds = (x: string) => { let n = 0, m = 0; return x.replace(/<!DOCTYPE[^>]*>/, "").replace(/<note>/g, () => `<note id="n${n++}">`).replace(/<measure /g, () => `<measure id="m${m++}" `); };
const src = withIds(fixture);
const at = (e: Editor, m: number, i: number) => e.score.notes.filter((n) => n.part === 0 && n.measure === m)[i];

describe("악보 교정", () => {
  test("높이를 고치면 임시표가 따라 붙고, 되돌리면 원래 글과 같다", () => {
    const e = new Editor(src), before = e.xml, n = at(e, 1, 0);
    e.alter(n.id, 0); // B♭ 을 제자리표로
    expect(at(e, 1, 0).midi).toBe(71);
    expect(at(e, 1, 0).el.querySelector("accidental")!.textContent).toBe("natural");
    e.step(n.id, 1);
    expect(at(e, 1, 0).pitch).toEqual({ step: "C", alter: 0, octave: 5 });
    e.undo(); e.undo();
    expect(e.xml).toBe(before);
    e.redo();
    expect(at(e, 1, 0).midi).toBe(71);
  });
  test("길이, 삽입, 삭제가 박 합계 점검에 나타난다", () => {
    const e = new Editor(src);
    e.setLength(at(e, 1, 2).id, "half");
    expect(e.score.issues.find((i) => i.measure === 1)?.kind).toBe("long");
    e.undo();
    e.remove(at(e, 2, 0).id); // 셋잇단 하나를 지움
    expect(e.score.issues.find((i) => i.measure === 2)?.kind).toBe("short");
    const id = e.insert({ measure: 2, part: 0 }, { step: "E", alter: -1, octave: 5 }, "eighth");
    e.setLength(id, "eighth", 0, true);
    expect(e.score.issues.filter((i) => i.measure === 2)).toEqual([]);
    expect(at(e, 2, 0).id).toBe(id);
  });
  test("분할 단위로 적을 수 없는 짧은 음을 넣어도 다른 음의 길이는 그대로다", () => {
    const e = new Editor(src), dur = buildTimeline(e.score).sec;
    e.insert(at(e, 1, 0).id, null, "32nd", 1);
    e.remove(at(e, 1, 1).id);
    expect(buildTimeline(e.score).sec).toBeCloseTo(dur, 6);
  });
  test("붙임줄을 걸고 풀며, 높이가 다르면 이유를 알린다", () => {
    const e = new Editor(src), tied = e.score.notes.find((n) => n.tieStart && n.part === 0)!, count = buildTimeline(e.score).notes.length;
    e.toggleTie(tied.id);
    expect(e.score.notes.some((n) => n.part === 0 && n.tieStart)).toBe(false);
    expect(buildTimeline(e.score).notes.length).toBeGreaterThan(count);
    e.toggleTie(tied.id);
    expect(buildTimeline(e.score).notes.length).toBeGreaterThanOrEqual(count);
    expect(() => e.toggleTie(at(e, 1, 0).id)).toThrow("같은 높이");
    expect(e.canUndo).toBe(true);
  });
  test("박자, 조표, 빠르기, 반복, 마디 추가와 삭제", () => {
    const e = new Editor(src), n = e.score.measures.length;
    e.setTempo(1, 66); expect(e.score.measures[2].tempo).toBe(66);
    e.setRepeat(6, "right", true); expect(e.score.measures[6].backward).toBe(true);
    e.setRepeat(6, "right", false); expect(e.score.measures[6].backward).toBe(false);
    e.insertMeasure(2); expect(e.score.measures.length).toBe(n + 1); expect(e.score.measures[3].len).toBe(4);
    e.removeMeasure(0); expect(e.score.measures[0].fifths).toBe(-2); expect(e.score.measures[0].beats).toBe(4);
    e.setKey(0, 1); expect(e.score.measures[0].fifths).toBe(1);
    e.setTime(0, 6, 8); expect(e.score.measures[0].nominal).toBe(3);
  });
  test("내보낸 파일을 다시 읽으면 같은 음악이고 표시도 남는다", () => {
    const e = new Editor(src), n = at(e, 1, 1);
    const out = withMarks(e.xml, [{ kind: "finger", note: n.id, m: 1, b: 1.5, value: "2" }, { kind: "bow", note: n.id, m: 1, b: 1.5, value: "pull" }, { kind: "string", note: n.id, m: 1, b: 1.5, value: "in" }, { kind: "memo", note: n.id, m: 1, b: 1.5, value: "활 길게" }]);
    const s = readScore(out), a = buildTimeline(s).notes, b = buildTimeline(e.score).notes;
    expect(a.map((x) => [x.midi, x.start, x.dur])).toEqual(b.map((x) => [x.midi, x.start, x.dur]));
    expect(s.notes.find((x) => x.id === n.id)).toMatchObject({ finger: "2", bow: "pull", string: "in" });
    expect(out).toContain("활 길게");
  });
  test("조옮김은 모든 음을 같은 만큼 옮기고 0 이면 원본 그대로다", () => {
    expect(transpose(src, 0)).toBe(src);
    for (const k of [-5, -2, -1, 1, 2, 3, 7]) {
      const a = readScore(src).notes, b = readScore(transpose(src, k)).notes;
      expect(b.map((n) => (n.midi === null ? null : n.midi - k))).toEqual(a.map((n) => n.midi));
      expect(b.map((n) => n.id)).toEqual(a.map((n) => n.id));
    }
    expect(readScore(transpose(src, 2)).measures[0].fifths).toBe(0);
  });
  test("표시 옮기기: 같은 자리 같은 음만 잇고 나머지는 검토로", () => {
    const a = readScore(src), n = a.notes[3], b = readScore(src.replaceAll('id="n', 'id="z'));
    expect(reanchor(a, b, { m: n.measure, b: n.at, note: n.id })).toMatchObject({ note: "z3" });
    const e = new Editor(src); e.octave(n.id, 1);
    expect(reanchor(a, e.score, { m: n.measure, b: n.at, note: n.id })).toBeNull();
  });
  test("조표에 맞는 이름을 고른다", () => {
    expect(spell(70, -2)).toEqual({ step: "B", alter: -1, octave: 4 });
    expect(spell(66, 2)).toEqual({ step: "F", alter: 1, octave: 4 });
    expect(spell(71, -2)).toEqual({ step: "B", alter: 0, octave: 4 });
    for (let m = 48; m < 90; m++) for (let f = -6; f <= 6; f++) expect(toMidi(spell(m, f))).toBe(m);
  });
});

describe("MIDI 가져오기", () => {
  test("시작 때, 길이, 높이, 박자를 살린다", () => {
    const track = [0, 0xff, 0x51, 3, 0x0a, 0x2c, 0x2a, 0, 0xff, 0x58, 4, 3, 2, 24, 8, 0, 0x90, 60, 80, 96, 60, 0, 0, 62, 80, 48, 62, 0, 48, 64, 80, 0x81, 0x40, 64, 0, 0, 0xff, 0x2f, 0];
    const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length, ...track]);
    const s = readScore(midiToXml(bytes.buffer, "시험")), t = buildTimeline(s);
    expect(t.notes.map((n) => [n.midi, n.start, n.dur])).toEqual([[60, 0, 1], [62, 1, 0.5], [64, 2, 2]]); // 마디를 넘는 음은 붙임줄로 이어짐
    expect(s.measures[0].beats).toBe(3);
    expect(Math.round(s.measures[0].tempo)).toBe(90);
    expect(s.issues).toEqual([]);
  });
  test("엉뚱한 파일은 거절한다", () => { expect(() => midiToXml(new ArrayBuffer(40), "")).toThrow("읽지 못했습니다"); });
});

describe("정간보", () => {
  test("한 정간의 나눔과 옥타브, 이어짐, 쉼을 읽고 같은 글로 적는다", () => {
    for (const t of ["황", "청황 태/중", "탁임/-/황", "△", "황~"]) expect(formatCell(parseCell(t) as never)).toBe(t);
    expect(formatCell(parseCell("") as never)).toBe("");
    expect(parseCell("도")).toContain("율명으로 읽지 못했습니다");
  });
  test("한 정간 한 박으로 소리 나고 이어짐은 앞 음을 늘인다", () => {
    const j = { ...newJeonggan("시험", 6, 2), bpm: 60 };
    ["황", "", "태 중", "임/-/남", "△", "청황"].forEach((t, i) => { j.columns[0].cells[i] = parseCell(t) as never; });
    const t = jeongganTimeline(j);
    expect(t.notes.map((n) => [n.midi, +n.sec.toFixed(3), +n.durSec.toFixed(3)])).toEqual([[63, 0, 2], [65, 2, 0.5], [68, 2.5, 0.5], [70, 3, 0.667], [72, 3.667, 0.333], [75, 5, 7]]);
    expect(t.sec).toBe(12);
    const s = readScore(toStaff(j));
    expect(s.issues).toEqual([]);
    expect(buildTimeline(s).notes.map((n) => n.midi)).toEqual(t.notes.map((n) => n.midi));
  });
  test("오선보를 정간보로 옮겨도 음과 시각이 같다", () => {
    const s = readScore(src), r = fromScore(s, 4), a = buildTimeline(s).notes.filter((n) => n.part === 0), b = jeongganTimeline(r.doc).notes;
    expect(b.map((n) => n.midi)).toEqual(a.map((n) => n.midi));
    expect(b.map((n) => +(n.start - 3).toFixed(2))).toEqual(a.map((n) => +n.start.toFixed(2)));
    expect(r.loose).toEqual([]);
    expect(b[0].midi).toBe(yulMidi(r.doc.columns[0].cells[3][0][0].i!, r.doc.columns[0].cells[3][0][0].o!));
  });
});

describe("장단", () => {
  const opt = (o: Partial<JangdanPlay> = {}): JangdanPlay => ({ bpm: 60, mute: "none", every: 0, random: 0, click: false, bars: 4, seed: 3, ...o });
  test("모든 장단은 치는 자리가 장단 안에 있고 출처가 있다", () => {
    for (const j of jangdans) { expect(j.strokes.every((x) => x.hit && x.at >= 0 && x.at < sobak(j))).toBe(true); expect(j.source.length).toBeGreaterThan(0); }
    expect(sobak(jangdans.find((j) => j.id === "gutgeori")!)).toBe(12);
    expect(sobak(jangdans.find((j) => j.id === "eotmori")!)).toBe(10);
  });
  test("빈 장단에도 길이는 그대로이고 북편만, 채편만 들을 수 있다", () => {
    const j = jangdans.find((x) => x.id === "jajinmori")!;
    const list = [...jangdanPhases(j, () => opt({ every: 4 }))];
    expect(list.map((p) => p.evs.length > 0)).toEqual([true, true, true, false]);
    expect(new Set(list.map((p) => p.dur))).toEqual(new Set([4]));
    expect([...jangdanPhases(j, () => opt({ bars: 1, mute: "left" }))][0].evs.map((e) => e.hit)).toEqual(["덕", "덕"]);
    expect([...jangdanPhases(j, () => opt({ bars: 1, mute: "right" }))][0].evs.map((e) => e.hit)).toEqual(["쿵", "쿵", "쿵", "쿵"]);
  });
});

describe("해금 운지", () => {
  test("개방현과 대체 운지", () => {
    expect(fingerings(56, defaultSetup)[0]).toMatchObject({ string: "in", finger: 0 });
    expect(fingerings(63, defaultSetup)).toEqual(expect.arrayContaining([expect.objectContaining({ string: "out", finger: 0 }), expect.objectContaining({ string: "in", finger: 2 })]));
    expect(fingerings(70, defaultSetup).length).toBeGreaterThan(2);
    for (let m = 61; m < 87; m++) expect(fingerings(m, defaultSetup).length).toBeGreaterThan(0);
    expect(suggest([68, 70, 72], defaultSetup).map((f) => f!.position)).toEqual(["p5", "p5", "p5"]);
  });
  test("음계 순서와 취약한 음", () => {
    const major = scales[0].steps;
    expect(sequence(70, major, 1, "both").length).toBe(15);
    let k = 0;
    const list = sequence(70, major, 1, "weak", { 74: 1 }, () => ((k += 0.37) % 1));
    expect(list.filter((m) => m === 74).length).toBeGreaterThan(2);
    expect(list.every((m, i) => m !== list[i - 1])).toBe(true);
  });
});
