import { keyAlter, kid, pulseOf, readScore, serialize, toMidi, type Note, type Pitch, type Score } from "./model";
import { spell, tidyAll } from "./edit";

/**
 * 편곡. 원본 문서에서 새 문서를 만들고 원본은 건드리지 않는다. 음표 id 가 그대로라 두 악보의 같은 음을 짝지을 수 있다.
 * 음색, 실제 소리 높이, 음자리표, 이조 표기는 서로 상관없는 네 가지 값이다. 하나를 바꿔도 나머지는 그대로다.
 */
export type Clef = "G" | "G8" | "F" | "C" | "T" | "TAB";
export const clefNames: Record<Clef, string> = { G: "높은음자리표", G8: "높은음자리표 (한 옥타브 아래)", F: "낮은음자리표", C: "가온음자리표", T: "테너음자리표", TAB: "기타 타브" };
export interface Profile { id: string; name: string; clef: Clef; low: number; high: number; write: number; program: number; own?: boolean } // low, high 는 편한 실제 소리 범위. write 는 적힌 음이 소리보다 높은 반음 수
export const profiles: Profile[] = [
  { id: "haegum", name: "해금", clef: "G", low: 56, high: 87, write: 0, program: 110 },
  { id: "cello", name: "첼로", clef: "F", low: 36, high: 69, write: 0, program: 42 },
  { id: "violin", name: "바이올린", clef: "G", low: 55, high: 93, write: 0, program: 40 },
  { id: "viola", name: "비올라", clef: "C", low: 48, high: 81, write: 0, program: 41 },
  { id: "flute", name: "플루트", clef: "G", low: 60, high: 93, write: 0, program: 73 },
  { id: "recorder", name: "리코더 (소프라노)", clef: "G", low: 72, high: 98, write: -12, program: 74 },
  { id: "altosax", name: "알토 색소폰", clef: "G", low: 49, high: 80, write: 9, program: 65 },
  { id: "tenorsax", name: "테너 색소폰", clef: "G", low: 44, high: 75, write: 14, program: 66 },
  { id: "piano", name: "피아노", clef: "G", low: 21, high: 108, write: 0, program: 0 },
  { id: "voice", name: "노래", clef: "G", low: 55, high: 79, write: 0, program: 52 },
  { id: "guitar", name: "기타 (타브)", clef: "TAB", low: 40, high: 83, write: 12, program: 24 },
];
export const allProfiles = (own: Record<string, Partial<Profile>> = {}): Profile[] => [...profiles.map((p) => ({ ...p, ...own[p.id] })), ...Object.values(own).filter((p): p is Profile => !!p.own && !!p.id)];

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
}
export interface Warn { measure: number; kind: "range" | "clash" | "below"; text: string }
export interface Made { part: string; how: "move" | "extract" | "new" }
export interface Arranged { xml: string; warns: Warn[]; made: Made[]; low: number | null; high: number | null }

export const specFor = (p: Profile, melody: number, parts: number[], s?: Score): Spec => {
  const notes = s?.notes.filter((n) => n.part === melody && n.midi !== null).map((n) => n.midi!) ?? [];
  return { profile: p, melody, key: 0, moveAll: true, sound: notes.length ? bestOctave(notes, p) : 0, clef: p.clef, write: p.write, program: p.program, parts, ease: "same", add: [], split: false, dropLines: [] };
};
/** 조를 그대로 두고 옥타브만 옮겨, 악기의 편한 범위를 벗어나는 음이 가장 적은 자리를 고른다. 비기면 원래 높이에 가까운 쪽 */
export function bestOctave(midis: number[], p: Pick<Profile, "low" | "high" | "clef">): number {
  const out = (d: number) => midis.filter((m) => m + d < p.low || m + d > p.high).length;
  // 낮은 악기는 한 옥타브 아래에서 켜는 것이 기본이다
  return [0, -12, 12, -24, 24].map((d) => ({ d, bad: out(d), far: p.clef === "F" || p.clef === "TAB" ? Math.abs(d + 12) : Math.abs(d) })).sort((a, b) => a.bad - b.bad || a.far - b.far)[0].d;
}

