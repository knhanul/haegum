import { EPS, keyAlter, kid, parseXml, pulseOf, readScore, serialize, toMidi, type Note, type Pitch, type Score } from "./model";

/** MusicXML 문서를 직접 고친다. 되돌리기는 문서 전체를 글로 저장해 두는 방식이라 어떤 편집이든 정확히 돌아간다 */
export const TYPES = ["whole", "half", "quarter", "eighth", "16th", "32nd"] as const;
export type NoteType = (typeof TYPES)[number];
export const typeNames: Record<NoteType, string> = { whole: "온", half: "2분", quarter: "4분", eighth: "8분", "16th": "16분", "32nd": "32분" };
export const typeLen = (t: string, dots = 0, tuplet: [number, number] | null = null) => ((4 / 2 ** Math.max(0, TYPES.indexOf(t as NoteType))) * (2 - 1 / 2 ** dots) * (tuplet?.[1] ?? 1)) / (tuplet?.[0] ?? 1);

const ORDER = ["grace", "cue", "chord", "pitch", "unpitched", "rest", "duration", "tie", "instrument", "voice", "type", "dot", "accidental", "time-modification", "stem", "notehead", "staff", "beam", "notations", "lyric"];
/** 규격이 정한 순서에 맞게 넣는다 */
function put(note: Element, el: Element) {
  const at = ORDER.indexOf(el.localName);
  const next = Array.from(note.children).find((c) => ORDER.indexOf(c.localName) > at);
  note.insertBefore(el, next ?? null);
}
function make(doc: Document, name: string, text = "", attrs: Record<string, string> = {}, ...sub: Element[]) {
  const e = doc.createElementNS(doc.documentElement.namespaceURI, name);
  if (text) e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...sub);
  return e;
}
const drop = (e: Element, ...names: string[]) => Array.from(e.children).filter((c) => names.includes(c.localName)).forEach((c) => c.remove());
const pitchEl = (doc: Document, p: Pitch) => make(doc, "pitch", "", {}, make(doc, "step", p.step), ...(p.alter ? [make(doc, "alter", String(p.alter))] : []), make(doc, "octave", String(p.octave)));
const LETTERS = "CDEFGAB";
/** 음높이를 악보에 적을 이름으로. 조표에 있는 이름을 먼저 고른다 */
export function spell(midi: number, fifths: number): Pitch {
  const all = LETTERS.split("").flatMap((step) => [-1, 0, 1].map((alter) => { const base = toMidi({ step, alter, octave: 0 }); return { step, alter, octave: Math.round((midi - base) / 12), ok: (((midi - base) % 12) + 12) % 12 === 0 }; })).filter((p) => p.ok);
  const cost = (p: Pitch) => (p.alter === keyAlter(p.step, fifths) ? 0 : 2) + Math.abs(p.alter) + (p.alter && Math.sign(p.alter) !== (fifths < 0 ? -1 : 1) ? 0.5 : 0);
  const { step, alter, octave } = all.sort((a, b) => cost(a) - cost(b))[0];
  return { step, alter, octave };
}

export class Editor {
  score: Score;
  private past: string[] = [];
  private future: string[] = [];
  private seq = 0;
  constructor(xml: string) { this.score = readScore(xml); }
  get xml() { return serialize(this.score.doc); }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  private load(xml: string) { this.score = readScore(parseXml(xml)); }
  undo() { const x = this.past.pop(); if (x) { this.future.push(this.xml); this.load(x); } }
  redo() { const x = this.future.pop(); if (x) { this.past.push(this.xml); this.load(x); } }
  /** 한 번의 편집. 실패하면 문서를 그대로 둔다 */
  private run<T>(fn: () => T): T {
    const before = this.xml;
    try {
      const r = fn();
      this.score = readScore(this.score.doc);
      this.past.push(before);
      if (this.past.length > 200) this.past.shift();
      this.future = [];
      return r;
    } catch (e) { this.load(before); throw e; }
  }
  private get(id: string): Note { const n = this.score.notes.find((x) => x.id === id); if (!n) throw new Error("고칠 음을 찾지 못했습니다."); return n; }
  private id() { let s: string; do s = `e${Date.now().toString(36)}${(this.seq++).toString(36)}`; while (this.score.notes.some((n) => n.id === s)); return s; }

