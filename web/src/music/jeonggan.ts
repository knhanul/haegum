import { writeXml } from "./build";
import { pulseOf, type Score } from "./model";
import { HWANG, parseYul, YUL_HAN, yulMidi, yulName, yulOf } from "./names";
import { buildTimeline, type PlayNote, type Timeline } from "./timeline";

/** 정간 하나는 한 박. 줄(위→아래)이 박을 똑같이 나누고, 한 줄의 글자(왼쪽→오른쪽)가 그 줄을 다시 나눈다 */
export interface Tok { k: "note" | "hold" | "rest"; i?: number; o?: number; orn?: string; bow?: "" | "pull" | "push"; str?: "" | "in" | "out"; fin?: string }
export type Cell = Tok[][];
export interface Column { cells: Cell[]; words?: string }
export interface Jeonggan { title: string; hwang: number; bpm: number; per: number; groups: number[]; columns: Column[]; jangdan?: string; memo?: string; grids?: Grid[] } // per 는 한 각의 정간 수
/** 원본 쪽 위의 칸 자리. 오른쪽 줄부터 위에서 아래로 start 번째 정간이 이어진다. 자리는 쪽 크기에 대한 비율 */
export interface Grid { score: string; page: number; x: number; y: number; w: number; h: number; cols: number; rows: number; start: number }
export const emptyCell = (): Cell => [[{ k: "hold" }]];
export const newJeonggan = (title: string, per = 12, columns = 4): Jeonggan => ({ title, hwang: HWANG, bpm: 60, per, groups: [], columns: Array.from({ length: columns }, () => ({ cells: Array.from({ length: per }, emptyCell) })) });

