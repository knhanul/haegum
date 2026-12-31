import { keyAlter, kid, pulseOf, readScore, serialize, toMidi, type Note, type Pitch, type Score } from "./model";
import { all, attrsOf, barLens, fitPart, grandStaff, kids, make, notations, num, pickPart, putAttr, stavesOf } from "./bars";
import { spell, tidyAll } from "./edit";
import { hintsOf, writeHints, type Hint, type Picks, type Tuning } from "./hints";

/**
 * 편곡. 원본 문서에서 새 문서를 만들고 원본은 건드리지 않는다. 음표 id 가 그대로라 두 악보의 같은 음을 짝지을 수 있다.
 * 음색, 실제 소리 높이, 음자리표, 이조 표기는 서로 상관없는 네 가지 값이다. 하나를 바꿔도 나머지는 그대로다.
 */
export type Clef = "G" | "G8" | "F" | "C" | "T" | "TAB";
export const clefNames: Record<Clef, string> = { G: "높은음자리표", G8: "높은음자리표 (한 옥타브 아래)", F: "낮은음자리표", C: "가온음자리표", T: "테너음자리표", TAB: "기타 타브" };
/** 악기 갈래. 갈래에 따라 고를 수 있는 연주 후보가 다르다 */
export type Family = "haegum" | "bowed" | "wind" | "keys" | "voice" | "fret";
export const familyNames: Record<Family, string> = { bowed: "활로 켜는 악기", wind: "부는 악기", keys: "건반 악기", fret: "뜯는 악기", voice: "노래", haegum: "해금" };
// low, high 는 낼 수 있는 실제 소리 범위, easy 는 처음 배우는 동안의 범위. write 는 적힌 음이 소리보다 높은 반음 수.
// 모두 흔히 쓰는 값으로 잡은 출발점이고 화면에서 고친다. breath 는 한 숨에 부는 길이(초)
export interface Profile { id: string; name: string; family: Family; clef: Clef; low: number; high: number; easy: [number, number]; write: number; program: number; strings?: number[]; breath?: number; own?: boolean }
export const profiles: Profile[] = [
  { id: "haegum", name: "해금", family: "haegum", clef: "G", low: 56, high: 87, easy: [56, 75], write: 0, program: 110 },
  { id: "cello", name: "첼로", family: "bowed", clef: "F", low: 36, high: 69, easy: [36, 62], write: 0, program: 42, strings: [36, 43, 50, 57] },
  { id: "violin", name: "바이올린", family: "bowed", clef: "G", low: 55, high: 93, easy: [55, 83], write: 0, program: 40, strings: [55, 62, 69, 76] },
  { id: "viola", name: "비올라", family: "bowed", clef: "C", low: 48, high: 81, easy: [48, 76], write: 0, program: 41, strings: [48, 55, 62, 69] },
  { id: "flute", name: "플루트", family: "wind", clef: "G", low: 60, high: 93, easy: [62, 84], write: 0, program: 73, breath: 6 },
  { id: "recorder", name: "리코더 (소프라노)", family: "wind", clef: "G", low: 72, high: 98, easy: [72, 88], write: -12, program: 74, breath: 7 },
  { id: "altosax", name: "알토 색소폰", family: "wind", clef: "G", low: 49, high: 80, easy: [53, 75], write: 9, program: 65, breath: 7 },
  { id: "tenorsax", name: "테너 색소폰", family: "wind", clef: "G", low: 44, high: 75, easy: [48, 70], write: 14, program: 66, breath: 6 },
  { id: "piano", name: "피아노", family: "keys", clef: "G", low: 21, high: 108, easy: [48, 84], write: 0, program: 0 },
  { id: "voice", name: "노래", family: "voice", clef: "G", low: 55, high: 79, easy: [57, 74], write: 0, program: 52, breath: 6 },
  { id: "guitar", name: "기타 (타브)", family: "fret", clef: "TAB", low: 40, high: 83, easy: [40, 67], write: 12, program: 24, strings: [40, 45, 50, 55, 59, 64] },
];
export const allProfiles = (own: Record<string, Partial<Profile>> = {}): Profile[] => [...profiles.map((p) => ({ ...p, ...own[p.id] })), ...Object.values(own).filter((p): p is Profile => !!p.own && !!p.id && !!p.name && !!p.easy)];
/** 줄 악기의 조율과 손 간격. 가장 낮은 줄이 비올라보다 낮으면 첼로처럼 손가락 사이를 반음으로 본다 */
export const tuningOf = (p: Profile): Tuning | undefined => (!p.strings?.length || (p.family !== "bowed" && p.family !== "fret") ? undefined : { strings: p.strings, hand: p.family === "fret" ? "fret" : p.strings[0] < 46 ? "wide" : "narrow" });