  private div(n: { el: Element }) {
    // 이 음이 쓰는 divisions: 같은 파트에서 앞쪽으로 가장 가까운 값
    const part = n.el.closest("part")!;
    let v = 1;
    for (const e of Array.from(part.getElementsByTagNameNS("*", "divisions"))) { if (n.el.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) break; v = Number(e.textContent) || v; }
    return v;
  }
  /** 길이를 정수로 적을 수 있게 파트의 분할 단위를 키운다 */
  private units(n: { el: Element }, len: number) {
    const d = this.div(n);
    if (Math.abs(len * d - Math.round(len * d)) < 1e-6) return Math.round(len * d);
    const k = [2, 3, 4, 6, 8, 12, 16, 24, 48].find((x) => Math.abs(len * d * x - Math.round(len * d * x)) < 1e-6);
    if (!k) throw new Error("이 길이는 적을 수 없습니다.");
    for (const e of Array.from(n.el.closest("part")!.querySelectorAll("divisions, duration"))) e.textContent = String(Number(e.textContent) * k);
    return Math.round(len * d * k);
  }
  private tidy(n: { el: Element }) { const m = n.el.closest("measure"); if (m) this.tidyMeasure(m); }
  /** 고친 마디의 임시표와 꼬리 묶음을 다시 정한다 */
  tidyMeasure(el: Element, s = readScore(this.score.doc)) {
    const index = Array.from(el.parentElement!.children).filter((c) => c.localName === "measure").indexOf(el), m = s.measures[index];
    const mine = s.notes.filter((n) => n.el.parentElement === el);
    const state = new Map<string, number>();
    for (const n of [...mine].sort((a, b) => a.at - b.at)) {
      drop(n.el, "accidental");
      if (!n.pitch) continue;
      const key = `${n.staff}${n.pitch.step}${n.pitch.octave}`, now = state.get(key) ?? keyAlter(n.pitch.step, m.fifths);
      if (n.pitch.alter !== now) {
        if (!n.tieStop) put(n.el, make(s.doc, "accidental", ({ "-2": "flat-flat", "-1": "flat", "0": "natural", "1": "sharp", "2": "double-sharp" } as Record<string, string>)[n.pitch.alter] ?? "natural"));
        state.set(key, n.pitch.alter);
      }
    }
    const p = pulseOf(m);
    for (const v of new Set(mine.map((n) => n.voice))) {
      const line = mine.filter((n) => n.voice === v && !n.chord && !n.grace);
      line.forEach((n) => drop(n.el, "beam"));
      const small = (n: Note) => n.pitch !== null && TYPES.indexOf(n.type as NoteType) >= 3;
      let g: Note[] = [];
      const flush = () => { if (g.length > 1) g.forEach((n, i) => put(n.el, make(s.doc, "beam", i === 0 ? "begin" : i === g.length - 1 ? "end" : "continue", { number: "1" }))); g = []; };
      for (const n of line) {
        if (!small(n) || (g.length && Math.floor(g[0].at / p + EPS) !== Math.floor(n.at / p + EPS))) flush();
        if (small(n)) g.push(n);
      }
      flush();
    }
  }

  setPitch(id: string, p: Pitch) { this.run(() => { const n = this.get(id); this.detach(n); drop(n.el, "pitch", "rest", "unpitched"); put(n.el, pitchEl(this.score.doc, p)); this.tidy(n); }); }
  /** 악보의 칸을 따라 옮긴다. 조표를 따른다 */
  step(id: string, by: number) {
    const n = this.get(id);
    if (!n.pitch) return;
    const i = LETTERS.indexOf(n.pitch.step) + n.pitch.octave * 7 + by, step = LETTERS[((i % 7) + 7) % 7];
    this.setPitch(id, { step, alter: keyAlter(step, this.score.measures[n.measure].fifths), octave: Math.floor(i / 7) });
  }
  octave(id: string, by: number) { const n = this.get(id); if (n.pitch) this.setPitch(id, { ...n.pitch, octave: n.pitch.octave + by }); }
  alter(id: string, a: number) { const n = this.get(id); if (n.pitch) this.setPitch(id, { ...n.pitch, alter: a }); }
  setMidi(id: string, midi: number) { this.setPitch(id, spell(midi, this.score.measures[this.get(id).measure].fifths)); }
  toRest(id: string) { this.run(() => { const n = this.get(id); this.detach(n); drop(n.el, "pitch", "notations", "accidental"); put(n.el, make(this.score.doc, "rest")); this.tidy(n); }); }

