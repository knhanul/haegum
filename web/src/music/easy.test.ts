// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { arrange, profiles, specFor } from "./arrange";
import { easyPlan, gradeNames, ruleFor, type Grade } from "./easy";
import { noteName } from "./names";
import { readScore } from "./model";

type N = [string, number, string?];
const type: Record<number, string> = { 1: "16th", 2: "eighth", 4: "quarter", 8: "half", 16: "whole" };
const note = ([p, d, head = ""]: N, i: number) => { const m = /^([A-G])([b#]?)(\d)$/.exec(p); return `<note id="n${i}">${head}${m ? `<pitch><step>${m[1]}</step>${m[2] ? `<alter>${m[2] === "b" ? -1 : 1}</alter>` : ""}<octave>${m[3]}</octave></pitch>` : "<rest/>"}${head === "<grace/>" ? "" : `<duration>${d}</duration>`}<type>${type[d]}</type></note>`; };
const make = (bars: N[][], fifths = 0) => { let i = 0; return `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P0"><part-name>선율</part-name></score-part></part-list><part id="P0">${bars.map((b, k) => `<measure number="${k + 1}" id="m${k}">${k ? "" : `<attributes><divisions>4</divisions><key><fifths>${fifths}</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`}${b.map((n) => note(n, i++)).join("")}</measure>`).join("")}</part></score-partwise>`; };
const go = (xml: string, id: string, grade: Grade, off: string[] = []) => { const s = readScore(xml), p = profiles.find((x) => x.id === id)!, r = ruleFor(p, grade), plan = easyPlan(xml, s, 0, p, r, off, (m) => String(m + 1), noteName), spec = { ...specFor(p, 0, [], s), ...plan.spec }, out = arrange(xml, spec), a = readScore(out.xml); return { ...plan, spec, rule: r, a, midis: a.notes.filter((n) => n.midi !== null).map((n) => n.midi!), sums: a.measures.map((m) => Math.max(...a.notes.filter((n) => n.measure === m.index).map((n) => n.at + n.dur))) }; };
const song: N[][] = [[["Eb5", 4], ["F5", 4], ["G5", 4], ["Ab5", 4]], [["Bb5", 2], ["Ab5", 1], ["G5", 1], ["G5", 1, "<grace/>"], ["F5", 4], ["Eb5", 8]], [["Bb4", 8], ["R", 8]], [["Eb6", 8], ["C5", 8]]];

describe("쉬운 편곡", () => {
  it("모든 악기와 수준에서 규칙 음역에 들고 마디 길이가 그대로다", () => {
    for (const p of profiles) for (const g of Object.keys(gradeNames) as Grade[]) {
      const r = go(make(song, -3), p.id, g);
      expect(r.left, `${p.id} ${g}`).toEqual([]);
      for (const m of r.midis) { expect(m, `${p.id} ${g}`).toBeGreaterThanOrEqual(r.rule.range[0]); expect(m, `${p.id} ${g}`).toBeLessThanOrEqual(r.rule.range[1]); }
      expect(r.sums, `${p.id} ${g}`).toEqual([4, 4, 4, 4]);
      if (r.rule.keys.length) expect(r.rule.keys, `${p.id} ${g}`).toContain(r.a.measures[0].fifths - Math.round(shift(p.write)));
    }
  });
  it("첼로 입문은 라장조나 사장조로 옮기고 꾸밈음과 빠른 음을 줄이며, 모두 이유가 있다", () => {
    const r = go(make(song, -3), "cello", "first");
    expect(r.changes.map((c) => c.kind)).toEqual(expect.arrayContaining(["key", "octave", "fast"]));
    expect(r.changes.every((c) => c.text && c.why)).toBe(true);
    expect(r.a.notes.filter((n) => n.grace)).toHaveLength(0);
    expect(r.a.notes.filter((n) => n.measure === 1)).toHaveLength(4);
  });
  it("되돌린 것은 원래대로 남고 목록에는 되돌렸다고 남는다", () => {
    const r = go(make(song, -3), "cello", "first", ["ease:1", "key"]);
    expect(r.a.notes.filter((n) => n.measure === 1)).toHaveLength(6);
    expect(r.a.measures[0].fifths).toBe(-3);
    expect(r.changes.filter((c) => c.undone).map((c) => c.id).sort()).toEqual(["ease:1", "key"]);
  });
  it("이미 쉬운 곡은 바꾸지 않는다", () => {
    const r = go(make([[["G3", 4], ["A3", 4], ["B3", 8]], [["D3", 16]]], 1), "cello", "first");
    expect(r.changes).toEqual([]);
    expect(r.midis).toEqual([55, 57, 59, 50]);
  });
  it("확인하지 못한 규칙은 그렇게 적는다", () => {
    for (const p of profiles) for (const g of Object.keys(gradeNames) as Grade[]) for (const s of Object.values(ruleFor(p, g).src)) if (s.sure) expect(s.url, p.id).toMatch(/^https:/); else expect(s.url).toBeUndefined();
    expect(ruleFor(profiles[1], "first", { cello: { first: { range: [40, 60] } } }).range).toEqual([40, 60]);
  });
});
/** 적은 음이 소리보다 높은 만큼 조표도 옮겨 적힌다 */
function shift(write: number) { let v = 7 * write; while (v > 6) v -= 12; while (v < -6) v += 12; return v; }