export type Harmony = "third" | "sixth" | "octave" | "bass";
export const harmonyNames: Record<Harmony, string> = { third: "3도 아래 성부", sixth: "6도 아래 성부", octave: "한 옥타브 아래 성부", bass: "코드의 밑음 성부" };
export type Ease = "same" | "plain" | "easy";
export const easeNames: Record<Ease, string> = { same: "그대로", plain: "꾸밈음 빼기", easy: "빠른 음 줄이기" };
export interface Spec {
  profile: Profile; melody: number;
  key: number; moveAll: boolean; // 조옮김. moveAll 이면 반주와 코드도 함께 옮긴다
  sound: number; // 선율의 소리만 옮기는 반음 수. 첼로는 -12
  clef: Clef; write: number; program: number;
  parts: number[]; // 선율 말고 함께 남길 파트
  ease: Ease; add: Harmony[]; split: boolean; dropLines: string[]; // 지울 가사 줄. lyric:1 처럼
  keepBars: number[]; // 쉬운 판에서도 원래대로 둘 마디
  easy: boolean; // 초보 권장 범위로 살핀다
  solo?: boolean; // 겹친 음은 맨 위 음만 남긴다
  fold?: Record<string, number>; // 옥타브를 접는 음. 음표 id 와 반음 수
  lower: boolean; // 두 줄 악보에서 가락을 뽑을 때 아랫줄을 반주로 남긴다
  hands: Hands; given: Given[]; picks: Picks; breath: number;
}
/** 피아노 양손. self 는 가락 파트 안에서 나누고, back 은 반주 파트를 왼손에 둔다 */
export interface Hands { from: "none" | "self" | "back"; part: number; split: number; grand: boolean; move: Record<string, "L" | "R"> }
/** 사용자가 가져오거나 직접 적을 성부. xml 이 없으면 빈 성부다 */
export interface Given { id: string; name: string; from?: { xml: string; part: number; title: string; version?: string }; program: number; clef: "G" | "F" }
export interface Warn { measure: number; kind: "range" | "clash" | "below" | "hand" | "given"; text: string }
/** 파트가 어디서 왔는지. 원본에 없던 것은 그렇다고 밝힌다 */
export const howNames: Record<Made["how"], string> = { move: "원본 선율", extract: "원본에서 나눔", new: "새로 쓴 성부", given: "가져온 성부", blank: "직접 적을 성부" };
export interface Made { part: string; how: "move" | "extract" | "new" | "given" | "blank" }
export interface Arranged { xml: string; warns: Warn[]; made: Made[]; low: number | null; high: number | null; hints: Hint[]; again: (picks: Picks) => Hint[]; eased: number[]; near: string[] } // eased: 쉽게 바뀐 마디, near: 어느 손인지 확인할 음

export const specFor = (p: Profile, melody: number, parts: number[], s?: Score): Spec => {
  const notes = s?.notes.filter((n) => n.part === melody && n.midi !== null).map((n) => n.midi!) ?? [];
  return { profile: p, melody, key: 0, moveAll: true, sound: notes.length ? bestOctave(notes, p) : 0, clef: p.clef, write: p.write, program: p.program, parts, ease: "same", add: [], split: false, dropLines: [], keepBars: [], easy: false, lower: true, hands: { from: p.family === "keys" && parts.length ? "back" : "none", part: parts[0] ?? -1, split: 60, grand: true, move: {} }, given: [], picks: {}, breath: p.breath ?? 0 };
};
/** 조를 그대로 두고 옥타브만 옮겨, 악기의 편한 범위를 벗어나는 음이 가장 적은 자리를 고른다. 비기면 원래 높이에 가까운 쪽 */
export function bestOctave(midis: number[], p: Pick<Profile, "low" | "high" | "clef">): number {
  const out = (d: number) => midis.filter((m) => m + d < p.low || m + d > p.high).length;
  // 낮은 악기는 한 옥타브 아래에서 켜는 것이 기본이다
  return [0, -12, 12, -24, 24].map((d) => ({ d, bad: out(d), far: p.clef === "F" || p.clef === "TAB" ? Math.abs(d + 12) : Math.abs(d) })).sort((a, b) => a.bad - b.bad || a.far - b.far)[0].d;
}

/** 가락의 가장 낮은 음과 높은 음만 알 때, 옥타브만 옮겨 그 악기에 얼마나 맞는지. out 은 벗어나는 반음 수, easy 는 처음 배우는 범위에도 드는지 */
export function fit(low: number, high: number, p: Pick<Profile, "low" | "high" | "clef" | "easy">): { shift: number; out: number; easy: boolean } {
  const miss = (d: number, a: number, b: number) => Math.max(0, a - low - d) + Math.max(0, high + d - b), best = [0, -12, 12, -24, 24].map((d) => ({ d, out: miss(d, p.low, p.high), far: p.clef === "F" || p.clef === "TAB" ? Math.abs(d + 12) : Math.abs(d) })).sort((x, y) => x.out - y.out || x.far - y.far)[0];
  return { shift: best.d, out: best.out, easy: [0, -12, 12, -24, 24].some((d) => miss(d, p.easy[0], p.easy[1]) === 0) };
}

