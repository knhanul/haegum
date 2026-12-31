// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { arrange, profiles, specFor, type Profile, type Spec } from "./arrange";
import { spots, takeAll, type Hint } from "./hints";
import { readScore } from "./model";

type N = [string, number, string?]; // 음, 16분음표 수, 덧붙일 것
const type: Record<number, string> = { 1: "16th", 2: "eighth", 4: "quarter", 8: "half", 16: "whole" };
let seq = 0;
const note = ([p, d, tail = ""]: N) => { const m = /^([A-G])([b#]?)(\d)$/.exec(p); return `<note id="n${seq++}">${m ? `<pitch><step>${m[1]}</step>${m[2] ? `<alter>${m[2] === "b" ? -1 : 1}</alter>` : ""}<octave>${m[3]}</octave></pitch>` : "<rest/>"}<duration>${d}</duration><type>${type[d]}</type>${tail}</note>`; };
const head = `<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="60"/></direction>`;
const part = (id: string, bars: N[][]) => `<part id="${id}">${bars.map((b, i) => `<measure number="${i + 1}" id="${id}m${i}">${i ? "" : head}${b.map(note).join("")}</measure>`).join("")}</part>`;
const doc = (...ps: [string, N[][]][]) => `<?xml version="1.0"?><score-partwise version="3.1"><part-list>${ps.map(([n], i) => `<score-part id="P${i}"><part-name>${n}</part-name></score-part>`).join("")}</part-list>${ps.map(([, b], i) => part(`P${i}`, b)).join("")}</score-partwise>`;
const pf = (id: string) => profiles.find((p) => p.id === id)!;
const midis = (xml: string, p = 0) => readScore(xml).notes.filter((n) => n.part === p && n.midi !== null).map((n) => n.midi!);
const sums = (xml: string) => { const s = readScore(xml); return s.parts.map((_, p) => s.measures.map((m) => Math.round(Math.max(0, ...s.notes.filter((n) => n.part === p && n.measure === m.index).map((n) => n.at + n.dur)) * 100) / 100)); };
const run = (xml: string, id: string | Profile, o: Partial<Spec> = {}, parts: number[] = []) => { const p = typeof id === "string" ? pf(id) : id; return arrange(xml, { ...specFor(p, 0, parts, readScore(xml)), ...o }); };
const scale: N[][] = [[["C4", 4], ["D4", 4], ["E4", 4], ["F4", 4]], [["G4", 4], ["A4", 4], ["B4", 4], ["C5", 4]], [["C5", 8], ["G4", 8]], [["C4", 16]]];

describe("현악기 후보", () => {
  const src = doc(["선율", scale]);
  it("짚는 자리는 줄과 손가락에서 실제 음이 나온다", () => {
    for (const [strings, hand] of [[[55, 62, 69, 76], "narrow"], [[36, 43, 50, 57], "wide"]] as const) for (let m = strings[0]; m < strings[0] + 30; m++) for (const x of spots(m, { strings: [...strings], hand })) { expect(strings[x.s]).toBeLessThanOrEqual(m); if (x.f === 0) expect(strings[x.s]).toBe(m); }
  });
  it("바이올린 다장조 음계는 첫 포지션으로 짚고, 넣은 것만 적는다", () => {
    const r = run(src, "violin"), f = r.hints.filter((h) => h.kind === "finger");
    expect(f.map((h) => h.mark).slice(0, 8).join("")).toMatch(/^3[04]123[04]12$/);
    expect(r.xml).not.toMatch(/fingering|down-bow|up-bow/);
    const one = run(src, "violin", { picks: { [f[0].id]: f[0].value } });
    expect(one.xml.match(/<fingering/g)).toHaveLength(1);
    expect(midis(one.xml)).toEqual(midis(r.xml));
  });
  it("활은 첫 박에 내림활이 오게 세고, 묶음을 넣으면 다시 센다", () => {
    const odd = doc(["선율", [[["C4", 4], ["D4", 2], ["E4", 2], ["F4", 8], ["G4", 2]].slice(0, 4) as N[], ...scale.slice(1)]]), r = run(odd, "cello"), bow = (l: Hint[]) => l.filter((h) => h.kind === "bow");
    expect(bow(r.hints)[0].value).toBe("down");
    const three = doc(["선율", [[["C4", 4], ["D4", 2], ["E4", 2], ["F4", 4], ["G4", 4]], [["C4", 8], ["C4", 8]], [["C4", 16]]]]), t = run(three, "cello"), all = takeAll(t.again, {}, () => true), done = run(three, "cello", { picks: all });
    expect(t.hints.some((h) => h.kind === "slur")).toBe(true);
    expect(bow(done.hints).filter((h) => h.measure === 1)[0].value).toBe("down");
    expect(done.xml).toMatch(/<slur[^>]*type="start"/);
    expect(done.xml).toMatch(/<down-bow/);
  });
  it("음높이가 바뀌어 짚을 수 없는 운지는 적지 않는다", () => {
    const r = run(src, "violin"), h = r.hints.find((x) => x.kind === "finger")!;
    expect(run(src, "violin", { key: 5, picks: { [h.id]: "3.4.20" } }).xml).not.toMatch(/<fingering/);
  });
});

describe("숨", () => {
  it("한 숨 길이를 넘지 않게 나누고, 넣은 것만 숨표로 적는다", () => {
    const src = doc(["선율", [...scale, ...scale]]), r = run(src, "flute", { breath: 9 });
    expect(r.hints.length).toBeGreaterThan(2);
    expect(r.hints.every((h) => Number(/^([\d.]+)초/.exec(h.why)![1]) <= 9)).toBe(true);
    expect(r.xml).not.toMatch(/breath-mark/);
    expect(run(src, "flute", { breath: 9, picks: { [r.hints[0].id]: "1" } }).xml.match(/breath-mark/g)).toHaveLength(1);
    expect(run(src, "flute", { breath: 9, picks: { [r.hints[0].id]: "" } }).hints.some((h) => h.id === r.hints[0].id)).toBe(false);
  });
});

describe("피아노 양손", () => {
  const src = doc(["선율", scale], ["반주", [[["C3", 16]], [["G2", 16]], [["C3", 8], ["E3", 8]], [["C3", 16]]]]);
  it("가락은 오른손, 반주는 왼손으로 큰보표를 만든다", () => {
    const r = run(src, "piano", {}, [1]), s = readScore(r.xml);
    expect(s.parts).toHaveLength(1);
    expect(r.xml).toMatch(/<staves>2<\/staves>/);
    expect(s.notes.filter((n) => n.staff === 2 && n.midi !== null).map((n) => n.midi)).toEqual([48, 43, 48, 52, 48]);
    expect(midis(r.xml).length).toBe(midis(src).length + 5);
    expect(sums(r.xml)[0]).toEqual([4, 4, 4, 4]);
  });
  it("한 파트를 높이로 나누고, 고친 음은 그 손에 둔다", () => {
    const r = run(src, "piano", { hands: { from: "self", part: 1, split: 64, grand: false, move: {} } }), id = r.near[0];
    expect(readScore(r.xml).parts.map((p) => p.name)).toEqual(["피아노 오른손", "피아노 왼손"]);
    expect(Math.min(...midis(r.xml, 0))).toBeGreaterThanOrEqual(64);
    expect(Math.max(...midis(r.xml, 1))).toBeLessThan(64);
    expect([...midis(r.xml, 0), ...midis(r.xml, 1)].sort()).toEqual(midis(src).sort());
    expect(sums(r.xml)).toEqual([[4, 4, 4, 4], [4, 4, 4, 4]]);
    const was = readScore(r.xml).notes.find((n) => n.id === id)!.part, moved = run(src, "piano", { hands: { from: "self", part: 1, split: 64, grand: false, move: { [id]: was ? "R" : "L" } } });
    expect(readScore(moved.xml).notes.find((n) => n.id === id)!.part).toBe(was ? 0 : 1);
  });
});

describe("가져온 성부와 빈 성부", () => {
  it("박 단위와 길이가 달라도 마디를 맞추고, 어디서 왔는지 밝힌다", () => {
    const src = doc(["선율", scale], ["반주", scale]), other = doc(["둘째", [[["E4", 8], ["G4", 8]], [["B4", 16]]]]).replaceAll("<divisions>4</divisions>", "<divisions>4</divisions>");
    const r = run(src, "cello", { given: [{ id: "a", name: "둘째 첼로", from: { xml: other, part: 0, title: "내 악보" }, program: 42, clef: "F" }, { id: "b", name: "빈 줄", program: 42, clef: "F" }] }, [1]), s = readScore(r.xml);
    expect(s.parts.map((p) => p.name)).toEqual(["첼로", "둘째 첼로", "빈 줄", "반주"]);
    expect(r.made.map((m) => m.how)).toEqual(["move", "given", "blank"]);
    expect(midis(r.xml, 1)).toEqual([64, 67, 71]);
    expect(midis(r.xml, 2)).toEqual([]);
    expect(r.warns.some((w) => w.kind === "given")).toBe(true);
    { const ids = s.notes.map((n) => n.id).filter(Boolean); expect(new Set(ids).size).toBe(ids.length); }
  });
});

describe("쉬운 판과 새 악기", () => {
  const src = doc(["선율", [[["C4", 1], ["D4", 1], ["E4", 1], ["F4", 1], ["G4", 4], ["C4", 8]], [["C4", 1], ["D4", 1], ["E4", 1], ["F4", 1], ["G4", 4], ["C4", 8]]]]);
  it("줄인 마디를 알려 주고, 고른 마디는 원래대로 둔다", () => {
    const r = run(src, "recorder", { ease: "easy" });
    expect(r.eased).toEqual([0, 1]);
    const k = run(src, "recorder", { ease: "easy", keepBars: [1] });
    expect(k.eased).toEqual([0]);
    expect(readScore(k.xml).notes.filter((n) => n.measure === 1)).toHaveLength(6);
    expect(readScore(k.xml).notes.filter((n) => n.measure === 0).length).toBeLessThan(6);
  });
  it("네 줄 우쿨렐레도 자기 조율로 타브를 적는다", () => {
    const uke: Profile = { id: "own-u", name: "우쿨렐레", family: "fret", clef: "TAB", low: 60, high: 81, easy: [60, 72], write: 0, program: 24, strings: [60, 64, 67, 69], own: true };
    const r = run(src, uke, { sound: 0 });
    expect(r.xml).toMatch(/<staff-lines>4<\/staff-lines>/);
    expect([...r.xml.matchAll(/<string>(\d)<\/string>/g)].every((m) => Number(m[1]) <= 4)).toBe(true);
    expect(midis(r.xml)).toEqual(midis(src));
  });
  it("열한 악기 모두 실제 음과 마디 길이를 지킨다", () => {
    for (const p of profiles) { const s = specFor(p, 0, [], readScore(src)), r = arrange(src, s); expect(midis(r.xml).map((m) => m - s.sound), p.name).toEqual(midis(src)); expect(sums(r.xml)[0], p.name).toEqual([4, 4]); }
  });
});
