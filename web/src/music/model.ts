/** MusicXML 을 연습에 쓰는 형태로 읽는다. 문서(DOM)가 원본이고, 여기서 만든 값은 언제든 다시 만들 수 있다. 길이의 단위는 4분음표다. */

export interface Pitch { step: string; alter: number; octave: number }
export interface Note {
  id: string; part: number; measure: number; voice: string; staff: number; at: number; dur: number;
  pitch: Pitch | null; midi: number | null; // 쉼표는 null
  tieStart: boolean; tieStop: boolean; slurStart: boolean; slurStop: boolean; grace: boolean; chord: boolean;
  type: string; dots: number; tuplet: [number, number] | null;
  finger: string; string: "" | "in" | "out"; bow: "" | "pull" | "push"; lyric: string; el: Element;
}
export interface Measure {
  index: number; id: string; label: string; implicit: boolean; beats: number; beatType: number; fifths: number;
  len: number; nominal: number; tempos: [number, number][]; tempo: number; // tempo 는 시작할 때의 4분음표 빠르기
  forward: boolean; backward: boolean; times: number; endings: number[]; lastEnding: number;
  marks: Set<Mark>;
}
export type Mark = "segno" | "coda" | "tocoda" | "fine" | "dacapo" | "dalsegno";
export interface Issue { measure: number; kind: "short" | "long" | "accidental" | "octave" | "repeat" | "symbol"; text: string }
export interface Score { doc: Document; title: string; composer: string; parts: { id: string; name: string; program: number | null }[]; measures: Measure[]; notes: Note[]; tempoGiven: boolean; issues: Issue[] }

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const DEFAULT_TEMPO = 80;
export const toMidi = (p: Pitch) => 12 * (p.octave + 1) + STEP[p.step] + p.alter;
export const EPS = 1e-6;

const kids = (e: Element, name: string) => Array.from(e.children).filter((c) => c.localName === name);
export const kid = (e: Element | null | undefined, name: string) => (e ? Array.from(e.children).find((c) => c.localName === name) ?? null : null);
const text = (e: Element | null | undefined, name: string) => kid(e, name)?.textContent?.trim() ?? "";
const num = (e: Element | null | undefined, name: string, def = 0) => { const v = parseFloat(text(e, name)); return Number.isFinite(v) ? v : def; };

export function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml.replace(/<!DOCTYPE[^>[]*(\[[^\]]*\])?[^>]*>/i, ""), "application/xml");
  if (doc.getElementsByTagName("parsererror").length || doc.documentElement.localName !== "score-partwise") throw new Error("악보 파일을 읽지 못했습니다.");
  return doc;
}
export const serialize = (doc: Document) => {
  const s = new XMLSerializer().serializeToString(doc);
  return s.startsWith("<?xml") ? s : `<?xml version="1.0" encoding="UTF-8"?>\n${s}`;
};

