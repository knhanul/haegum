// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { arrange, bestOctave, fret, partOnly, profiles, specFor, transposeAll } from "./arrange";
import { readScore, toMidi } from "./model";

const note = (p: string, d: number, type: string, extra = "", tail = "") => { const m = /^([A-G])([b#]?)(\d)$/.exec(p)!; return `<note>${extra}<pitch><step>${m[1]}</step>${m[2] ? `<alter>${m[2] === "b" ? -1 : 1}</alter>` : ""}<octave>${m[3]}</octave></pitch><duration>${d}</duration><type>${type}</type>${tail}</note>`; };
const lyr = (n: number, t: string) => `<lyric number="${n}"><text>${t}</text></lyric>`;
let seq = 0;
/** 선율은 둘째 파트에 있다. 첫 파트가 연습 파트라고 넘겨짚지 않는지 보려고 일부러 그렇게 두었다 */
const src = `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part><score-part id="P2"><part-name>Haegum</part-name></score-part></part-list>
<part id="P1"><measure number="1" id="m1"><attributes><divisions>4</divisions><key><fifths>-2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>F</sign><line>4</line></clef></attributes><direction><sound tempo="72"/></direction><harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind>major</kind></harmony>${note("Bb2", 16, "whole")}</measure><measure number="2">${note("F3", 16, "whole")}</measure></part>
<part id="P2"><measure number="1"><attributes><divisions>4</divisions><key><fifths>-2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
${note("Bb4", 4, "quarter", "", lyr(1, "1") + lyr(2, "사"))}${note("C5", 1, "16th", "", lyr(1, "2"))}${note("D5", 1, "16th")}${note("Eb5", 1, "16th")}${note("F5", 1, "16th")}${note("G5", 8, "half")}</measure><measure number="2">${note("B3", 8, "half")}${note("A5", 8, "half")}</measure></part></score-partwise>`.replace(/<note>/g, () => `<note id="n${seq++}">`);
const pf = (id: string) => profiles.find((p) => p.id === id)!;
const midis = (xml: string, part = 0) => readScore(xml).notes.filter((n) => n.part === part && n.midi !== null).map((n) => n.midi!);

describe("편곡", () => {
  const s = readScore(src), melody = midis(src, 1), piano = midis(src, 0);
  it("첼로판은 선율만 한 옥타브 내리고 조와 반주는 그대로 둔다", () => {
    const spec = specFor(pf("cello"), 1, [0], s), r = arrange(src, { ...spec, dropLines: ["lyric:1"] }), t = readScore(r.xml);
    expect(spec.sound).toBe(-12);
    expect(midis(r.xml, 0)).toEqual(melody.map((m) => m - 12));
    expect(midis(r.xml, 1)).toEqual(piano);
    expect(t.measures[0].fifths).toBe(-2);
    expect(t.measures[0].tempo).toBe(72);
    expect(t.parts.map((p) => p.name)).toEqual(["첼로", "Piano"]);
    expect(r.xml).toMatch(/<sign>F<\/sign><line>4<\/line>/);
    expect(t.notes.find((n) => n.part === 0)!.lyric).toBe("사"); // 운지 줄만 빠지고 노랫말은 남는다
    expect(readScore(src).notes.length).toBe(s.notes.length);
  });
  it("반음 이조는 반주와 코드 이름도 함께 옮긴다. 끄면 선율만 옮긴다", () => {
    const base = specFor(pf("haegum"), 1, [0], s), all = arrange(src, { ...base, key: 2 }), only = arrange(src, { ...base, key: 2, moveAll: false });
    expect(midis(all.xml, 1)).toEqual(piano.map((m) => m + 2));
    expect(all.xml).toContain("<root-step>C</root-step>");
    expect(readScore(all.xml).measures[0].fifths).toBe(0);
    expect(midis(only.xml, 0)).toEqual(melody.map((m) => m + 2));
    expect(midis(only.xml, 1)).toEqual(piano);
  });
  it("음색, 음자리표, 이조 표기는 실제 소리를 바꾸지 않는다", () => {
    const base = { ...specFor(pf("haegum"), 1, [0], s), sound: 0 };
    for (const o of [{ program: 42 }, { clef: "F" as const }, { write: 9 }, { write: 14 }, { write: -12 }]) expect(midis(arrange(src, { ...base, ...o }).xml, 0)).toEqual(melody);
    const sax = arrange(src, { ...base, write: 9 });
    expect(toMidi(readScore(sax.xml).notes.find((n) => n.part === 0)!.pitch!)).toBe(melody[0] + 9);
  });
  it("음역을 벗어난 마디와 새로 생긴 부딪힘을 알린다", () => {
    const r = arrange(src, { ...specFor(pf("flute"), 1, [0], s), sound: 0 });
    expect(r.warns.filter((w) => w.kind === "range").map((w) => w.measure)).toEqual([1]);
    const low = arrange(src, { ...specFor(pf("cello"), 1, [0], s), sound: -36 });
    expect(low.warns.some((w) => w.kind === "below")).toBe(true);
  });
  it("새로 쓴 성부와 옮긴 성부를 구분하고, 같은 박에 조 안의 음을 둔다", () => {
    const r = arrange(src, { ...specFor(pf("haegum"), 1, [0], s), add: ["third", "bass"] });
    expect(r.made.map((m) => m.how)).toEqual(["move", "new", "new"]);
    expect(midis(r.xml, 1).slice(0, 2)).toEqual([67, 69]);
    expect(midis(r.xml, 2)[0] % 12).toBe(10);
    expect(new Set(readScore(r.xml).notes.map((n) => n.id)).size).toBe(readScore(r.xml).notes.length);
  });
  it("쉬운 판은 마디 길이를 지키며 빠른 음만 줄인다", () => {
    const r = readScore(arrange(src, { ...specFor(pf("haegum"), 1, [0], s), ease: "easy" }).xml);
    expect(r.measures[0].len).toBe(4);
    expect(r.issues.filter((i) => i.kind === "short" || i.kind === "long")).toEqual([]);
    expect(r.notes.filter((n) => n.part === 0 && n.measure === 0).map((n) => n.dur)).toEqual([1, 0.5, 0.5, 2]);
  });
  it("파트보, 옥타브 고르기, 타브", () => {
    expect(readScore(partOnly(src, 1)).parts.length).toBe(1);
    expect(readScore(partOnly(src, 1)).measures[0].tempo).toBe(72);
    expect(bestOctave([60, 72, 81], pf("cello"))).toBe(-12);
    expect(fret(64)).toEqual([1, 0]);
    expect(midis(transposeAll(src, 3), 1)).toEqual(melody.map((m) => m + 3));
  });
});