const pitchEl = (d: Document, p: Pitch) => make(d, "pitch", "", {}, make(d, "step", p.step), ...(p.alter ? [make(d, "alter", String(p.alter))] : []), make(d, "octave", String(p.octave)));
const TONIC = [0, 4, 1, 5, 2, 6, 3], LETTERS = "CDEFGAB";
export const shiftKey = (f: number, semis: number) => { let v = f + 7 * semis; while (v > 6) v -= 12; while (v < -6) v += 12; return v; };
/** 조표에 맞는 이름으로 반음 수만큼 옮긴다 */
function shifted(p: Pitch, semis: number, f: number, g: number): Pitch {
  if (semis % 12 === 0) return { ...p, octave: p.octave + semis / 12 };
  const letter = (x: number) => TONIC[((x % 7) + 7) % 7], move = (((letter(g) - letter(f)) % 7) + 7) % 7;
  const step = LETTERS[(LETTERS.indexOf(p.step) + move) % 7], to = toMidi(p) + semis;
  const q: Pitch = { step, alter: 0, octave: p.octave };
  q.octave += Math.round((to - toMidi(q)) / 12);
  q.alter = to - toMidi(q);
  return Math.abs(q.alter) > 1 ? spell(to, g) : q;
}
const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** 코드 이름의 밑음도 같은 반음 수만큼 */
function movePart(part: Element, s: Score, index: number, semis: number) {
  const d = part.ownerDocument, ms = kids(part, "measure");
  ms.forEach((m, mi) => {
    const f = s.measures[mi]?.fifths ?? 0, g = shiftKey(f, semis);
    for (const h of kids(m, "harmony")) for (const [box, a, b] of [["root", "root-step", "root-alter"], ["bass", "bass-step", "bass-alter"]] as const) {
      const e = kid(h, box), st = kid(e, a)?.textContent?.trim();
      if (!e || !st) continue;
      const to = shifted({ step: st, alter: num(e, b), octave: 4 }, semis, f, g);
      e.replaceChildren(make(d, a, to.step), ...(to.alter ? [make(d, b, String(to.alter))] : []));
    }
  });
  for (const n of s.notes) if (n.part === index && n.pitch) kid(n.el, "pitch")!.replaceWith(pitchEl(d, shifted(n.pitch, semis, s.measures[n.measure].fifths, shiftKey(s.measures[n.measure].fifths, semis))));
  if (semis % 12) for (const k of all(part, "fifths")) k.textContent = String(shiftKey(Number(k.textContent) || 0, semis));
}
/** 전체 조옮김. 반주와 코드 이름도 함께 옮긴다 */
export function transposeAll(xml: string, semis: number): string {
  if (!semis) return xml;
  const s = readScore(xml);
  kids(s.doc.documentElement, "part").forEach((p, i) => movePart(p, s, i, semis));
  return tidyAll(serialize(s.doc));
}

function setClef(part: Element, c: Clef, strings: number[] = GUITAR) {
  const d = part.ownerDocument;
  all(part, "clef").forEach((e) => e.remove()); all(part, "staff-details").forEach((e) => e.remove());
  const [sign, line, oct] = { G: ["G", 2, 0], G8: ["G", 2, -1], F: ["F", 4, 0], C: ["C", 3, 0], T: ["C", 4, 0], TAB: ["TAB", 5, 0] }[c] as [string, number, number];
  const a = attrsOf(kids(part, "measure")[0]);
  putAttr(a, make(d, "clef", "", {}, make(d, "sign", sign), make(d, "line", String(line)), ...(oct ? [make(d, "clef-octave-change", String(oct))] : [])));
  if (c === "TAB") putAttr(a, make(d, "staff-details", "", {}, make(d, "staff-lines", String(strings.length)), ...[...strings].reverse().map((m, i) => { const t = spell(m, 0); return make(d, "staff-tuning", "", { line: String(i + 1) }, make(d, "tuning-step", t.step), ...(t.alter ? [make(d, "tuning-alter", String(t.alter))] : []), make(d, "tuning-octave", String(t.octave))); })));
}
const GUITAR = [64, 59, 55, 50, 45, 40]; // 높은 줄부터
/** 개방현에 가까운 낮은 프렛부터 */
export const fret = (midi: number, strings = GUITAR): [number, number] | null => { const l = strings.map((o, i): [number, number] => [i + 1, midi - o]).filter(([, f]) => f >= 0 && f <= 19).sort((a, b) => a[1] - b[1] || a[0] - b[0]); return l[0] ?? null; };