  setLength(id: string, type: NoteType, dots = 0, triplet = false) {
    this.run(() => {
      const n = this.get(id), d = this.score.doc, t: [number, number] | null = triplet ? [3, 2] : null;
      const len = String(this.units(n, typeLen(type, dots, t)));
      const chord = this.chordOf(n);
      for (const x of chord) {
        drop(x.el, "duration", "type", "dot", "time-modification");
        x.el.querySelectorAll("tuplet").forEach((e) => e.remove());
        put(x.el, make(d, "duration", len));
        put(x.el, make(d, "type", type));
        for (let i = 0; i < dots; i++) put(x.el, make(d, "dot"));
        if (t) put(x.el, make(d, "time-modification", "", {}, make(d, "actual-notes", "3"), make(d, "normal-notes", "2")));
      }
      this.tidy(n);
    });
  }
  private chordOf(n: Note) { return this.score.notes.filter((x) => x.part === n.part && x.measure === n.measure && x.voice === n.voice && x.grace === n.grace && Math.abs(x.at - n.at) < EPS); }

  /** id 음 뒤에(비면 마디 맨 앞에) 새 음이나 쉼표를 넣고 새 id 를 준다 */
  insert(after: string | { measure: number; part: number }, pitch: Pitch | null, type: NoteType, dots = 0): string {
    return this.run(() => {
      const d = this.score.doc, id = this.id();
      const el = make(d, "note", "", { id }, pitch ? pitchEl(d, pitch) : make(d, "rest"), make(d, "duration", "1"));
      let voice = "1";
      if (typeof after === "string") {
        const n = this.get(after), last = this.chordOf(n).at(-1)!;
        voice = n.voice;
        last.el.after(el);
      } else {
        const m = this.measureEl(after.part, after.measure);
        const first = Array.from(m.children).find((c) => c.localName === "note" || c.localName === "backup");
        m.insertBefore(el, first ?? Array.from(m.children).find((c) => c.localName === "barline" && c.getAttribute("location") !== "left") ?? null);
      }
      put(el, make(d, "voice", voice));
      put(el, make(d, "type", type));
      for (let i = 0; i < dots; i++) put(el, make(d, "dot"));
      kid(el, "duration")!.textContent = String(this.units({ el }, typeLen(type, dots)));
      this.tidyMeasure(el.parentElement!);
      return id;
    });
  }
  remove(id: string) {
    this.run(() => {
      const n = this.get(id), m = n.el.parentElement!;
      this.detach(n);
      const chord = this.chordOf(n);
      if (chord.length > 1 && !n.chord) drop(chord.find((x) => x !== n)!.el, "chord");
      n.el.remove();
      this.tidyMeasure(m);
    });
  }
  /** 이 음에 걸린 붙임줄을 양쪽에서 푼다 */
  private detach(n: Note) {
    const cut = (x: Note, kind: "start" | "stop") => {
      Array.from(x.el.children).filter((c) => c.localName === "tie" && c.getAttribute("type") === kind).forEach((c) => c.remove());
      x.el.querySelectorAll(`tied[type=${kind}]`).forEach((e) => e.remove());
    };
    if (n.tieStart) { cut(n, "start"); const m = this.nextOf(n); if (m?.tieStop) cut(m, "stop"); }
    if (n.tieStop) { cut(n, "stop"); const m = this.score.notes.find((x) => x.tieStart && this.nextOf(x) === n); if (m) cut(m, "start"); }
  }
  private nextOf(n: Note) { const l = this.score.notes.filter((x) => x.part === n.part && x.voice === n.voice && !x.grace && (x.measure > n.measure || (x.measure === n.measure && x.at > n.at + EPS))); const f = l[0]; return f && l.find((x) => x.measure === f.measure && Math.abs(x.at - f.at) < EPS && x.midi === n.midi); }
  private notations(el: Element) { let e = kid(el, "notations"); if (!e) { e = make(this.score.doc, "notations"); put(el, e); } return e; }
  toggleTie(id: string) {
    this.run(() => {
      const n = this.get(id), d = this.score.doc;
      if (n.tieStart) { const next = this.nextOf(n); this.detach({ ...n, tieStop: false }); if (next) this.tidy(next); return; }
      const next = n.midi === null ? undefined : this.nextOf(n);
      if (!next) throw new Error("바로 뒤에 같은 높이의 음이 있어야 붙임줄을 걸 수 있습니다.");
      put(n.el, make(d, "tie", "", { type: "start" })); put(next.el, make(d, "tie", "", { type: "stop" }));
      this.notations(n.el).append(make(d, "tied", "", { type: "start" })); this.notations(next.el).append(make(d, "tied", "", { type: "stop" }));
    });
  }
  toggleSlur(from: string, to: string) {
    this.run(() => {
      const a = this.get(from), b = this.get(to), d = this.score.doc;
      const has = a.el.querySelector("slur[type=start]"), end = b.el.querySelector("slur[type=stop]");
      if (has && end) { has.remove(); end.remove(); return; }
      if (a === b) throw new Error("이음줄은 두 음 이상을 골라 주세요.");
      this.notations(a.el).append(make(d, "slur", "", { type: "start", number: "1" })); this.notations(b.el).append(make(d, "slur", "", { type: "stop", number: "1" }));
    });
  }

