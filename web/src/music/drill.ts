import type { Note, Score } from "./model";

/** 악보 읽기 문제. 문제마다 답과 보기를 만들고, 틀렸던 음은 더 자주 낸다 */
export const drillNames = { read: "음 읽기", clef: "음자리표", mine: "내 악보 읽기", rhythm: "리듬 듣기", tap: "리듬 따라치기", blank: "빈 음 채우기", leap: "도약", memory: "외우기" } as const;
export type Kind = keyof typeof drillNames;
export interface Tally { right: number; wrong: number; miss: Record<string, number> }
export interface Question { kind: Kind; key: string; ask: string; xml?: string; options: { label: string; xml?: string; midi?: number }[]; answer: number; play: { midi: number; at: number; dur: number }[]; taps?: number[]; source?: { version: string; part: number; measure: number; to?: number; note?: string; hide?: string; title: string; score: string } }

const STEPS = "CDEFGAB", SOL = ["도", "레", "미", "파", "솔", "라", "시"], SEMI = [0, 2, 4, 5, 7, 9, 11];
export const pick = <T,>(l: T[], r = Math.random) => l[Math.floor(r() * l.length)];
export function shuffle<T>(l: T[], r = Math.random): T[] { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; } return a; }
/** 틀린 횟수만큼 더 자주 나오게 고른다 */
export function weighted(keys: string[], miss: Record<string, number>, r = Math.random): string {
  const w = keys.map((k) => 1 + Math.min(6, (miss[k] ?? 0) * 2)), sum = w.reduce((a, b) => a + b, 0); let x = r() * sum;
  for (let i = 0; i < keys.length; i++) { x -= w[i]; if (x < 0) return keys[i]; }
  return keys[keys.length - 1];
}
const TYPE: Record<number, [string, number]> = { 1: ["16th", 0], 2: ["eighth", 0], 3: ["eighth", 1], 4: ["quarter", 0], 6: ["quarter", 1], 8: ["half", 0], 12: ["half", 1], 16: ["whole", 0] };
export function sheet(notes: { step?: string; octave?: number; len: number }[], clef: "G" | "F" | "C" = "G", beats = 4): string {
  let at = 0;
  const line = { G: 2, F: 4, C: 3 }[clef], body = notes.map((n) => {
    const [type, dot] = TYPE[n.len], a = at, b = at + n.len; at = b;
    const beam = n.len <= 3 && n.step ? (a % 4 === 0 && b % 4 !== 0 ? "begin" : a % 4 !== 0 && b % 4 === 0 ? "end" : a % 4 !== 0 ? "continue" : "") : "";
    return `<note>${n.step ? `<pitch><step>${n.step}</step><octave>${n.octave}</octave></pitch>` : "<rest/>"}<duration>${n.len}</duration><voice>1</voice><type>${type}</type>${dot ? "<dot/>" : ""}${beam ? `<beam number="1">${beam}</beam>` : ""}</note>`;
  }).join("");
  return `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name></part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>${beats}</beats><beat-type>4</beat-type></time><clef><sign>${clef}</sign><line>${line}</line></clef></attributes>${body}<barline location="right"><bar-style>light-heavy</bar-style></barline></measure></part></score-partwise>`;
}
const spell = (key: string) => { const s = STEPS.indexOf(key[0]), o = Number(key.slice(1)); return { step: key[0], octave: o, midi: 12 * (o + 1) + SEMI[s], name: SOL[s] }; };
const span = (from: string, to: string) => { const out: string[] = [], at = (k: string) => Number(k.slice(1)) * 7 + STEPS.indexOf(k[0]); for (let i = at(from); i <= at(to); i++) out.push(STEPS[i % 7] + Math.floor(i / 7)); return out; };
const ranges = { G: span("D4", "A5"), F: span("C2", "D4"), C: span("C3", "D5") };