function scorePart(d: Document, id: string, name: string, program: number) {
  return make(d, "score-part", "", { id }, make(d, "part-name", name), make(d, "score-instrument", "", { id: `${id}-I1` }, make(d, "instrument-name", name)), make(d, "midi-instrument", "", { id: `${id}-I1` }, make(d, "midi-channel", "1"), make(d, "midi-program", String(program + 1))));
}
/** 선율과 박이 같은 새 성부. 박과 이음은 그대로 두고 음높이만 조 안에서 정한다 */
function addVoice(s: Score, melody: Element, melodyIndex: number, how: Harmony, id: string): Element {
  const d = s.doc, p = melody.cloneNode(true) as Element, src = s.notes.filter((n) => n.part === melodyIndex);
  p.setAttribute("id", id);
  const list = all(p, "note");
  const chords = kids(melody, "measure").map((m) => { const div = { v: 1 }; let at = 0; const out: { at: number; root: number }[] = []; for (const e of Array.from(m.children)) { if (e.localName === "attributes") div.v = num(e, "divisions") || div.v; if (e.localName === "harmony") { const r = kid(e, "bass") ?? kid(e, "root"), st = kid(r, r?.localName === "bass" ? "bass-step" : "root-step")?.textContent?.trim(); if (st) out.push({ at: at / div.v, root: STEP[st] + num(r, r?.localName === "bass" ? "bass-alter" : "root-alter") }); } if (e.localName === "note" && !kid(e, "chord") && !kid(e, "grace")) at += num(e, "duration"); if (e.localName === "backup") at -= num(e, "duration"); } return out; });
  list.forEach((e, i) => {
    const n = src[i];
    if (!n) return;
    e.setAttribute("id", `${n.id}-${how}`);
    kids(e, "lyric").forEach((x) => x.remove());
    const pe = kid(e, "pitch");
    if (!pe || !n.pitch) return;
    if (n.grace || n.chord) { e.remove(); return; }
    const f = s.measures[n.measure].fifths;
    let to: Pitch;
    if (how === "octave") to = { ...n.pitch, octave: n.pitch.octave - 1 };
    else if (how === "bass") { const c = chords[n.measure]?.filter((x) => x.at <= n.at + 1e-6).at(-1) ?? chords.slice(0, n.measure + 1).flat().at(-1); if (!c) { to = { ...n.pitch, octave: n.pitch.octave - 1 }; } else { let m = 36 + (((c.root % 12) + 12) % 12); if (m < 40) m += 12; to = spell(m, f); } }
    else { const at = LETTERS.indexOf(n.pitch.step) + n.pitch.octave * 7 - (how === "third" ? 2 : 5), step = LETTERS[((at % 7) + 7) % 7]; to = { step, alter: keyAlter(step, f), octave: Math.floor(at / 7) }; }
    pe.replaceWith(pitchEl(d, to));
  });
  for (const m of kids(p, "measure")) { m.removeAttribute("id"); kids(m, "harmony").forEach((x) => x.remove()); kids(m, "direction").forEach((x) => x.remove()); kids(m, "sound").forEach((x) => x.remove()); }
  return p;
}
/** 화음을 위 음과 아래 음의 두 파트로 나눈다 */
function splitChords(s: Score, melody: Element, index: number, id: string): Element | null {
  const groups = new Map<string, Note[]>();
  for (const n of s.notes) if (n.part === index && n.midi !== null) { const k = `${n.measure}|${n.at}|${n.voice}|${n.grace}`; groups.set(k, [...(groups.get(k) ?? []), n]); }
  if (![...groups.values()].some((g) => g.length > 1)) return null;
  const top = new Set([...groups.values()].map((g) => g.reduce((a, b) => (b.midi! > a.midi! ? b : a)).id)), low = new Set([...groups.values()].map((g) => g.reduce((a, b) => (b.midi! < a.midi! ? b : a)).id));
  const keep = (p: Element, want: Set<string>) => { for (const e of all(p, "note")) { if (!kid(e, "pitch")) continue; if (!want.has(e.getAttribute("id") ?? "")) e.setAttribute("data-out", "1"); } for (const e of all(p, "note")) { if (e.hasAttribute("data-out")) e.remove(); else kid(e, "chord")?.remove(); } };
  const lower = melody.cloneNode(true) as Element;
  lower.setAttribute("id", id);
  keep(melody, top); keep(lower, low);
  for (const e of all(lower, "note")) { e.setAttribute("id", `${e.getAttribute("id")}-low`); kids(e, "lyric").forEach((x) => x.remove()); }
  for (const m of kids(lower, "measure")) { m.removeAttribute("id"); kids(m, "harmony").forEach((x) => x.remove()); kids(m, "direction").forEach((x) => x.remove()); }
  return lower;
}
/** 화음의 맨 위 음만 남긴다. 붙임줄이 걸린 화음도 위 음끼리 이어진다 */
function topOnly(s: Score, index: number) {
  const groups = new Map<string, Note[]>();
  for (const n of s.notes) if (n.part === index && n.midi !== null) { const k = `${n.measure}|${n.at}|${n.voice}|${n.grace}`; groups.set(k, [...(groups.get(k) ?? []), n]); }
  for (const g of groups.values()) if (g.length > 1) { const top = g.reduce((a, b) => (b.midi! > a.midi! ? b : a)); for (const n of g) if (n !== top) n.el.remove(); kid(top.el, "chord")?.remove(); }
}
/** 한 박 안에 셋 이상 들어찬 빠른 음을 반 박마다 하나로 줄인다. 붙점 리듬은 고르게 편다. 마디 길이는 바뀌지 않는다 */
export interface Thinned { cut: number; even: number }
function thin(s: Score, index: number, keep: Set<number>): Map<number, Thinned> {
  const done = new Map<number, Thinned>(), count = (m: number, k: keyof Thinned, n: number) => { const o = done.get(m) ?? { cut: 0, even: 0 }; o[k] += n; done.set(m, o); };
  const byBar = new Map<number, Note[]>();
  for (const n of s.notes) if (n.part === index && !n.chord && !n.grace) byBar.set(n.measure, [...(byBar.get(n.measure) ?? []), n]);
  for (const [mi, list] of byBar) {
    if (keep.has(mi)) continue;
    const half = pulseOf(s.measures[mi]) / 2;
    for (const v of new Set(list.map((n) => n.voice))) {
      const row = list.filter((n) => n.voice === v);
      for (let i = 0; i < row.length; i++) {
        const on = (t: number) => Math.abs(t / half - Math.round(t / half)) < 1e-6, x = row[i], y = row[i + 1];
        if (y && half === 0.5 && x.midi !== null && y.midi !== null && !x.tuplet && !y.tuplet && !x.tieStart && !y.tieStop && !y.tieStart && !x.tieStop && on(x.at) && Math.abs(x.dur - half * 1.5) < 1e-6 && Math.abs(y.dur - half / 2) < 1e-6 && Math.abs(y.at - x.at - x.dur) < 1e-6) {
          const du = (num(x.el, "duration") + num(y.el, "duration")) / 2;
          if (Number.isInteger(du)) { for (const h of [x, y]) for (const e of s.notes.filter((q) => q === h || (q.chord && q.part === index && q.measure === mi && q.voice === v && Math.abs(q.at - h.at) < 1e-6))) { kid(e.el, "duration")!.textContent = String(du); const t = kid(e.el, "type"); if (t) t.textContent = "eighth"; kids(e.el, "dot").forEach((k) => k.remove()); } count(mi, "even", 1); i++; continue; }
        }
        const a = row[i], end = (Math.floor(a.at / half + 1e-6) + 1) * half;
        if (a.midi === null || a.tuplet || a.dur >= half - 1e-6 || Math.abs(a.at / half - Math.round(a.at / half)) > 1e-6) continue;
        const rest: Note[] = [];
        for (let k = i + 1; k < row.length && row[k].at < end - 1e-6; k++) rest.push(row[k]);
        if (!rest.length || rest.some((n) => n.tieStart || n.tieStop || n.tuplet || n.at + n.dur > end + 1e-6) || a.tieStart) continue;
        const du = [a, ...rest].reduce((t, n) => t + num(n.el, "duration"), 0);
        rest.forEach((n) => { s.notes.filter((x) => x.chord && x.part === index && x.measure === mi && x.voice === v && Math.abs(x.at - n.at) < 1e-6).forEach((x) => x.el.remove()); n.el.remove(); });
        const type = ({ 0.5: "eighth", 0.25: "16th", 1: "quarter", 0.75: "eighth" } as Record<number, string>)[half];
        for (const x of [a, ...s.notes.filter((x) => x.chord && x.part === index && x.measure === mi && x.voice === v && Math.abs(x.at - a.at) < 1e-6)]) { kid(x.el, "duration")!.textContent = String(du); const t = kid(x.el, "type"); if (t && type) t.textContent = type; kids(x.el, "dot").forEach((e) => e.remove()); if (half === 0.75 && t) t.after(make(s.doc, "dot")); }
        i += rest.length; count(mi, "cut", rest.length);
      }
    }
  }
  return done;
}