export function readScore(src: string | Document): Score {
  const doc = typeof src === "string" ? parseXml(src) : src;
  const root = doc.documentElement;
  const names = new Map(kids(kid(root, "part-list") ?? root, "score-part").map((p) => [p.getAttribute("id") ?? "", text(p, "part-name")])), programs = new Map(kids(kid(root, "part-list") ?? root, "score-part").map((p) => [p.getAttribute("id") ?? "", num(kid(p, "midi-instrument"), "midi-program", 0) - 1]));
  const partEls = kids(root, "part");
  const parts = partEls.map((p, i) => ({ id: p.getAttribute("id") ?? `P${i + 1}`, name: names.get(p.getAttribute("id") ?? "") || `파트 ${i + 1}`, program: ((v) => (v !== undefined && v >= 0 ? v : null))(programs.get(p.getAttribute("id") ?? "")) }));
  const measures: Measure[] = [];
  const notes: Note[] = [];
  const issues: Issue[] = [];
  let tempoGiven = false;
  const lens: number[][] = []; // 파트별 마디 길이
  const open: { end: number[] } = { end: [] };

  partEls.forEach((partEl, part) => {
    let div = 1, beats = 4, beatType = 4, fifths = 0, shift = 0;
    kids(partEl, "measure").forEach((mEl, index) => {
      let m = measures[index];
      if (!m) {
        m = { index, id: mEl.getAttribute("id") ?? `m${index}`, label: mEl.getAttribute("number") ?? String(index + 1), implicit: mEl.getAttribute("implicit") === "yes", beats, beatType, fifths, len: 0, nominal: 0, tempos: [], tempo: 0, forward: false, backward: false, times: 2, endings: [], lastEnding: 0, marks: new Set() };
        measures.push(m);
      }
      let at = 0, end = 0, last = 0;
      const sums = new Map<string, number>();
      const tempo = (sound: Element | null) => {
        const v = parseFloat(sound?.getAttribute("tempo") ?? "");
        if (v > 0) { tempoGiven = true; if (!m.tempos.some(([t]) => Math.abs(t - at / div) < EPS)) m.tempos.push([at / div, v]); }
        for (const [a, k] of [["segno", "segno"], ["coda", "coda"], ["tocoda", "tocoda"], ["fine", "fine"], ["dacapo", "dacapo"], ["dalsegno", "dalsegno"]] as const) if (sound?.hasAttribute(a)) m.marks.add(k);
      };
      for (const e of Array.from(mEl.children)) {
        switch (e.localName) {
          case "attributes": {
            div = num(e, "divisions", div) || div;
            const k = kid(e, "key"), t = kid(e, "time"), tr = kid(e, "transpose");
            if (k) fifths = num(k, "fifths");
            if (t && kid(t, "beats")) { beats = text(t, "beats").split("+").reduce((a, b) => a + (parseInt(b) || 0), 0) || 4; beatType = num(t, "beat-type", 4); }
            if (tr) shift = num(tr, "chromatic") + 12 * num(tr, "octave-change");
            break;
          }
          case "sound": tempo(e); break;
          case "direction": {
            tempo(kid(e, "sound"));
            for (const dt of kids(e, "direction-type")) {
              const mm = kid(dt, "metronome");
              const per = num(mm, "per-minute");
              if (per && !kid(e, "sound")?.hasAttribute("tempo")) {
                const unit: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25 };
                tempoGiven = true;
                m.tempos.push([at / div, per * (unit[text(mm, "beat-unit")] ?? 1) * (kid(mm, "beat-unit-dot") ? 1.5 : 1)]);
              }
              if (kid(dt, "segno")) m.marks.add("segno");
              if (kid(dt, "coda")) m.marks.add("coda");
              const w = text(dt, "words").toLowerCase().replace(/[\s.]/g, "");
              if (/^d\W?c/.test(w) || w.startsWith("dacapo")) m.marks.add("dacapo");
              else if (/^d\W?s/.test(w) || w.startsWith("dalsegno")) m.marks.add("dalsegno");
              else if (w === "fine") m.marks.add("fine");
              else if (w === "tocoda") m.marks.add("tocoda");
            }
            break;
          }
          case "barline": {
            const r = kid(e, "repeat"), en = kid(e, "ending");
            if (r?.getAttribute("direction") === "forward") m.forward = true;
            if (r?.getAttribute("direction") === "backward") { m.backward = true; m.times = parseInt(r.getAttribute("times") ?? "") || 2; }
            if (en && part === 0) {
              if (en.getAttribute("type") === "start") open.end = (en.getAttribute("number") ?? "").split(/[ ,]+/).map(Number).filter(Boolean);
              m.endings = open.end;
              if (en.getAttribute("type") !== "start") open.end = [];
            }
            break;
          }
          case "backup": at -= num(e, "duration"); break;
          case "forward": at += num(e, "duration"); break;
          case "note": {
            const grace = !!kid(e, "grace"), chord = !!kid(e, "chord");
            const d = grace ? 0 : num(e, "duration");
            const start = chord ? last : at;
            const p = kid(e, "pitch");
            const pitch = p ? { step: text(p, "step"), alter: num(p, "alter"), octave: num(p, "octave", 4) } : null;
            const ties = kids(e, "tie").map((t) => t.getAttribute("type"));
            const no = kids(e, "notations");
            const find = (name: string) => no.flatMap((n) => kids(n, name));
            const tech = find("technical").flatMap((t) => Array.from(t.children));
            const tech1 = (n: string) => tech.find((t) => t.localName === n);
            const tm = kid(e, "time-modification");
            const str = tech1("string")?.textContent?.trim();
            const voice = text(e, "voice") || "1";
            notes.push({
              id: e.getAttribute("id") ?? "", part, measure: index, voice, staff: num(e, "staff", 1), at: start / div, dur: d / div,
              pitch, midi: pitch ? toMidi(pitch) + shift : null, tieStart: ties.includes("start"), tieStop: ties.includes("stop"),
              slurStart: find("slur").some((s) => s.getAttribute("type") === "start"), slurStop: find("slur").some((s) => s.getAttribute("type") === "stop"),
              grace, chord, type: text(e, "type"), dots: kids(e, "dot").length, tuplet: tm ? [num(tm, "actual-notes", 1), num(tm, "normal-notes", 1)] : null,
              finger: tech1("fingering")?.textContent?.trim() ?? "", string: str === "1" ? "out" : str === "2" ? "in" : "",
              bow: tech1("down-bow") ? "pull" : tech1("up-bow") ? "push" : "", lyric: text(kid(e, "lyric"), "text"), el: e,
            });
            if (!chord && !grace) { last = at; at += d; sums.set(voice, (sums.get(voice) ?? 0) + d); }
            break;
          }
        }
        end = Math.max(end, at);
      }
      if (part === 0) {
        if (open.end.length) m.endings = open.end;
        m.beats = beats; m.beatType = beatType; m.fifths = fifths; m.nominal = (beats * 4) / beatType;
      }
      m.len = Math.max(m.len, end / div);
      (lens[index] ??= [])[part] = end / div;
    });
  });

  let tempo = DEFAULT_TEMPO;
  measures.forEach((m, i) => {
    m.tempos.sort((a, b) => a[0] - b[0]);
    if (m.tempos[0]?.[0] < EPS) tempo = m.tempos.shift()![1];
    m.tempo = tempo;
    if (m.tempos.length) tempo = m.tempos.at(-1)![1];
    const prev = measures[i - 1], edge = m.implicit || i === 0 || i === measures.length - 1 || m.backward || m.forward || prev?.backward || m.endings.length > 0;
    if (m.len > m.nominal + 0.01) issues.push({ measure: i, kind: "long", text: `${m.label}마디: 박이 ${trim(m.len - m.nominal)} 많습니다.` });
    else if (m.len < m.nominal - 0.01 && !(edge && m.len > 0)) {
      issues.push({ measure: i, kind: "short", text: `${m.label}마디: 박이 ${trim(m.nominal - m.len)} 모자랍니다. 빠진 음표나 쉼표가 있는지 확인해 주세요.` });
      m.len = m.nominal;
    } else lens[i].forEach((v, p) => {
      if (v > 0 && v < m.len - 0.01) issues.push({ measure: i, kind: "short", text: `${m.label}마디: ${parts[p].name} 파트의 박이 ${trim(m.len - v)} 모자랍니다.` });
    });
  });
  for (let i = 0; i < measures.length; i++) {
    if (!measures[i].endings.length) continue;
    let j = i;
    while (measures[j + 1]?.endings.length) j++;
    const top = Math.max(...measures.slice(i, j + 1).flatMap((m) => m.endings));
    for (; i <= j; i++) { measures[i].lastEnding = top; if (measures[i].backward) measures[i].times = Math.max(measures[i].times, top); }
  }
  check(notes, measures, issues);
  return { doc, title: text(kid(root, "work"), "work-title") || text(root, "movement-title"), composer: kids(kid(root, "identification") ?? root, "creator").find((c) => c.getAttribute("type") === "composer")?.textContent?.trim() ?? "", parts, measures, notes, tempoGiven, issues };
}