  private measureEl(part: number, index: number) {
    const p = Array.from(this.score.doc.documentElement.children).filter((c) => c.localName === "part")[part];
    const m = Array.from(p?.children ?? []).filter((c) => c.localName === "measure")[index];
    if (!m) throw new Error("고칠 마디를 찾지 못했습니다.");
    return m;
  }
  private eachPart(index: number, fn: (m: Element, part: number) => void) { this.score.parts.forEach((_, p) => fn(this.measureEl(p, index), p)); }
  private attributes(m: Element) { let a = kid(m, "attributes"); if (!a) { a = make(this.score.doc, "attributes"); m.prepend(a); } return a; }
  setTime(index: number, beats: number, beatType: number) {
    this.run(() => this.eachPart(index, (m) => {
      const a = this.attributes(m), d = this.score.doc;
      drop(a, "time");
      const t = make(d, "time", "", {}, make(d, "beats", String(beats)), make(d, "beat-type", String(beatType)));
      a.insertBefore(t, Array.from(a.children).find((c) => !["divisions", "key"].includes(c.localName)) ?? null);
    }));
  }
  setKey(index: number, fifths: number) {
    this.run(() => this.eachPart(index, (m) => {
      const a = this.attributes(m), d = this.score.doc;
      drop(a, "key");
      a.insertBefore(make(d, "key", "", {}, make(d, "fifths", String(fifths))), Array.from(a.children).find((c) => c.localName !== "divisions") ?? null);
      this.tidyMeasure(m);
    }));
  }
  setTempo(index: number, quarter: number) {
    this.run(() => {
      const m = this.measureEl(0, index), d = this.score.doc;
      Array.from(m.children).filter((c) => (c.localName === "direction" && c.querySelector("metronome")) || (c.localName === "sound" && c.hasAttribute("tempo"))).forEach((c) => c.remove());
      const dir = make(d, "direction", "", { placement: "above" }, make(d, "direction-type", "", {}, make(d, "metronome", "", {}, make(d, "beat-unit", "quarter"), make(d, "per-minute", String(quarter)))), make(d, "sound", "", { tempo: String(quarter) }));
      const at = kid(m, "attributes");
      if (at) at.after(dir); else m.prepend(dir);
    });
  }
  /** 반복 시작(left)과 끝(right) */
  setRepeat(index: number, side: "left" | "right", on: boolean) {
    this.run(() => this.eachPart(index, (m) => {
      const d = this.score.doc;
      let b = Array.from(m.children).find((c) => c.localName === "barline" && (c.getAttribute("location") ?? "right") === side);
      if (b) drop(b, "repeat", "bar-style");
      if (on) {
        if (!b) { b = make(d, "barline", "", { location: side }); if (side === "left") m.prepend(b); else m.append(b); }
        b.prepend(make(d, "bar-style", side === "left" ? "heavy-light" : "light-heavy"));
        b.append(make(d, "repeat", "", { direction: side === "left" ? "forward" : "backward" }));
      } else if (b && !b.children.length) b.remove();
    }));
  }
  insertMeasure(index: number) {
    this.run(() => {
      const src = this.score.measures[index];
      this.eachPart(index, (m) => {
        const d = this.score.doc, len = this.units({ el: m }, src.nominal);
        const el = make(d, "measure", "", { number: String(index + 2), id: this.id() }, make(d, "note", "", { id: this.id() }, make(d, "rest", "", { measure: "yes" }), make(d, "duration", String(len)), make(d, "voice", "1")));
        m.after(el);
      });
      this.renumber();
    });
  }
  removeMeasure(index: number) {
    if (this.score.measures.length < 2) throw new Error("마지막 남은 마디는 지울 수 없습니다.");
    this.run(() => {
      this.eachPart(index, (m) => {
        const a = kid(m, "attributes"), next = m.nextElementSibling;
        // 첫 마디의 조표와 박자는 다음 마디로 넘긴다
        if (a && next) {
          const b = this.attributes(next);
          for (const c of Array.from(a.children).reverse()) if (!kid(b, c.localName)) b.prepend(c);
        }
        m.remove();
      });
      this.renumber();
    });
  }
  private renumber() {
    this.score.parts.forEach((_, p) => {
      const list = Array.from(this.measureEl(p, 0).parentElement!.children).filter((c) => c.localName === "measure");
      const first = list[0].getAttribute("implicit") === "yes" ? 0 : 1;
      list.forEach((m, i) => m.setAttribute("number", String(i + first)));
    });
  }
  setTitle(title: string) {
    this.run(() => {
      const root = this.score.doc.documentElement, d = this.score.doc;
      let w = kid(root, "work");
      if (!w) { w = make(d, "work"); root.prepend(w); }
      drop(w, "work-title");
      w.append(make(d, "work-title", title));
    });
  }
}