/** 쉽게 줄이면 마디마다 몇 음이 빠지고 몇 곳의 붙점이 펴지는지 미리 센다. 원본은 건드리지 않는다 */
export const thinned = (xml: string, index: number) => { const s = readScore(xml); s.notes.filter((n) => n.part === index && n.grace).forEach((n) => n.el.remove()); return thin(readScore(s.doc), index, new Set()); };

export function arrange(xml: string, o: Spec): Arranged {
  let s = readScore(xml);
  const root = s.doc.documentElement, d = s.doc, made: Made[] = [];
  const parts = kids(root, "part"), infos = kids(kid(root, "part-list")!, "score-part"), ids = kids(parts[0], "measure").map((m) => m.getAttribute("id"));
  const melody = parts[o.melody], eased = new Set<number>(), keys = o.profile.family === "keys";
  if (!melody) throw new Error("선율 파트를 찾지 못했습니다.");
  // 피아노처럼 두 줄로 적힌 파트를 다른 악기로 옮길 때는 윗줄이 가락이다. 아랫줄은 반주로 떼어 둔다
  let under: Element | null = null;
  if (!keys && stavesOf(melody) > 1) {
    const lens = barLens(s), top = pickPart(melody, melody.getAttribute("id")!, (e) => (num(e, "staff") || 1) === 1, { clef: "G", marks: true, lens });
    under = o.lower ? pickPart(melody, "PL0", (e) => (num(e, "staff") || 1) > 1, { clef: "F", marks: false, lens }) : null;
    for (const m of under ? kids(under, "measure") : []) m.removeAttribute("id");
    melody.replaceChildren(...kids(top, "measure"));
    s = readScore(d);
  }
  if (o.fold && Object.keys(o.fold).length) { for (const n of s.notes) { const v = n.part === o.melody && n.pitch ? o.fold[n.id] : 0; if (v) kid(n.el, "pitch")!.replaceWith(pitchEl(d, { ...n.pitch!, octave: n.pitch!.octave + v / 12 })); } s = readScore(d); }
  if (o.solo) { topOnly(s, o.melody); s = readScore(d); }
  if (o.ease !== "same") { const keep = new Set(o.keepBars); s.notes.filter((n) => n.part === o.melody && n.grace && !keep.has(n.measure)).forEach((n) => { eased.add(n.measure); n.el.remove(); }); if (o.ease === "easy") thin(readScore(d), o.melody, keep).forEach((_, m) => eased.add(m)); s = readScore(d); }
  if (o.dropLines.length) for (const e of all(melody, "lyric")) if (o.dropLines.includes(`lyric:${e.getAttribute("number") || "1"}`)) e.remove();
  // 반주의 지판 글자는 그대로 두고, 선율에 붙은 해금용 운지 표시만 다른 악기에서는 뺀다
  if (o.profile.family !== "haegum") for (const t of all(melody, "technical")) for (const e of Array.from(t.children)) if (["fingering", "string", "fret"].includes(e.localName) || (o.profile.family !== "bowed" && ["up-bow", "down-bow"].includes(e.localName))) e.remove(); // 활이 없는 악기에는 활 표시도 뺀다
  if (o.key) { parts.forEach((p, i) => { if (o.moveAll || p === melody) movePart(p, s, i, o.key); }); s = readScore(d); }

  const name = o.profile.name, extra: { el: Element; name: string; program: number; clef: Clef }[] = [];
  if (o.split) { const low = splitChords(s, melody, o.melody, "PX0"); if (low) { extra.push({ el: low, name: `${name} 2`, program: o.program, clef: o.clef }); made.push({ part: `${name} 2`, how: "extract" }); s = readScore(d); } }
  if (under) { if (o.key && o.moveAll) { root.append(under); const x = readScore(d); movePart(under, x, kids(root, "part").indexOf(under), o.key); under.remove(); } made.push({ part: "아랫줄 반주", how: "extract" }); }
  o.add.forEach((h, i) => { const label = harmonyNames[h]; extra.push({ el: addVoice(s, melody, o.melody, h, `PN${i + 1}`), name: label, program: o.program, clef: h === "bass" ? "F" : o.clef }); made.push({ part: label, how: "new" }); });
  made.unshift({ part: name, how: "move" });

  // 소리 높이와 적는 높이는 따로다. 소리를 sound 만큼 옮기고, 적을 때는 write 만큼 더 높여 쓴 뒤 그 차이를 이조로 적는다
  const tabs = o.profile.family === "fret" && o.profile.strings?.length ? [...o.profile.strings].reverse() : GUITAR;
  const dress = (p: Element, index: number, clef: Clef, sound: boolean) => {
    for (const t of all(p, "transpose")) t.remove();
    const write = clef === "TAB" ? 0 : o.write; // 타브는 줄과 프렛으로 적으므로 옥타브를 올려 적지 않는다
    const cur = readScore(d), up = (sound ? o.sound : 0) + write, old = s.notes.filter((n) => n.part === index);
    const mine = cur.notes.filter((n) => n.part === index);
    // 원본이 이조 악보였으면 실제 소리로 되돌린 다음 옮긴다
    mine.forEach((n, i) => { if (n.pitch && old[i]?.midi != null) { const was = old[i].midi! - toMidi(old[i].pitch!); if (was) kid(n.el, "pitch")!.replaceWith(pitchEl(d, was % 12 ? spell(old[i].midi!, cur.measures[n.measure].fifths) : { ...n.pitch, octave: n.pitch.octave + was / 12 })); } });
    if (up) movePart(p, readScore(d), index, up);
    if (!(keys && stavesOf(p) > 1)) setClef(p, clef, tabs);
    if (write) putAttr(attrsOf(kids(p, "measure")[0]), make(d, "transpose", "", {}, make(d, "chromatic", String(-(write % 12))), ...(Math.trunc(write / 12) ? [make(d, "octave-change", String(-Math.trunc(write / 12)))] : [])));
  };
  extra.forEach((x) => root.append(x.el));
  s = readScore(d);
  const order = kids(root, "part");
  dress(melody, order.indexOf(melody), o.clef, true);
  extra.forEach((x) => dress(x.el, order.indexOf(x.el), x.clef, x.clef === o.clef));
  if (o.clef === "TAB") for (const n of readScore(d).notes) if (n.midi !== null && [melody, ...extra.filter((x) => x.clef === "TAB").map((x) => x.el)].includes(n.el.closest("part")!)) { const f = fret(n.midi, tabs); if (f) notations(n.el, "technical").append(make(d, "string", String(f[0])), make(d, "fret", String(f[1]))); }

  // 선율을 맨 앞에 두고, 고른 반주만 남긴다. 연습 화면은 첫 파트를 내 파트로 본다
  const pl = kid(root, "part-list")!, info = (p: Element) => infos.find((x) => x.getAttribute("id") === p.getAttribute("id"));
  const kept = [...new Set(o.parts)].filter((i) => i !== o.melody).map((i) => parts[i]).filter(Boolean), own = info(melody);
  const fresh = scorePart(d, melody.getAttribute("id")!, name, o.program);
  const nl = [fresh, ...extra.map((x) => scorePart(d, x.el.getAttribute("id")!, x.name, x.program)), ...(under ? [scorePart(d, "PL0", "아랫줄 반주", programOf(own))] : []), ...kept.map((p) => info(p)!)];
  own?.remove(); pl.replaceChildren(...nl);
  // 빠르기와 되풀이 표시는 첫 파트에만 적힌 일이 많다. 파트가 빠져도 사라지지 않게 옮겨 적는다
  if (parts[0] !== melody) kids(parts[0], "measure").forEach((m, i) => { const to = kids(melody, "measure")[i]; if (!to) return; const dirs = kids(m, "direction").filter((e) => e.querySelector("metronome, sound, segno, coda, words")); for (const e of dirs.reverse()) if (!kids(to, "direction").some((x) => x.textContent === e.textContent)) { const c = e.cloneNode(true) as Element, a = kid(to, "attributes"); if (a) a.after(c); else to.prepend(c); } if (!to.querySelector("repeat, ending")) for (const b of kids(m, "barline")) if (b.querySelector("repeat, ending")) { const c = b.cloneNode(true) as Element; if (b.getAttribute("location") === "left") to.prepend(c); else to.append(c); } });
  parts.forEach((p) => p.remove()); extra.forEach((x) => x.el.remove());
  const last = [melody, ...extra.map((x) => x.el), ...(under ? [under] : []), ...kept];
  root.append(...last);
  last.forEach((p, pi) => kids(p, "measure").forEach((m, i) => { if (pi === 0 && ids[i]) m.setAttribute("id", ids[i]!); else m.removeAttribute("id"); }));

  s = readScore(d);
  const said: Warn[] = [], near: string[] = [];
  if (keys && o.hands.from !== "none") { const at = o.hands.from === "back" ? last.indexOf(parts[o.hands.part]) : -1; hands(s, o, at, name, made, said, near); s = readScore(d); }
  if (o.given.length) {
    const fixed = made.length - (under ? 1 : 0), now = kids(root, "part"), before = now[Math.min(now.length, Math.max(1, fixed))] ?? null, bi = before && kids(pl, "score-part").find((x) => x.getAttribute("id") === before.getAttribute("id"));
    for (const g of o.given) { const f = fitPart(s, `PG-${g.id}`, g.from ?? null, g.clef), i = scorePart(d, `PG-${g.id}`, g.name, g.program); root.insertBefore(f.el, before); pl.insertBefore(i, bi ?? null); made.push({ part: g.name, how: g.from ? "given" : "blank" }); f.notes.forEach((text) => said.push({ measure: 0, kind: "given", text: `${g.name}: ${text}` })); }
  }

  const plain = tidyAll(serialize(d)), t = tuningOf(o.profile), base = readScore(plain), again = (picks: Picks) => hintsOf(base, { tuning: t, bowed: o.profile.family === "bowed", breath: ["wind", "voice"].includes(o.profile.family) ? o.breath : 0 }, picks), hints = again(o.picks), out = writeHints(plain, hints, o.picks, t), r = readScore(out);
  const mine = r.notes.filter((n) => n.part === 0 && n.midi !== null), src = readScore(xml), range = o.easy ? { low: o.profile.easy[0], high: o.profile.easy[1], word: "처음 배우는 범위" } : { low: o.profile.low, high: o.profile.high, word: "편한 음역" };
  return { xml: out, made, hints, again, near, eased: [...eased].sort((a, b) => a - b), warns: [...said, ...rangeWarns(r, range), ...(keys && o.hands.from !== "none" ? [] : clashWarns(r, src, o))], low: mine.length ? Math.min(...mine.map((n) => n.midi!)) : null, high: mine.length ? Math.max(...mine.map((n) => n.midi!)) : null };
}
const programOf = (info?: Element) => Math.max(0, num(info ? kid(info, "midi-instrument") : null, "midi-program") - 1);