const NS = (d: Document) => d.documentElement.namespaceURI;
function make(d: Document, name: string, text = "", attrs: Record<string, string> = {}, ...sub: Element[]) { const e = d.createElementNS(NS(d), name); if (text) e.textContent = text; for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...sub); return e; }
const all = (e: Element | Document, n: string) => Array.from(e.getElementsByTagNameNS("*", n));
const kids = (e: Element, n: string) => Array.from(e.children).filter((c) => c.localName === n);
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
const num = (e: Element | null, n: string) => Number(kid(e, n)?.textContent ?? 0) || 0;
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

const attrsOf = (m: Element) => { let a = kid(m, "attributes"); if (!a) { a = make(m.ownerDocument, "attributes"); m.prepend(a); } return a; };
const ATTR = ["divisions", "key", "time", "staves", "part-symbol", "instruments", "clef", "staff-details", "transpose", "directive", "measure-style"];
function putAttr(a: Element, e: Element) { const at = ATTR.indexOf(e.localName); a.insertBefore(e, Array.from(a.children).find((c) => ATTR.indexOf(c.localName) > at) ?? null); }
function setClef(part: Element, c: Clef) {
  const d = part.ownerDocument;
  all(part, "clef").forEach((e) => e.remove()); all(part, "staff-details").forEach((e) => e.remove());
  const [sign, line, oct] = { G: ["G", 2, 0], G8: ["G", 2, -1], F: ["F", 4, 0], C: ["C", 3, 0], T: ["C", 4, 0], TAB: ["TAB", 5, 0] }[c] as [string, number, number];
  const a = attrsOf(kids(part, "measure")[0]);
  putAttr(a, make(d, "clef", "", {}, make(d, "sign", sign), make(d, "line", String(line)), ...(oct ? [make(d, "clef-octave-change", String(oct))] : [])));
  if (c === "TAB") putAttr(a, make(d, "staff-details", "", {}, make(d, "staff-lines", "6"), ...[["E", 2], ["A", 2], ["D", 3], ["G", 3], ["B", 3], ["E", 4]].map(([s, o], i) => make(d, "staff-tuning", "", { line: String(i + 1) }, make(d, "tuning-step", String(s)), make(d, "tuning-octave", String(o))))));
}
const GUITAR = [64, 59, 55, 50, 45, 40];
/** 개방현에 가까운 낮은 프렛부터 */
export const fret = (midi: number): [number, number] | null => { const l = GUITAR.map((o, i): [number, number] => [i + 1, midi - o]).filter(([, f]) => f >= 0 && f <= 19).sort((a, b) => a[1] - b[1] || a[0] - b[0]); return l[0] ?? null; };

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
/** 한 박 안에 셋 이상 들어찬 빠른 음을 반 박마다 하나로 줄인다. 마디 길이는 바뀌지 않는다 */
function thin(s: Score, index: number) {
  const byBar = new Map<number, Note[]>();
  for (const n of s.notes) if (n.part === index && !n.chord && !n.grace) byBar.set(n.measure, [...(byBar.get(n.measure) ?? []), n]);
  for (const [mi, list] of byBar) {
    const half = pulseOf(s.measures[mi]) / 2;
    for (const v of new Set(list.map((n) => n.voice))) {
      const row = list.filter((n) => n.voice === v);
      for (let i = 0; i < row.length; i++) {
        const a = row[i], end = (Math.floor(a.at / half + 1e-6) + 1) * half;
        if (a.midi === null || a.tuplet || a.dur >= half - 1e-6 || Math.abs(a.at / half - Math.round(a.at / half)) > 1e-6) continue;
        const rest: Note[] = [];
        for (let k = i + 1; k < row.length && row[k].at < end - 1e-6; k++) rest.push(row[k]);
        if (!rest.length || rest.some((n) => n.tieStart || n.tieStop || n.tuplet || n.at + n.dur > end + 1e-6) || a.tieStart) continue;
        const du = [a, ...rest].reduce((t, n) => t + num(n.el, "duration"), 0);
        rest.forEach((n) => { s.notes.filter((x) => x.chord && x.part === index && x.measure === mi && x.voice === v && Math.abs(x.at - n.at) < 1e-6).forEach((x) => x.el.remove()); n.el.remove(); });
        const type = ({ 0.5: "eighth", 0.25: "16th", 1: "quarter", 0.75: "eighth" } as Record<number, string>)[half];
        for (const x of [a, ...s.notes.filter((x) => x.chord && x.part === index && x.measure === mi && x.voice === v && Math.abs(x.at - a.at) < 1e-6)]) { kid(x.el, "duration")!.textContent = String(du); const t = kid(x.el, "type"); if (t && type) t.textContent = type; kids(x.el, "dot").forEach((e) => e.remove()); if (half === 0.75 && t) t.after(make(s.doc, "dot")); }
        i += rest.length;
      }
    }
  }
}