/** 모든 마디의 임시표와 꼬리 묶음을 조표에 맞춰 다시 정한다 */
export function tidyAll(xml: string): string {
  const e = new Editor(xml);
  for (const m of Array.from(e.score.doc.getElementsByTagNameNS("*", "measure"))) e.tidyMeasure(m, e.score);
  return e.xml;
}

const TONIC = [0, 4, 1, 5, 2, 6, 3]; // 5도씩 갈 때 으뜸음 글자
/** 연습용 조옮김. 새 문서를 돌려주고 원본은 건드리지 않는다. id 는 그대로라 강조와 표시가 이어진다 */
export function transpose(xml: string, semis: number): string {
  if (!semis) return xml;
  const doc = parseXml(xml), s = readScore(doc);
  const shift = (f: number) => { let v = f + 7 * semis; while (v > 6) v -= 12; while (v < -6) v += 12; return v; };
  const letter = (f: number) => TONIC[((f % 7) + 7) % 7];
  for (const n of s.notes) {
    if (!n.pitch) continue;
    const f = s.measures[n.measure].fifths, g = shift(f);
    const move = (((letter(g) - letter(f)) % 7) + 7) % 7;
    const at = LETTERS.indexOf(n.pitch.step) + move, step = LETTERS[at % 7], to = toMidi(n.pitch) + semis;
    let p: Pitch = { step, alter: 0, octave: n.pitch.octave };
    p.octave += Math.round((to - toMidi(p)) / 12);
    p.alter = to - toMidi(p);
    if (Math.abs(p.alter) > 1) p = spell(to, g);
    kid(n.el, "pitch")!.replaceWith(pitchEl(doc, p));
  }
  for (const k of Array.from(doc.getElementsByTagNameNS("*", "fifths"))) k.textContent = String(shift(Number(k.textContent) || 0));
  return tidyAll(serialize(doc));
}

export interface Mark { kind: string; note?: string; m: number; b: number; p?: number; value: string }
/** 내보낼 때 운지·줄·활·메모를 표준 요소로 넣는다. 표준에 없는 표시는 글자로 남긴다 */
export function withMarks(xml: string, marks: Mark[]): string {
  const s = readScore(xml), d = s.doc;
  for (const k of marks) {
    const n = s.notes.find((x) => x.id === k.note) ?? s.notes.find((x) => x.part === (k.p ?? 0) && x.measure === k.m && Math.abs(x.at - k.b) < 0.01 && x.midi !== null);
    if (!n) continue;
    const tech = () => { let e = kid(n.el, "notations"); if (!e) { e = make(d, "notations"); put(n.el, e); } let t = kid(e, "technical"); if (!t) { t = make(d, "technical"); e.append(t); } return t; };
    if (k.kind === "finger") tech().append(make(d, "fingering", k.value));
    else if (k.kind === "string") tech().append(make(d, "string", k.value === "in" ? "2" : "1"));
    else if (k.kind === "bow") tech().append(make(d, k.value === "pull" ? "down-bow" : "up-bow"));
    else n.el.before(make(d, "direction", "", { placement: "below" }, make(d, "direction-type", "", {}, make(d, "words", k.value))));
  }
  return serialize(d);
}

/** 다시 변환했거나 다른 판으로 바꿨을 때 표시를 옮긴다. 같은 자리와 같은 음이 확실한 것만 잇고 나머지는 검토로 보낸다 */
export function reanchor(from: Score, to: Score, anchor: { m: number; b: number; note?: string; p?: number }): { m: number; b: number; note?: string; p?: number } | null {
  const same = to.notes.find((n) => n.id === anchor.note);
  const old = from.notes.find((n) => n.id === anchor.note) ?? from.notes.find((n) => n.measure === anchor.m && Math.abs(n.at - anchor.b) < 0.01 && n.part === (anchor.p ?? 0));
  if (same && old && same.midi === old.midi) return { ...anchor, m: same.measure, b: same.at };
  if (!old) return anchor.note ? null : to.measures[anchor.m] ? anchor : null;
  const hit = to.notes.find((n) => n.part === old.part && n.measure === old.measure && Math.abs(n.at - old.at) < 0.01 && n.midi === old.midi);
  return hit ? { m: hit.measure, b: hit.at, note: hit.id, p: hit.part } : null;
}