/** 피아노 한 사람이 치는 판. 오른손과 왼손을 나누어 큰보표 하나로 묶거나 두 파트로 둔다 */
function hands(s: Score, o: Spec, back: number, name: string, made: Made[], said: Warn[], near: string[]) {
  const d = s.doc, root = d.documentElement, pl = kid(root, "part-list")!, list = kids(root, "part"), me = list[0], lens = barLens(s), id = me.getAttribute("id")!, h = o.hands, infos = kids(pl, "score-part"), side = new Map<string, "L" | "R">();
  let right: Element, left: Element;
  if (h.from === "back" && back > 0) {
    const b = list[back], low = stavesOf(b) > 1;
    right = stavesOf(me) > 1 ? pickPart(me, id, (e) => (num(e, "staff") || 1) === 1, { clef: "G", marks: true, lens }) : me.cloneNode(true) as Element;
    left = low ? pickPart(b, "PH2", (e) => (num(e, "staff") || 1) > 1, { clef: "F", marks: false, lens }) : pickPart(b, "PH2", () => true, { clef: "F", marks: false, lens });
    b.remove(); infos[back]?.remove();
  } else {
    const two = stavesOf(me) > 1;
    for (const n of s.notes) if (n.part === 0 && n.midi !== null) { side.set(n.id, h.move[n.id] ?? (two ? (n.staff > 1 ? "L" : "R") : n.midi < h.split ? "L" : "R")); if (!two && Math.abs(n.midi - h.split) <= 2) near.push(n.id); }
    const is = (v: "L" | "R") => (e: Element) => { const q = side.get(e.getAttribute("id") ?? ""); return q ? q === v : false; };
    right = pickPart(me, id, is("R"), { clef: "G", marks: true, lens }); left = pickPart(me, "PH2", is("L"), { clef: "F", marks: false, lens });
  }
  for (const m of kids(left, "measure")) { m.removeAttribute("id"); }
  if (h.grand) { me.replaceWith(grandStaff(right, left, id, lens)); made.splice(0, 1, { part: name, how: "move" }, { part: `${name} 왼손`, how: "extract" }); }
  else { me.replaceWith(right); right.after(left); infos[0].after(scorePart(d, "PH2", `${name} 왼손`, o.program)); const n = kid(infos[0], "part-name"); if (n) n.textContent = `${name} 오른손`; made.splice(0, 1, { part: `${name} 오른손`, how: "move" }, { part: `${name} 왼손`, how: "extract" }); }
  // 한 손이 한꺼번에 짚는 폭이 한 옥타브를 넘으면 알린다
  const r = readScore(d), wide = new Map<number, string>(), at = new Map<string, number[]>();
  for (const n of r.notes) if (n.midi !== null && !n.grace && (h.grand ? n.part === 0 : n.part < 2)) { const k = `${n.measure}|${n.at.toFixed(3)}|${h.grand ? n.staff : n.part + 1}`; at.set(k, [...(at.get(k) ?? []), n.midi]); }
  for (const [k, v] of at) if (Math.max(...v) - Math.min(...v) > 12) { const [m, , w] = k.split("|"); wide.set(Number(m), w === "1" ? "오른손" : "왼손"); }
  for (const [m, w] of wide) said.push({ measure: m, kind: "hand", text: `${s.measures[m].label}마디: ${w}이 한 옥타브보다 넓게 짚습니다` });
}

