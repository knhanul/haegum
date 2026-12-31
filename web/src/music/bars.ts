import { kid, readScore, type Score } from "./model";

/** 마디를 음 단위로 풀었다가 다시 쓴다. 보표나 음을 골라 새 파트로 옮길 때 박이 밀리지 않게 하는 바탕이다 */
export const NS = (d: Document) => d.documentElement.namespaceURI;
export function make(d: Document, name: string, text = "", attrs: Record<string, string> = {}, ...sub: Element[]) { const e = d.createElementNS(NS(d), name); if (text) e.textContent = text; for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...sub); return e; }
export const all = (e: Element | Document, n: string) => Array.from(e.getElementsByTagNameNS("*", n));
export const kids = (e: Element, n: string) => Array.from(e.children).filter((c) => c.localName === n);
export const num = (e: Element | null, n: string) => Number(kid(e, n)?.textContent ?? 0) || 0;

const ORDER = ["grace", "cue", "chord", "pitch", "unpitched", "rest", "duration", "tie", "instrument", "footnote", "level", "voice", "type", "dot", "accidental", "time-modification", "stem", "notehead", "notehead-text", "staff", "beam", "notations", "lyric", "play", "listen"];
/** 음표 안의 차례를 지켜 넣는다 */
export function into(note: Element, e: Element) { const at = ORDER.indexOf(e.localName); note.insertBefore(e, Array.from(note.children).find((c) => ORDER.indexOf(c.localName) > at) ?? null); }
export const notations = (note: Element, box: "technical" | "articulations") => { const d = note.ownerDocument; let n = kid(note, "notations"); if (!n) { n = make(d, "notations"); into(note, n); } let t = kid(n, box); if (!t) { t = make(d, box); n.append(t); } return t; };

interface Item { at: number; dur: number; voice: string; staff: number; els: Element[] } // els: 앞꾸밈음과 화음까지 한 덩어리
interface Bar { items: Item[]; marks: { at: number; el: Element }[]; attrs: Element[]; ends: Element[]; len: number; div: number }
/** 한 마디를 덩어리로 푼다. keep 이 거짓인 음은 뺀다. 화음의 첫 음이 빠지면 다음 음이 첫 음이 된다 */
export function openBar(m: Element, div0: number, keep: (note: Element) => boolean): Bar {
  let at = 0, div = div0, end = 0, wait: Element[] = [];
  const b: Bar = { items: [], marks: [], attrs: [], ends: [], len: 0, div: div0 };
  let cur: Item | null = null;
  for (const e of Array.from(m.children)) switch (e.localName) {
    case "attributes": div = num(e, "divisions") || div; b.attrs.push(e); break;
    case "backup": at -= num(e, "duration"); break;
    case "forward": at += num(e, "duration"); end = Math.max(end, at); break;
    case "barline": b.ends.push(e); break;
    case "note": {
      if (kid(e, "grace")) { if (keep(e)) wait.push(e); break; }
      const dur = num(e, "duration");
      if (!kid(e, "chord")) { cur = { at, dur, voice: kid(e, "voice")?.textContent?.trim() || "1", staff: num(e, "staff") || 1, els: [...wait] }; wait = []; b.items.push(cur); at += dur; end = Math.max(end, at); }
      if (keep(e) && cur) cur.els.push(e);
      break;
    }
    default: b.marks.push({ at, el: e });
  }
  b.items = b.items.filter((i) => i.els.length); b.len = end; b.div = div;
  for (const i of b.items) { const real = i.els.filter((e) => !kid(e, "grace")); real.forEach((e, k) => { const c = kid(e, "chord"); if (k === 0) c?.remove(); }); }
  return b;
}
const SIZES: [number, string, number][] = [[4, "whole", 0], [3, "half", 1], [2, "half", 0], [1.5, "quarter", 1], [1, "quarter", 0], [0.75, "eighth", 1], [0.5, "eighth", 0], [0.25, "16th", 0], [0.125, "32nd", 0]];
/** 빈 길이를 쉼표로 채운다. 나눌 수 없는 길이(셋잇단음 자리)는 보이지 않는 자리로 둔다 */
export function fill(d: Document, ticks: number, div: number, voice: string, staff: number): Element[] {
  const out: Element[] = []; let left = ticks;
  for (let r = ticks; r > 1e-6; ) { const s = SIZES.find(([q]) => q * div <= r + 1e-6 && Number.isInteger(q * div)); if (!s) return [make(d, "forward", "", {}, make(d, "duration", String(ticks)), make(d, "voice", voice), ...(staff ? [make(d, "staff", String(staff))] : []))]; r -= s[0] * div; }
  while (left > 0) {
    const s = SIZES.find(([q]) => q * div <= left + 1e-6 && Number.isInteger(q * div))!;
    out.push(make(d, "note", "", {}, make(d, "rest"), make(d, "duration", String(s[0] * div)), make(d, "voice", voice), make(d, "type", s[1]), ...(s[2] ? [make(d, "dot")] : []), ...(staff ? [make(d, "staff", String(staff))] : []))); left -= s[0] * div;
  }
  return out;
}
export const wholeRest = (d: Document, ticks: number, voice: string, staff: number) => make(d, "note", "", {}, make(d, "rest", "", { measure: "yes" }), make(d, "duration", String(ticks)), make(d, "voice", voice), ...(staff ? [make(d, "staff", String(staff))] : []));