export function readQuestion(kind: "read" | "clef", miss: Record<string, number>, r = Math.random): Question {
  const clef = kind === "read" ? "G" : pick<"F" | "C">(["F", "F", "C"], r), k = weighted(ranges[clef].map((x) => clef + x), miss, r), n = spell(k.slice(1));
  return { kind, key: k, ask: "이 음의 이름은?", xml: sheet([{ ...n, len: 16 }], clef), options: SOL.map((label) => ({ label })), answer: SOL.indexOf(n.name), play: [{ midi: n.midi, at: 0, dur: 1.2 }] };
}
const cells = [[4], [2, 2], [3, 1], [1, 1, 2], [2, 1, 1], [1, 1, 1, 1], [8], [6, 2]];
const bar = (r: () => number) => { const out: number[] = []; let left = 16; while (left) { const c = pick(cells.filter((x) => x.reduce((a, b) => a + b, 0) <= left), r); out.push(...c); left -= c.reduce((a, b) => a + b, 0); } return out; };
export function rhythmQuestion(r = Math.random): Question {
  const set = new Map<string, number[]>(); while (set.size < 3) { const b = bar(r); if (b.length > 3 && b.length < 11) set.set(b.join(), b); }
  const list = [...set.values()], answer = Math.floor(r() * 3), right = list[answer]; let at = 0;
  return { kind: "rhythm", key: right.join(), ask: "들리는 리듬은 어느 것인가요?", options: list.map((b, i) => ({ label: `${i + 1}번`, xml: sheet(b.map((len) => ({ step: "B", octave: 4, len }))) })), answer, play: right.map((len) => { const n = { midi: 71, at: at * 0.18, dur: len * 0.17 }; at += len; return n; }) };
}
/** 들은 리듬을 두드린다. 내 악보의 마디가 있으면 그 리듬을, 없으면 만든 리듬을 낸다. taps 는 첫 음에서 잰 시각(초) */
export function tapQuestion(s?: Score, src?: Src, r = Math.random): Question | null {
  if (!s || !src) { const q = rhythmQuestion(r), right = q.options[q.answer]; return { ...q, kind: "tap", ask: "듣고 똑같이 두드려 보세요", xml: right.xml, options: [], answer: 0, taps: q.play.map((n) => n.at) }; }
  const l = line(s).filter((n) => !n.tieStop), full = s.measures.filter((m) => { const c = l.filter((n) => n.measure === m.index).length; return c >= 3 && c <= 12; }); if (!full.length) return null;
  const m = pick(full, r), ns = l.filter((n) => n.measure === m.index), t0 = ns[0].at, sec = 0.72;
  return { kind: "tap", key: `${src.score}:${m.index}`, ask: "듣고 똑같이 두드려 보세요", options: [], answer: 0, play: ns.map((n) => ({ midi: n.midi!, at: (n.at - t0) * sec, dur: n.dur * sec * 0.9 })), taps: ns.map((n) => (n.at - t0) * sec), source: { ...src, part: 0, measure: m.index } };
}
/** 두드린 시각을 첫 음에 맞춰 견준다. off 는 음마다 어긋난 초, 수가 모자라거나 남으면 null 이 섞인다 */
export function judgeTaps(want: number[], got: number[]): { ok: boolean; off: (number | null)[]; extra: number } {
  if (!got.length) return { ok: false, off: want.map(() => null), extra: 0 };
  const g = got.map((x) => x - got[0]), used = new Set<number>(), least = Math.min(...want.slice(1).map((x, i) => x - want[i]), 0.5), room = Math.min(0.16, Math.max(0.07, least * 0.45));
  const off = want.map((w) => { let best = -1; g.forEach((x, i) => { if (!used.has(i) && Math.abs(x - w) <= Math.max(room, 0.2) && (best < 0 || Math.abs(x - w) < Math.abs(g[best] - w))) best = i; }); if (best < 0) return null; used.add(best); return g[best] - w; });
  return { ok: off.every((d) => d !== null && Math.abs(d) <= room) && used.size === g.length, off, extra: g.length - used.size };
}
const gaps = ["같은 음", "단2도", "장2도", "단3도", "장3도", "완전4도", "증4도", "완전5도", "단6도", "장6도", "단7도", "장7도", "옥타브"];
interface Src { version: string; score: string; title: string }
const line = (s: Score) => s.notes.filter((n) => n.part === 0 && n.midi !== null && !n.chord && !n.grace && n.voice === (s.notes.find((x) => x.part === 0 && x.midi !== null)?.voice ?? n.voice));
const label = (n: Note) => `${SOL[STEPS.indexOf(n.pitch!.step)]}${n.pitch!.alter === 1 ? "♯" : n.pitch!.alter === -1 ? "♭" : ""}`;
/** 내 악보의 음 하나를 읽는다. name 은 고정도나 이동도로 읽은 이름이다 */
export function mineQuestion(s: Score, src: Src, name: (m: number) => string, miss: Record<string, number>, r = Math.random): Question | null {
  const l = line(s).filter((n) => !n.tieStop); if (!l.length) return null;
  const by = new Map(l.map((n) => [String(n.midi), n])), k = weighted([...by.keys()], miss, r), n = pick(l.filter((x) => String(x.midi) === k), r), right = name(n.midi!), all = [...new Set([right, ...shuffle([...new Set(l.map((x) => name(x.midi!)))], r), ...SOL])].slice(0, 7), opts = all.sort((a, b) => SOL.indexOf(a[0]) - SOL.indexOf(b[0]) || a.length - b.length);
  return { kind: "mine", key: k, ask: "표시한 음의 계이름은?", options: opts.map((label) => ({ label })), answer: opts.indexOf(right), play: [{ midi: n.midi!, at: 0, dur: 1.2 }], source: { ...src, part: 0, measure: n.measure, note: n.id } };
}
/** 고른 구간의 음만 남긴 악보. 문제를 그 안에서만 낸다 */
export const within = (s: Score, from: number, to: number): Score => ({ ...s, notes: s.notes.filter((n) => n.measure >= from && n.measure <= to), measures: s.measures.filter((m) => m.index >= from && m.index <= to) });
/** 내 악보의 음 하나를 가리고 묻는다 */
export function blankQuestion(s: Score, src: Src, name: (m: number) => string, r = Math.random): Question | null {
  const l = line(s).filter((n) => !n.tieStop), n = l.length > 4 ? pick(l.slice(1, -1), r) : undefined; if (!n) return null;
  const near = shuffle([-5, -4, -3, -2, -1, 1, 2, 3, 4, 5].map((d) => n.midi! + d), r).slice(0, 3), opts = shuffle([n.midi!, ...near], r), ms = l.filter((x) => x.measure === n.measure);
  return { kind: "blank", key: String(n.midi), ask: "가린 음은 무엇일까요?", options: opts.map((m) => ({ label: name(m), midi: m })), answer: opts.indexOf(n.midi!), play: ms.map((x) => ({ midi: x.midi!, at: x.at * 0.7, dur: x.dur * 0.66 })), source: { ...src, part: 0, measure: n.measure, note: n.id, hide: n.id } };
}
export function leapQuestion(s: Score, src: Src, r = Math.random): Question | null {
  const l = line(s), pairs = l.slice(0, -1).map((a, i) => [a, l[i + 1]] as const).filter(([a, b]) => { const d = Math.abs(a.midi! - b.midi!); return d >= 3 && d <= 12 && b.measure - a.measure <= 1; }); if (!pairs.length) return null;
  const [a, b] = pick(pairs, r), d = Math.abs(a.midi! - b.midi!), opts = shuffle([d, ...shuffle([3, 4, 5, 7, 8, 9, 12].filter((x) => x !== d), r).slice(0, 3)], r);
  return { kind: "leap", key: String(d), ask: `${label(a)}에서 ${label(b)}까지는 몇 도인가요?`, options: opts.map((x) => ({ label: gaps[x] })), answer: opts.indexOf(d), play: [{ midi: a.midi!, at: 0, dur: 0.7 }, { midi: b.midi!, at: 0.75, dur: 1 }], source: { ...src, part: 0, measure: a.measure, to: b.measure, note: b.id } };
}
/** 보고 외워 켜기. 답은 스스로 매긴다 */
export function memoryQuestion(s: Score, src: Src, r = Math.random): Question | null {
  const l = line(s), full = s.measures.filter((m) => l.filter((n) => n.measure === m.index).length >= 2 && l.some((n) => n.measure === m.index + 1)); if (!full.length) return null;
  const m = pick(full, r), ns = l.filter((n) => n.measure === m.index || n.measure === m.index + 1), t = (n: Note) => (n.measure === m.index ? 0 : m.len) + n.at;
  return { kind: "memory", key: `${src.score}:${m.index}`, ask: "두 마디를 보고 외운 뒤 가리고 켜 보세요", options: [{ label: "외워서 켰어요" }, { label: "아직이에요" }], answer: 0, play: ns.map((n) => ({ midi: n.midi!, at: t(n) * 0.7, dur: n.dur * 0.66 })), source: { ...src, part: 0, measure: m.index, to: m.index + 1 } };
}