function rangeWarns(s: Score, p: { low: number; high: number; word: string }): Warn[] {
  const bars = new Map<number, number[]>();
  for (const n of s.notes) if (n.part === 0 && n.midi !== null && (n.midi < p.low || n.midi > p.high)) bars.set(n.measure, [...(bars.get(n.measure) ?? []), n.midi]);
  return [...bars].map(([measure, l]) => ({ measure, kind: "range", text: `${s.measures[measure].label}마디: ${p.word}보다 ${l.some((m) => m < p.low) ? "낮은" : "높은"} 음 ${l.length}개` }));
}
interface Span { from: number; to: number; midi: number }
const spans = (s: Score, part: (p: number) => boolean) => { const m = new Map<number, Span[]>(); for (const n of s.notes) if (n.midi !== null && !n.grace && part(n.part)) { const l = m.get(n.measure); const v = { from: n.at, to: n.at + n.dur, midi: n.midi }; if (l) l.push(v); else m.set(n.measure, [v]); } return m; };
const rubs = (a: Span[], b: Span[]) => { let n = 0; for (const x of a) for (const y of b) { const d = Math.abs(x.midi - y.midi); if ((d === 1 || d === 13) && Math.min(x.to, y.to) - Math.max(x.from, y.from) >= 0.5) n++; } return n; };
/** 원본에는 없던 반음 부딪힘과, 선율이 반주의 가장 낮은 음보다 내려간 마디를 찾는다 */
function clashWarns(s: Score, src: Score, o: Spec): Warn[] {
  const out: Warn[] = [], a = spans(s, (p) => p === 0), b = spans(s, (p) => p > 0), a0 = spans(src, (p) => p === o.melody), b0 = spans(src, (p) => o.parts.includes(p) && p !== o.melody);
  for (const [m, l] of a) {
    const back = b.get(m), was = b0.get(m) ?? [];
    if (!back?.length) continue;
    const label = s.measures[m].label;
    if (rubs(l, back) > rubs(a0.get(m) ?? [], was)) out.push({ measure: m, kind: "clash", text: `${label}마디: 반주와 반음으로 부딪히는 곳이 생겼습니다` });
    const under = (x: Span[], y: Span[]) => x.filter((n) => { const h = y.filter((k) => k.from < n.to - 0.01 && k.to > n.from + 0.01); return h.length > 0 && n.midi < Math.min(...h.map((k) => k.midi)); }).length;
    if (under(l, back) > under(a0.get(m) ?? [], was)) out.push({ measure: m, kind: "below", text: `${label}마디: 선율이 반주의 가장 낮은 음보다 아래로 내려갑니다` });
  }
  return out;
}