const trim = (n: number) => String(Math.round(n * 100) / 100);

const SHARPS = ["F", "C", "G", "D", "A", "E", "B"];
export const keyAlter = (step: string, fifths: number) => (fifths > 0 ? (SHARPS.indexOf(step) < fifths ? 1 : 0) : fifths < 0 ? (SHARPS.indexOf(step) >= 7 + fifths ? -1 : 0) : 0);

/** 인식 오류로 의심되는 곳만 알려 준다. 틀렸다고 단정하지 않는다 */
function check(notes: Note[], measures: Measure[], issues: Issue[]) {
  let prev: Note | null = null;
  const seen = new Set<number>();
  for (const n of notes) {
    if (n.midi === null || n.grace || n.chord || n.part > 0) continue;
    if (prev && Math.abs(n.midi - prev.midi!) >= 13) issues.push({ measure: n.measure, kind: "octave", text: `${measures[n.measure].label}마디: 앞 음과 한 옥타브 넘게 떨어진 음이 있습니다. 옥타브를 확인해 주세요.` });
    if (n.pitch && n.pitch.alter !== keyAlter(n.pitch.step, measures[n.measure].fifths) && !kid(n.el, "accidental") && !n.tieStop) {
      const earlier = notes.some((x) => x !== n && x.part === n.part && x.measure === n.measure && x.at < n.at + EPS && x.pitch?.step === n.pitch!.step && x.pitch.octave === n.pitch!.octave && x.pitch.alter === n.pitch!.alter && kid(x.el, "accidental"));
      if (!earlier && !seen.has(n.measure)) { seen.add(n.measure); issues.push({ measure: n.measure, kind: "accidental", text: `${measures[n.measure].label}마디: 조표와 다른 음인데 임시표가 없습니다.` }); }
    }
    prev = n;
  }
  let forward = false;
  for (const m of measures) {
    if (m.forward) { if (forward) issues.push({ measure: m.index, kind: "repeat", text: `${m.label}마디: 앞의 반복 시작에 짝이 되는 끝 표시가 없습니다.` }); forward = true; }
    if (m.backward) forward = false;
  }
  if (forward) issues.push({ measure: measures.findLast((m) => m.forward)!.index, kind: "repeat", text: "반복 시작에 짝이 되는 끝 표시가 없습니다." });
}

/** 메트로놈 한 박의 길이. 6/8 처럼 셋으로 나뉘는 박자는 점4분음표가 한 박이다 */
export const pulseOf = (m: Pick<Measure, "beats" | "beatType">) => (m.beatType >= 8 && m.beats % 3 === 0 && m.beats > 3 ? 12 / m.beatType : 4 / m.beatType);