export function arrange(xml: string, o: Spec): Arranged {
  let s = readScore(xml);
  const root = s.doc.documentElement, d = s.doc, made: Made[] = [];
  const parts = kids(root, "part"), infos = kids(kid(root, "part-list")!, "score-part"), ids = kids(parts[0], "measure").map((m) => m.getAttribute("id"));
  const melody = parts[o.melody];
  if (!melody) throw new Error("선율 파트를 찾지 못했습니다.");
  if (o.ease !== "same") { s.notes.filter((n) => n.part === o.melody && n.grace).forEach((n) => n.el.remove()); if (o.ease === "easy") thin(readScore(d), o.melody); s = readScore(d); }
  if (o.dropLines.length) for (const e of all(melody, "lyric")) if (o.dropLines.includes(`lyric:${e.getAttribute("number") || "1"}`)) e.remove();
  // 반주의 지판 글자는 그대로 두고, 선율에 붙은 해금용 운지 표시만 다른 악기에서는 뺀다
  if (o.profile.id !== "haegum") for (const t of all(melody, "technical")) for (const e of Array.from(t.children)) if (["fingering", "string", "fret"].includes(e.localName)) e.remove();
  if (o.key) { parts.forEach((p, i) => { if (o.moveAll || p === melody) movePart(p, s, i, o.key); }); s = readScore(d); }

  const name = o.profile.name, extra: { el: Element; name: string; program: number; clef: Clef }[] = [];
  if (o.split) { const low = splitChords(s, melody, o.melody, "PX0"); if (low) { extra.push({ el: low, name: `${name} 2`, program: o.program, clef: o.clef }); made.push({ part: `${name} 2`, how: "extract" }); s = readScore(d); } }
  o.add.forEach((h, i) => { const label = harmonyNames[h]; extra.push({ el: addVoice(s, melody, o.melody, h, `PN${i + 1}`), name: label, program: o.program, clef: h === "bass" ? "F" : o.clef }); made.push({ part: label, how: "new" }); });
  made.unshift({ part: name, how: "move" });

  // 소리 높이와 적는 높이는 따로다. 소리를 sound 만큼 옮기고, 적을 때는 write 만큼 더 높여 쓴 뒤 그 차이를 이조로 적는다
  const dress = (p: Element, index: number, clef: Clef, sound: boolean) => {
    for (const t of all(p, "transpose")) t.remove();
    const cur = readScore(d), up = (sound ? o.sound : 0) + o.write, old = s.notes.filter((n) => n.part === index);
    const mine = cur.notes.filter((n) => n.part === index);
    // 원본이 이조 악보였으면 실제 소리로 되돌린 다음 옮긴다
    mine.forEach((n, i) => { if (n.pitch && old[i]?.midi != null) { const was = old[i].midi! - toMidi(old[i].pitch!); if (was) kid(n.el, "pitch")!.replaceWith(pitchEl(d, was % 12 ? spell(old[i].midi!, cur.measures[n.measure].fifths) : { ...n.pitch, octave: n.pitch.octave + was / 12 })); } });
    if (up) movePart(p, readScore(d), index, up);
    setClef(p, clef);
    if (o.write) putAttr(attrsOf(kids(p, "measure")[0]), make(d, "transpose", "", {}, make(d, "chromatic", String(-(o.write % 12))), ...(Math.trunc(o.write / 12) ? [make(d, "octave-change", String(-Math.trunc(o.write / 12)))] : [])));
  };
  extra.forEach((x) => root.append(x.el));
  s = readScore(d);
  const order = kids(root, "part");
  dress(melody, order.indexOf(melody), o.clef, true);
  extra.forEach((x) => dress(x.el, order.indexOf(x.el), x.clef, x.clef === o.clef));
  if (o.clef === "TAB") for (const n of readScore(d).notes) if (n.el.closest("part") === melody && n.midi !== null) { const f = fret(n.midi); if (!f) continue; let no = kid(n.el, "notations"); if (!no) { no = make(d, "notations"); const after = kid(n.el, "lyric"); n.el.insertBefore(no, after); } no.append(make(d, "technical", "", {}, make(d, "string", String(f[0])), make(d, "fret", String(f[1])))); }

  // 선율을 맨 앞에 두고, 고른 반주만 남긴다. 연습 화면은 첫 파트를 내 파트로 본다
  const pl = kid(root, "part-list")!, info = (p: Element) => infos.find((x) => x.getAttribute("id") === p.getAttribute("id"));
  const kept = [...new Set(o.parts)].filter((i) => i !== o.melody).map((i) => parts[i]).filter(Boolean), own = info(melody);
  const fresh = scorePart(d, melody.getAttribute("id")!, name, o.program);
  const nl = [fresh, ...extra.map((x) => scorePart(d, x.el.getAttribute("id")!, x.name, x.program)), ...kept.map((p) => info(p)!)];
  own?.remove(); pl.replaceChildren(...nl);
  // 빠르기와 되풀이 표시는 첫 파트에만 적힌 일이 많다. 파트가 빠져도 사라지지 않게 옮겨 적는다
  if (parts[0] !== melody) kids(parts[0], "measure").forEach((m, i) => { const to = kids(melody, "measure")[i]; if (!to) return; const dirs = kids(m, "direction").filter((e) => e.querySelector("metronome, sound, segno, coda, words")); for (const e of dirs.reverse()) if (!kids(to, "direction").some((x) => x.textContent === e.textContent)) { const c = e.cloneNode(true) as Element, a = kid(to, "attributes"); if (a) a.after(c); else to.prepend(c); } if (!to.querySelector("repeat, ending")) for (const b of kids(m, "barline")) if (b.querySelector("repeat, ending")) { const c = b.cloneNode(true) as Element; if (b.getAttribute("location") === "left") to.prepend(c); else to.append(c); } });
  parts.forEach((p) => p.remove()); extra.forEach((x) => x.el.remove());
  const last = [melody, ...extra.map((x) => x.el), ...kept];
  root.append(...last);
  last.forEach((p, pi) => kids(p, "measure").forEach((m, i) => { if (pi === 0 && ids[i]) m.setAttribute("id", ids[i]!); else m.removeAttribute("id"); }));

  const out = tidyAll(serialize(d)), r = readScore(out);
  const mine = r.notes.filter((n) => n.part === 0 && n.midi !== null), src = readScore(xml);
  return { xml: out, made, warns: [...rangeWarns(r, o.profile), ...clashWarns(r, src, o)], low: mine.length ? Math.min(...mine.map((n) => n.midi!)) : null, high: mine.length ? Math.max(...mine.map((n) => n.midi!)) : null };
}

function rangeWarns(s: Score, p: Profile): Warn[] {
  const bars = new Map<number, number[]>();
  for (const n of s.notes) if (n.part === 0 && n.midi !== null && (n.midi < p.low || n.midi > p.high)) bars.set(n.measure, [...(bars.get(n.measure) ?? []), n.midi]);
  return [...bars].map(([measure, l]) => ({ measure, kind: "range", text: `${s.measures[measure].label}마디: 편한 음역보다 ${l.some((m) => m < p.low) ? "낮은" : "높은"} 음 ${l.length}개` }));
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