/** 선율 파트를 맨 앞으로 옮긴다. 연습 화면은 첫 파트를 내 파트로 본다 */
export function melodyFirst(xml: string, part: number): string {
  if (part <= 0) return xml;
  const s = readScore(xml), root = s.doc.documentElement, parts = kids(root, "part"), p = parts[part];
  if (!p) return xml;
  const info = kid(root, "part-list")!, own = kids(info, "score-part").find((x) => x.getAttribute("id") === p.getAttribute("id"));
  kids(info, "part-group").forEach((x) => x.remove());
  if (own) info.prepend(own);
  kids(parts[0], "measure").forEach((m, i) => { const to = kids(p, "measure")[i]; if (!to) return; if (!to.getAttribute("id") && m.getAttribute("id")) { to.setAttribute("id", m.getAttribute("id")!); m.removeAttribute("id"); } const t = kids(m, "direction").find((e) => e.querySelector("metronome, sound[tempo]")); if (t && !to.querySelector("metronome, sound[tempo]")) { const a = kid(to, "attributes"); if (a) a.after(t); else to.prepend(t); } });
  parts[0].before(p);
  return serialize(s.doc);
}

/** 파트 하나만 떼어 낸 파트보. 빠르기와 되풀이는 남긴다 */
export function partOnly(xml: string, part: number): string {
  const s = readScore(xml), root = s.doc.documentElement, parts = kids(root, "part"), infos = kids(kid(root, "part-list")!, "score-part"), p = parts[part];
  if (part > 0) kids(parts[0], "measure").forEach((m, i) => { const to = kids(p, "measure")[i]; if (!to) return; if (m.getAttribute("id")) to.setAttribute("id", m.getAttribute("id")!); const t = kids(m, "direction").find((e) => e.querySelector("metronome, sound[tempo]")); if (t && !to.querySelector("metronome, sound[tempo]")) { const a = kid(to, "attributes"), c = t.cloneNode(true); if (a) a.after(c); else to.prepend(c); } });
  kid(root, "part-list")!.replaceChildren(infos.find((x) => x.getAttribute("id") === p.getAttribute("id"))!);
  parts.forEach((x) => { if (x !== p) x.remove(); });
  return serialize(s.doc);
}

/** 숨긴 파트를 악보에서 뺀다. 소리에는 쓰지 않고 보여 줄 때만 쓴다. 첫 파트는 마디 기준이라 남긴다 */
export function without(xml: string, hide: number[]): string {
  const drop = hide.filter((i) => i > 0); if (!drop.length) return xml;
  const s = readScore(xml), root = s.doc.documentElement, list = kid(root, "part-list")!;
  drop.map((i) => kids(root, "part")[i]).forEach((p) => { if (!p) return; kids(list, "score-part").find((x) => x.getAttribute("id") === p.getAttribute("id"))?.remove(); p.remove(); });
  return serialize(s.doc);
}

/** 노랫말을 뺀 악보. words 는 노랫말로 쓰인 줄 번호이고, 운지나 활을 적은 줄은 그대로 둔다. 다른 파트의 가사는 모두 뺀다 */
export function wordless(xml: string, words: string[]): string {
  const s = readScore(xml);
  kids(s.doc.documentElement, "part").forEach((p, i) => all(p, "lyric").forEach((e) => { if (i > 0 || words.includes(e.getAttribute("number") || "1") || (!words.length && /[가-힣A-Za-z]/.test(kid(e, "text")?.textContent ?? ""))) e.remove(); }));
  return serialize(s.doc);
}