/** 푼 마디를 한 보표로 다시 쓴다. scale 은 박 단위가 다른 파트를 합칠 때 곱하는 수, staff 0 이면 보표 번호를 적지 않는다 */
export function writeStaff(d: Document, b: Bar, o: { staff: number; voice: number; scale: number; len: number; marks: boolean }): { els: Element[]; end: number } {
  const voices = [...new Set(b.items.map((i) => i.voice))].filter((v) => b.items.some((i) => i.voice === v && i.els.some((e) => kid(e, "pitch")))), els: Element[] = [], marks = o.marks ? [...b.marks].sort((x, y) => x.at - y.at) : [];
  if (!voices.length) return { els: [...marks.map((m) => m.el), wholeRest(d, o.len, String(o.voice), o.staff)], end: o.len };
  let end = 0;
  voices.forEach((v, vi) => {
    const name = String(o.voice + vi); let at = 0;
    if (vi) els.push(make(d, "backup", "", {}, make(d, "duration", String(end))));
    const gap = (to: number) => { if (to > at) { els.push(...(vi ? [make(d, "forward", "", {}, make(d, "duration", String(to - at)))] : fill(d, to - at, b.div * o.scale, name, o.staff))); at = to; } };
    for (const i of b.items.filter((x) => x.voice === v).sort((x, y) => x.at - y.at)) {
      gap(Math.round(i.at * o.scale));
      if (!vi) while (marks.length && marks[0].at <= i.at) els.push(marks.shift()!.el);
      for (const e of i.els) {
        const du = kid(e, "duration"); if (du) du.textContent = String(Math.round(Number(du.textContent) * o.scale));
        kid(e, "voice")?.remove(); into(e, make(d, "voice", name)); kid(e, "staff")?.remove(); if (o.staff) into(e, make(d, "staff", String(o.staff)));
        els.push(e);
      }
      at += Math.round(i.dur * o.scale);
    }
    if (!vi) { gap(o.len); while (marks.length) els.push(marks.shift()!.el); }
    end = Math.max(at, end); if (vi && at < end) { els.push(make(d, "forward", "", {}, make(d, "duration", String(end - at)))); }
  });
  return { els, end };
}
/** 파트의 박 단위를 마디마다 알아 둔다 */
export function divs(part: Element): number[] { let v = 1; return kids(part, "measure").map((m) => { const was = v; for (const a of kids(m, "attributes")) v = num(a, "divisions") || v; return kids(m, "attributes").some((a) => num(a, "divisions")) ? v : was; }); }
export const stavesOf = (part: Element) => Math.max(1, ...all(part, "staves").map((e) => Number(e.textContent) || 1));

export const clefEl = (d: Document, c: "G" | "F", n = 0) => make(d, "clef", "", n ? { number: String(n) } : {}, make(d, "sign", c), make(d, "line", c === "G" ? "2" : "4"));
const ATTR = ["divisions", "key", "time", "staves", "part-symbol", "instruments", "clef", "staff-details", "transpose", "directive", "measure-style"];
export function putAttr(a: Element, e: Element) { const at = ATTR.indexOf(e.localName); a.insertBefore(e, Array.from(a.children).find((c) => ATTR.indexOf(c.localName) > at) ?? null); }
export const attrsOf = (m: Element) => { let a = kid(m, "attributes"); if (!a) { a = make(m.ownerDocument, "attributes"); m.prepend(a); } return a; };