/** "황 태/중" 은 두 줄: 첫 줄에 황과 태, 둘째 줄에 중. "-" 는 이어짐, "쉼" 이나 △ 는 쉼 */
export function parseCell(text: string): Cell | string {
  const t = text.trim();
  if (!t) return emptyCell();
  const rows: Cell = [];
  for (const line of t.split(/[\/\n]/)) {
    const row: Tok[] = [];
    for (const w of line.trim().split(/[\s,]+/).filter(Boolean)) {
      if (/^[-—ㅡ_]$/.test(w)) { row.push({ k: "hold" }); continue; }
      if (w === "쉼" || w === "△" || w === "x") { row.push({ k: "rest" }); continue; }
      const m = /^(.+?)([~^`v]*)$/u.exec(w)!, y = parseYul(m[1]);
      if (!y) return `"${w}" 을 율명으로 읽지 못했습니다.`;
      row.push({ k: "note", i: y.i, o: y.oct, ...(m[2] ? { orn: m[2] } : {}) });
    }
    rows.push(row.length ? row : [{ k: "hold" }]);
  }
  return rows.length > 6 || rows.some((r) => r.length > 6) ? "한 정간에는 여섯 줄, 한 줄에는 여섯 글자까지 넣을 수 있습니다." : rows;
}
export const tokText = (t: Tok) => (t.k === "hold" ? "-" : t.k === "rest" ? "△" : `${yulName(t.i!, t.o!)}${t.orn ?? ""}`);
export const formatCell = (c: Cell) => { const s = c.map((r) => r.map(tokText).join(" ")).join("/"); return s === "-" ? "" : s; };
/** 옥타브는 부수로 적는다: 위는 삼수변(氵), 아래는 사람인변(亻) */
export const hanName = (t: Tok) => ({ han: YUL_HAN[t.i!], mark: (["亻亻", "亻", "", "氵", "氵氵"] as const)[t.o! + 2] ?? "" });

export const tokId = (c: number, k: number, r: number, t: number) => `j${c}-${k}-${r}-${t}`;
interface Raw { id: string; at: number; dur: number; tok: Tok }
/** 시각의 단위는 정간(박) */
export function tokens(j: Jeonggan): Raw[] {
  const out: Raw[] = [];
  j.columns.forEach((c, ci) => c.cells.forEach((cell, ki) => cell.forEach((row, ri) => row.forEach((tok, ti) => {
    const h = 1 / cell.length, w = h / row.length;
    out.push({ id: tokId(ci, ki, ri, ti), at: ci * j.per + ki + ri * h + ti * w, dur: w, tok });
  }))));
  return out;
}

/** 오선보와 같은 연습 화면에서 쓸 수 있게 같은 시간표로 만든다. measure 는 각(세로줄) 번호다 */
export function jeongganTimeline(j: Jeonggan, from = 0, to = j.columns.length - 1): Timeline {
  const spb = 60 / j.bpm, base = from * j.per;
  const notes: PlayNote[] = [];
  let cur: PlayNote | null = null;
  for (const r of tokens(j)) {
    const col = Math.floor(r.at / j.per + 1e-6);
    if (col < from || col > to) { cur = null; continue; }
    if (r.tok.k === "rest") { cur = null; continue; }
    if (r.tok.k === "hold") { if (cur) { cur.dur += r.dur; cur.durSec = cur.dur * spb; cur.ids.push(r.id); } continue; }
    const start = r.at - base, midi = yulMidi(r.tok.i!, r.tok.o!, j.hwang);
    cur = { id: r.id, ids: [r.id], part: 0, midi, start, dur: r.dur, sec: start * spb, durSec: r.dur * spb, visit: col - from, soft: false, src: { finger: r.tok.fin ?? "", string: r.tok.str ?? "", bow: r.tok.bow ?? "" } as PlayNote["src"] };
    notes.push(cur);
  }
  const n = to - from + 1, starts = new Set<number>();
  let at = 0;
  for (const g of j.groups.length ? j.groups : [j.per]) { starts.add(at); at += g; }
  return {
    visits: Array.from({ length: n }, (_, i) => ({ measure: from + i, start: i * j.per, len: j.per, sec: i * j.per * spb })), notes, rests: [],
    pulses: Array.from({ length: n * j.per }, (_, i) => ({ start: i, sec: i * spb, accent: i % j.per === 0 ? 2 : starts.has(i % j.per) ? 1 : 0, visit: Math.floor(i / j.per), n: (i % j.per) + 1 })),
    beats: n * j.per, sec: n * j.per * spb, warnings: [], pulse: 1, baseBpm: j.bpm, toSec: (q) => q * spb, toBeat: (s) => s / spb,
  };
}

/** 정간보를 오선보로. 한 정간을 4분음표(셋으로 나뉘면 점4분음표)로 적는다. 시김새는 글자로만 남는다 */
export function toStaff(j: Jeonggan, fifths = -2): string {
  const three = j.columns.some((c) => c.cells.some((x) => x.length % 3 === 0)), unit = three ? 1.5 : 1;
  const t = jeongganTimeline(j);
  const orn = new Map(tokens(j).filter((x) => x.tok.orn).map((x) => [x.id, x.tok.orn!]));
  return writeXml([{ name: "해금", notes: t.notes.map((n) => ({ start: n.start * unit, dur: n.dur * unit, midi: n.midi, words: orn.get(n.id) })) }], { beats: three ? j.per * 3 : j.per, beatType: three ? 8 : 4, fifths, tempo: j.bpm * unit, title: j.title });
}

/** 오선보의 한 파트를 정간보로. 한 박 안의 나뉨을 알아낼 수 없는 정간은 loose 로 알려 준다 */
export function fromScore(s: Score, per: number, hwang = HWANG, part = 0): { doc: Jeonggan; loose: number[] } {
  const t = buildTimeline(s), first = s.measures[0], unit = pulseOf(first);
  const total = Math.ceil(t.beats / unit - 1e-6), columns = Math.max(1, Math.ceil(total / per));
  const lead = first.implicit ? Math.round((first.nominal - first.len) / unit) : 0;
  const notes = t.notes.filter((n) => n.part === part && n.dur > 0).sort((a, b) => a.start - b.start || b.midi - a.midi).filter((n, i, a) => !i || n.start > a[i - 1].start + 0.01);
  const on = notes.map((n) => ({ at: n.start / unit + lead, end: (n.start + n.dur) / unit + lead, n }));
  const loose: number[] = [];
  const cellAt = (k: number): Cell => {
    const here = on.filter((x) => x.at >= k - 0.01 && x.at < k + 0.99);
    const ends = on.filter((x) => x.end > k + 0.01 && x.end < k + 0.99 && !on.some((y) => Math.abs(y.at - x.end) < 0.02));
    const pts = [...here.map((x) => x.at - k), ...ends.map((x) => x.end - k)];
    const shape = ([[1, 1], [1, 2], [3, 1], [2, 2], [3, 2], [2, 3], [4, 2], [3, 4]] as const).find(([r, c]) => pts.every((p) => Math.abs(p * r * c - Math.round(p * r * c)) < 0.05)) ?? (loose.push(k), [4, 2] as const);
    const [rows, cols] = shape, n = rows * cols;
    const flat: Tok[] = Array.from({ length: n }, (_, i) => {
      const at = k + i / n, hit = on.find((x) => Math.abs(x.at - at) < 0.06);
      if (hit) { const y = yulOf(hit.n.midi, hwang); return { k: "note", i: y.i, o: y.oct }; }
      return on.some((x) => x.at < at && x.end > at + 0.01) ? { k: "hold" } : { k: "rest" };
    });
    // 한 줄이 모두 이어짐이면 하나로, 쉼도 하나로 줄인다
    return Array.from({ length: rows }, (_, r) => { const row = flat.slice(r * cols, (r + 1) * cols); return row.slice(1).every((x) => x.k === "hold") || row.every((x) => x.k === "rest") ? [row[0]] : row; });
  };
  const doc: Jeonggan = { title: s.title, hwang, bpm: Math.round(first.tempo / unit), per, groups: [], columns: Array.from({ length: columns }, (_, c) => ({ cells: Array.from({ length: per }, (_, i) => cellAt(c * per + i)) })) };
  return { doc, loose };
}
