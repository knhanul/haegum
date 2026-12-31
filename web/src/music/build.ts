import { spell, tidyAll, typeLen, TYPES } from "./edit";
import { EPS } from "./model";

export interface Line { name: string; notes: { start: number; dur: number; midi: number; words?: string }[] }
export interface Bars { beats: number; beatType: number; fifths: number; tempo: number; title: string; tempos?: [number, number][] }
const DIV = 12;
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
/** 쓸 수 있는 길이. 큰 것부터 */
const values = [
  ...TYPES.flatMap((t) => [1, 0].map((dots) => ({ t, dots, tri: false, len: typeLen(t, dots) }))),
  ...(["half", "quarter", "eighth", "16th"] as const).map((t) => ({ t, dots: 0, tri: true, len: typeLen(t, 0, [3, 2]) })),
].filter((v) => Math.abs(v.len * DIV - Math.round(v.len * DIV)) < 1e-6).sort((a, b) => b.len - a.len);
function split(len: number) {
  const out: typeof values = [];
  for (let left = len; left > 0.01; ) { const exact = values.find((x) => Math.abs(x.len - left) < 0.01), v = exact ?? values.find((x) => x.len <= left + 0.01 && !x.tri); if (!v) break; out.push(v); left -= v.len; }
  return out;
}

/** 시각과 길이만 있는 음을 마디로 나눠 MusicXML 로 적는다. MIDI 와 정간보를 오선보로 옮길 때 쓴다 */
export function writeXml(lines: Line[], o: Bars): string {
  const bar = (o.beats * 4) / o.beatType;
  const total = Math.max(bar, ...lines.flatMap((l) => l.notes.map((n) => n.start + n.dur)));
  const count = Math.ceil(total / bar - EPS);
  let id = 0;
  const parts = lines.map((l, li) => {
    const notes = [...l.notes].sort((a, b) => a.start - b.start || b.midi - a.midi);
    // 겹치는 음은 다음 음이 시작할 때 끊는다. 같은 때 시작하면 화음이다
    const groups: { start: number; end: number; midis: number[]; words?: string }[] = [];
    for (const n of notes) {
      const g = groups.at(-1);
      if (g && Math.abs(g.start - n.start) < 0.01) { g.midis.push(n.midi); g.end = Math.max(g.end, n.start + n.dur); }
      else { if (g && g.end > n.start) g.end = n.start; groups.push({ start: n.start, end: n.start + n.dur, midis: [n.midi], words: n.words }); }
    }
    const out = Array.from({ length: count }, () => "");
    const write = (from: number, to: number, midis: number[] | null, words?: string) => {
      for (let at = from; at < to - 0.01; ) {
        const mi = Math.floor(at / bar + EPS), end = Math.min(to, (mi + 1) * bar);
        for (const v of split(end - at)) {
          const first = at <= from + 0.01, last = at + v.len >= to - 0.01;
          (midis ?? [null]).forEach((m, k) => {
            const p = m === null ? null : spell(m, o.fifths);
            const tie = m === null ? "" : `${first ? "" : '<tie type="stop"/>'}${last ? "" : '<tie type="start"/>'}`;
            if (first && k === 0 && words) out[mi] += `<direction placement="below"><direction-type><words>${esc(words)}</words></direction-type></direction>`;
            out[mi] += `<note id="b${id++}">${k ? "<chord/>" : ""}${p ? `<pitch><step>${p.step}</step>${p.alter ? `<alter>${p.alter}</alter>` : ""}<octave>${p.octave}</octave></pitch>` : "<rest/>"}<duration>${Math.round(v.len * DIV)}</duration>${tie}<voice>1</voice><type>${v.t}</type>${"<dot/>".repeat(v.dots)}${v.tri ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>" : ""}${tie ? `<notations>${tie.replace(/<tie /g, "<tied ")}</notations>` : ""}</note>`;
          });
          at += v.len;
        }
        if (at < end - 0.01) at = end;
      }
    };
    let at = 0;
    for (const g of groups) { if (g.start > at + 0.01) write(at, g.start, null); write(g.start, g.end, g.midis, g.words); at = Math.max(at, g.end); }
    if (at < count * bar - 0.01) write(at, count * bar, null);
    const tempos = li ? [] : [[0, o.tempo] as [number, number], ...(o.tempos ?? []).filter(([t]) => t > 0)];
    return `<part id="P${li + 1}">${out.map((m, i) => {
      const at = i ? "" : `<attributes><divisions>${DIV}</divisions><key><fifths>${o.fifths}</fifths></key><time><beats>${o.beats}</beats><beat-type>${o.beatType}</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`;
      const tp = tempos.filter(([t]) => Math.floor(t / bar + EPS) === i).slice(-1).map(([, v]) => `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(v)}</per-minute></metronome></direction-type><sound tempo="${Math.round(v * 100) / 100}"/></direction>`).join("");
      return `<measure number="${i + 1}" id="bm${i}">${at}${tp}${m}</measure>`;
    }).join("")}</part>`;
  });
  return tidyAll(`<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>${esc(o.title)}</work-title></work><part-list>${lines.map((l, i) => `<score-part id="P${i + 1}"><part-name>${esc(l.name)}</part-name></score-part>`).join("")}</part-list>${parts.join("")}</score-partwise>`);
}