/** 보표 하나 또는 고른 음만 남긴 새 파트. 원래 파트는 그대로 둔다 */
export function pickPart(part: Element, id: string, keep: (note: Element) => boolean, o: { clef?: "G" | "F"; marks: boolean; lens: (measure: number) => number }): Element {
  const d = part.ownerDocument, dv = divs(part), p = part.cloneNode(false) as Element; p.setAttribute("id", id);
  kids(part, "measure").forEach((m, i) => {
    const c = m.cloneNode(true) as Element, b = openBar(c, dv[i], keep), out = m.cloneNode(false) as Element, len = Math.max(b.len, Math.round(o.lens(i) * b.div));
    for (const a of b.attrs) for (const e of Array.from(a.children)) if (["staves", "part-symbol", "staff-details"].includes(e.localName) || (e.localName === "clef" && (o.clef || (e.getAttribute("number") ?? "1") !== "1"))) e.remove(); else e.removeAttribute("number");
    const w = writeStaff(d, b, { staff: 0, voice: 1, scale: 1, len, marks: o.marks }), left = b.ends.filter((e) => e.getAttribute("location") === "left"), right = b.ends.filter((e) => e.getAttribute("location") !== "left");
    out.append(...left, ...b.attrs.filter((a) => a.children.length), ...w.els, ...right);
    if (i === 0 && o.clef) putAttr(attrsOf(out), clefEl(d, o.clef));
    p.append(out);
  });
  return p;
}
/** 두 파트를 큰보표 하나로 합친다. 위가 오른손, 아래가 왼손이다 */
export function grandStaff(right: Element, left: Element, id: string, lens: (measure: number) => number): Element {
  const d = right.ownerDocument, dr = divs(right), dl = divs(left), lm = kids(left, "measure"), p = right.cloneNode(false) as Element; p.setAttribute("id", id);
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a), div = [...dr, ...dl].reduce((a, b) => (a * b) / gcd(a, b), 1);
  kids(right, "measure").forEach((m, i) => {
    const a = openBar(m.cloneNode(true) as Element, dr[i], () => true), b = lm[i] ? openBar(lm[i].cloneNode(true) as Element, dl[i], () => true) : null, out = m.cloneNode(false) as Element;
    const len = Math.max(Math.round((a.len / dr[i]) * div), Math.round(lens(i) * div));
    for (const x of a.attrs) for (const e of Array.from(x.children)) if (["divisions", "staves", "clef"].includes(e.localName)) e.remove();
    if (i === 0) { const at = a.attrs[0] ?? make(d, "attributes"); if (!a.attrs.length) a.attrs.push(at); putAttr(at, make(d, "divisions", String(div))); putAttr(at, make(d, "staves", "2")); putAttr(at, clefEl(d, "G", 1)); putAttr(at, clefEl(d, "F", 2)); }
    const r = writeStaff(d, a, { staff: 1, voice: 1, scale: div / dr[i], len, marks: true }), l = b ? writeStaff(d, b, { staff: 2, voice: 5, scale: div / dl[i], len, marks: false }) : { els: [wholeRest(d, len, "5", 2)], end: len };
    out.append(...a.ends.filter((e) => e.getAttribute("location") === "left"), ...a.attrs.filter((x) => x.children.length), ...r.els, make(d, "backup", "", {}, make(d, "duration", String(r.end))), ...l.els, ...a.ends.filter((e) => e.getAttribute("location") !== "left"));
    p.append(out);
  });
  return p;
}
export const barLens = (s: Score) => (i: number) => s.measures[i]?.len || s.measures[i]?.nominal || 4;

/** 다른 악보에서 가져온 파트나 빈 파트를 이 곡의 마디 수에 맞춘다. 음은 고치지 않는다 */
export function fitPart(s: Score, id: string, from: { xml: string; part: number } | null, clef: "G" | "F"): { el: Element; notes: string[] } {
  const d = s.doc, len = barLens(s), said: string[] = [], p = make(d, "part", "", { id }), other = from ? readScore(from.xml) : null, src = other ? kids(other.doc.documentElement, "part")[from!.part] : null, ms = src ? kids(src, "measure") : [];
  if (other && other.measures.length !== s.measures.length) said.push(`가져온 성부는 ${other.measures.length}마디이고 이 곡은 ${s.measures.length}마디입니다`);
  const off = other ? s.measures.flatMap((m, i) => (other.measures[i] && Math.abs(other.measures[i].len - m.len) > 0.01 ? [m.label] : [])) : [];
  if (off.length) said.push(`마디 길이가 다른 곳: ${off.slice(0, 8).join(", ")}마디${off.length > 8 ? ` 외 ${off.length - 8}곳` : ""}`);
  if (other && other.measures[0]?.fifths !== s.measures[0]?.fifths) said.push("조표가 이 곡과 다릅니다");
  const dv = src ? divs(src) : [], fifths = (i: number) => s.measures[i].fifths;
  s.measures.forEach((m, i) => {
    const e = make(d, "measure", "", { number: m.label, ...(m.implicit ? { implicit: "yes" } : {}) });
    if (ms[i]) { for (const c of Array.from(ms[i].children)) if (!["direction", "sound", "barline", "print", "harmony"].includes(c.localName)) { const n = d.importNode(c, true) as Element; if (n.localName === "note") { const was = n.getAttribute("id"); if (was) n.setAttribute("id", `${id}-${was}`); } e.append(n); } if (i === 0 && !num(kid(e, "attributes"), "divisions")) putAttr(attrsOf(e), make(d, "divisions", String(dv[0]))); }
    else {
      const div = src ? dv.at(-1)! : 4; if (i === 0 || (!src && (fifths(i) !== fifths(i - 1) || m.beats !== s.measures[i - 1].beats || m.beatType !== s.measures[i - 1].beatType))) { const a = attrsOf(e); if (i === 0) putAttr(a, make(d, "divisions", String(div))); putAttr(a, make(d, "key", "", {}, make(d, "fifths", String(fifths(i))))); putAttr(a, make(d, "time", "", {}, make(d, "beats", String(m.beats)), make(d, "beat-type", String(m.beatType)))); if (i === 0) putAttr(a, clefEl(d, clef)); }
      e.append(wholeRest(d, Math.round(len(i) * div), "1", 0));
    }
    p.append(e);
  });
  return { el: p, notes: said };
}
