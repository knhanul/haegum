import { make, notations, all, kids } from "./bars";
import { pulseOf, readScore, serialize, type Note, type Score } from "./model";

/**
 * 연주 후보. 현악기 운지와 활, 관악기와 노래의 숨 쉴 곳, 기타 줄 자리를 악보와 조율에서 계산한다.
 * 정답이 아니라 고를 거리다. 사용자가 넣은 것만 악보에 적고, 고른 것은 뒤의 계산에서 고정한다.
 */
export type HintKind = "finger" | "bow" | "slur" | "breath" | "tab";
export const hintNames: Record<HintKind, string> = { finger: "운지", bow: "활", slur: "한 활로 묶기", breath: "숨", tab: "줄 자리" };
export interface Option { value: string; name: string }
export interface Hint { id: string; kind: HintKind; note: string; end?: string; measure: number; value: string; mark: string; name: string; why: string; options: Option[]; main: boolean } // main: 꼭 필요한 곳. 자리를 옮기거나 활이 엇갈리는 곳
export type Picks = Record<string, string>; // 넣은 후보. 값은 고른 답, "" 은 뺀 것
export interface Tuning { strings: number[]; hand: "narrow" | "wide" | "fret" } // strings: 낮은 줄부터. narrow 는 바이올린처럼 손가락 사이가 온음, wide 는 첼로처럼 반음

const LET = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "G♯", "A", "B♭", "B"];
export const stringName = (t: Tuning, i: number) => (t.hand === "fret" ? `${t.strings.length - i}번 줄` : `${LET[t.strings[i] % 12]}현`);
/** 손의 자리. 첫 손가락이 개방현에서 몇 반음 위에 있는지로 부른다 */
const place = (h: number) => (h <= 1 ? "반 포지션" : `${[1, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6, 7, 7][h] ?? 8}포지션`);
interface Spot { s: number; f: number; h: number; cost: number }
const key = (x: Spot) => `${x.s}.${x.f}.${x.h}`;
// 첫 손가락에서 잰 반음 수와 손가락, 손을 벌려야 하는 정도
const SHAPE: Record<Tuning["hand"], [number, number, number][]> = {
  narrow: [[1, -1, 0.25], [1, 0, 0], [2, 1, 0.05], [2, 2, 0], [3, 3, 0], [3, 4, 0.15], [4, 4, 0.5], [4, 5, 0.15], [4, 6, 0.9]],
  wide: [[1, -1, 0.7], [1, 0, 0], [2, 1, 0], [2, 2, 0.6], [3, 2, 0], [4, 3, 0], [4, 4, 0.7]],
  fret: [[1, 0, 0], [2, 1, 0], [3, 2, 0], [4, 3, 0.1]],
};
export function spots(midi: number, t: Tuning): Spot[] {
  const out: Spot[] = [], from = t.hand === "fret" ? 1 : t.hand === "wide" ? 1 : 2, top = t.hand === "fret" ? 12 : 14;
  t.strings.forEach((o, s) => {
    const d = midi - o;
    if (d === 0) for (let h = from; h <= top; h++) out.push({ s, f: 0, h, cost: 0 });
    if (d > 0 && d <= 20) for (const [f, k, c] of SHAPE[t.hand]) { const h = d - k; if (h >= from && h <= top) out.push({ s, f, h, cost: c + (h - from) * 0.12 + (t.hand !== "fret" ? (t.strings.length - 1 - s) * Math.max(0, h - 5) * 0.12 : 0) }); }
  });
  return out;
}
const melody = (s: Score) => { const v = s.notes.find((n) => n.part === 0 && n.midi !== null)?.voice; return s.notes.filter((n) => n.part === 0 && !n.chord && !n.grace && n.voice === v); };
/** 음마다 줄과 손가락을 고른다. 자리 옮김, 줄 바꿈, 벌림을 모두 더해 가장 적은 길을 찾는다. fixed 는 사용자가 정한 자리 */
export function route(notes: Note[], t: Tuning, fixed: Map<string, string>): (Spot | null)[] {
  let prev: { x: Spot; sum: number; back: number }[] | null = null; const table: { x: Spot; sum: number; back: number }[][] = [], at: number[] = [];
  let rested = true;
  notes.forEach((n, i) => {
    if (n.midi === null) { rested = true; return; }
    const want = fixed.get(n.id); let list = spots(n.midi, t); if (want) { const hit = list.filter((x) => (x.f === 0 ? `${x.s}.0` === want.split(".").slice(0, 2).join(".") : key(x) === want)); if (hit.length) list = hit; }
    if (!list.length) { prev = null; rested = true; return; }
    const cur = list.map((x) => {
      const own = x.cost + (x.f === 0 && n.dur >= 1.5 ? 0.35 : 0) + (x.f === 0 ? 0.05 : 0); let best = Infinity, back = -1;
      if (!prev) best = Math.abs(x.h - (t.hand === "fret" ? 1 : 2)) * 0.05;
      else prev.forEach((p, k) => { const move = Math.abs(p.x.h - x.h), free = rested || p.x.f === 0 || x.f === 0, c = p.sum + (move ? (free ? 0.7 : 1.5) + move * 0.16 : 0) + Math.abs(p.x.s - x.s) * 0.3 + (!move && p.x.f === x.f && x.f && p.x.s !== x.s ? 0.25 : 0) + (move && p.x.s === x.s && p.x.f === x.f && x.f ? -0.2 : 0); if (c < best) { best = c; back = k; } });
      return { x, sum: best + own, back };
    });
    table.push(cur); at.push(i); if (!prev) cur.forEach((c) => { c.back = -1; }); prev = cur; rested = false;
  });
  const out: (Spot | null)[] = notes.map(() => null);
  let k = -1;
  for (let i = table.length - 1; i >= 0; i--) { if (k < 0) k = table[i].reduce((b, c, j) => (c.sum < table[i][b].sum ? j : b), 0); const c = table[i][k]; out[at[i]] = c.x; k = c.back; }
  return out;
}
const spotName = (x: Spot, t: Tuning) => (t.hand === "fret" ? `${stringName(t, x.s)} ${x.f === 0 ? "개방현" : `${x.h + x.f - 1}프렛`}` : `${stringName(t, x.s)} ${x.f === 0 ? "개방현" : `${x.f}번 손가락, ${place(x.h)}`}`);

function fingers(s: Score, t: Tuning, picks: Picks): Hint[] {
  const list = melody(s), kind: HintKind = t.hand === "fret" ? "tab" : "finger", fixed = new Map(Object.entries(picks).filter(([k, v]) => k.startsWith(`${kind}:`) && v).map(([k, v]) => [k.slice(kind.length + 1), v])), way = route(list, t, fixed);
  let last: Spot | null = null; const out: Hint[] = [];
  list.forEach((n, i) => {
    const x = way[i]; if (!x || n.tieStop) { if (n.midi === null) return; if (!x) last = null; return; }
    const moved = !!last && x.f > 0 && last.h !== x.h, first = !last, cross = !!last && last.s !== x.s;
    const seen = new Set([`${x.s}.${x.f}`]), options: Option[] = [{ value: key(x), name: spotName(x, t) }];
    for (const o of spots(n.midi!, t).sort((a, b) => a.cost + Math.abs(a.h - x.h) * 0.2 - b.cost - Math.abs(b.h - x.h) * 0.2)) { const k = t.hand === "fret" ? `${o.s}` : `${o.s}.${o.f}`; if (seen.has(k) || (t.hand === "fret" && o.s === x.s)) continue; seen.add(k); options.push({ value: key(o), name: spotName(o, t) }); if (options.length > 4) break; }
    const why = first ? "시작하는 자리" : moved ? `손을 ${place(last!.h)}에서 ${place(x.h)}으로 옮깁니다` : cross ? `${stringName(t, last!.s)}에서 줄을 바꿉니다` : "손 자리를 그대로 둡니다";
    out.push({ id: `${kind}:${n.id}`, kind, note: n.id, measure: n.measure, value: key(x), mark: t.hand === "fret" ? `${t.strings.length - x.s}` : String(x.f), name: spotName(x, t), why, options, main: first || moved || (cross && t.hand !== "fret" && (x.f === 0 || x.f === 4)) });
    last = x;
  });
  return out;
}

/** 이음줄과 붙임줄로 이어진 음을 한 활로 묶는다. joins 는 넣기로 한 묶음 */
function strokes(list: Note[], joins: Map<string, string>): Note[][] {
  const out: Note[][] = []; let slur = false, join = "", tie = false;
  for (const n of list) {
    if (n.midi === null) { slur = tie = false; join = ""; out.push([]); continue; }
    const go = (slur || tie || join !== "") && out.at(-1)?.length; if (go) out.at(-1)!.push(n); else out.push([n]);
    if (n.slurStop && !n.slurStart) slur = false; if (n.slurStart) slur = true; tie = n.tieStart;
    if (join === n.id) join = ""; if (joins.has(n.id)) join = joins.get(n.id)!;
  }
  return out;
}
function bows(s: Score, picks: Picks): Hint[] {
  const list = melody(s), joins = new Map(Object.entries(picks).filter(([k, v]) => k.startsWith("slur:") && v).map(([k, v]) => [k.slice(5), v])), all = strokes(list, joins), out: Hint[] = [];
  const word = (d: boolean) => (d ? "내림활" : "올림활"), pair = (d: boolean): Option[] => [{ value: d ? "down" : "up", name: word(d) }, { value: d ? "up" : "down", name: word(!d) }];
  // 쉼표 사이를 한 토막으로 보고, 마디 첫 박에 내림활이 많이 오는 쪽으로 시작한다
  let i = 0;
  while (i < all.length) {
    if (!all[i].length) { i++; continue; }
    let j = i; while (all[j + 1]?.length) j++;
    const seg = all.slice(i, j + 1), beat1 = (g: Note[]) => g[0].at < 0.01 && !s.measures[g[0].measure].implicit, score = (d: boolean) => seg.reduce((a, g, k) => a + (beat1(g) ? ((k % 2 === 0) === d ? 1 : -1) * (k ? 1 : 4) : 0), 0);
    let down = score(true) >= score(false), measure = -1;
    seg.forEach((g, k) => {
      const n = g[0], own = picks[`bow:${n.id}`]; if (own) down = own === "down";
      const newBar = n.measure !== measure, wrong = beat1(g) && !down; measure = n.measure;
      if (wrong && !own && k > 1) {
        // 바로 앞 마디에서 가장 짧은 두 음을 묶으면 활이 하나 줄어 첫 박이 내림활이 된다
        let pick: Note[] | null = null;
        for (let q = k - 1; q > 0 && seg[q][0].measure === seg[k - 1][0].measure; q--) { const [a, b] = [seg[q - 1], seg[q]]; if (a.length === 1 && b.length === 1 && a[0].measure === b[0].measure && a[0].dur <= 1 && b[0].dur <= 1 && picks[`slur:${a[0].id}`] === undefined && (!pick || a[0].dur + b[0].dur < pick[0].dur + pick[1].dur - 1e-6)) pick = [a[0], b[0]]; }
        if (pick) out.push({ id: `slur:${pick[0].id}`, kind: "slur", note: pick[0].id, end: pick[1].id, measure: pick[0].measure, value: pick[1].id, mark: "⌒", name: "두 음을 한 활로", why: `이렇게 묶으면 ${s.measures[n.measure].label}마디 첫 박을 내림활로 켭니다`, options: [{ value: pick[1].id, name: "두 음을 한 활로" }], main: true });
      }
      if (k === 0 || newBar || own) out.push({ id: `bow:${n.id}`, kind: "bow", note: n.id, measure: n.measure, value: down ? "down" : "up", mark: down ? "⊓" : "∨", name: word(down), why: k === 0 ? (beat1(g) ? "첫 박에서 시작합니다" : "첫 박에 내림활이 오도록 거꾸로 센 활입니다") : wrong ? "첫 박인데 올림활입니다. 앞에서 두 음을 묶거나 여기서 활을 다시 잡을 수 있습니다" : "앞 활에서 번갈아 온 방향입니다", options: pair(down), main: k === 0 || wrong });
      down = !down;
    });
    i = j + 1;
  }
  for (const [a, b] of joins) { const n = list.find((x) => x.id === a); if (n) out.push({ id: `slur:${a}`, kind: "slur", note: a, end: b, measure: n.measure, value: b, mark: "⌒", name: "두 음을 한 활로", why: "넣은 묶음", options: [{ value: b, name: "두 음을 한 활로" }], main: true }); }
  return out.sort((a, b) => a.measure - b.measure);
}

/** 한 숨에 부는 길이(초) 안에서 프레이즈가 끝나는 듯한 곳을 고른다 */
export function breaths(s: Score, limit: number, picks: Picks): Hint[] {
  const list = melody(s), out: Hint[] = [], secs = (n: Note) => (n.dur * 60) / (s.measures[n.measure].tempo || 80);
  let i = 0;
  while (i < list.length) {
    if (list[i].midi === null) { i++; continue; }
    let j = i; while (list[j + 1] && list[j + 1].midi !== null) j++;
    const seg = list.slice(i, j + 1), at = [0]; seg.forEach((n) => at.push(at.at(-1)! + secs(n)));
    let slur = false; const gap = seg.map((n, k) => {
      if (n.slurStop && !n.slurStart) slur = false; if (n.slurStart) slur = true;
      const e = seg[k + 1]; if (!e || n.tieStart || slur) return { ok: false, v: 0, why: "" };
      const words: string[] = [], u = pulseOf(s.measures[n.measure]), bars = e.measure - seg[0].measure; let v = 0;
      if (n.dur >= u * 2 - 0.01) { v += 3; words.push("긴 음 뒤"); } else if (n.dur >= u - 0.01) v += 1.5; else v -= 2.5;
      if (e.measure !== n.measure) { if (bars % 4 === 0) { v += 3; words.push("네 마디 단위가 끝나는 곳"); } else if (bars % 2 === 0) { v += 1.5; words.push("두 마디 단위가 끝나는 곳"); } else v += 0.8; }
      if (Math.abs(n.midi! - e.midi!) >= 5) { v += 0.6; words.push("다음 음이 멀리 뜁니다"); }
      const syl = n.el.querySelector("lyric > syllabic")?.textContent; if (syl === "begin" || syl === "middle") { v -= 6; } else if (/[,.!?…]$/.test(n.lyric)) { v += 4; words.push("노랫말의 쉼표나 마침표 뒤"); }
      return { ok: true, v, why: words.join(", ") || "박이 끝나는 곳" };
    });
    // 숨 자리마다의 비용과, 한 숨이 한도를 넘거나 너무 짧을 때의 벌점을 더해 가장 적은 길을 찾는다
    const best = [0], from = [-1], want = (k: number) => picks[`breath:${seg[k].id}`];
    for (let k = 1; k <= seg.length; k++) {
      best[k] = Infinity; from[k] = -1;
      if (k < seg.length && (!gap[k - 1].ok || want(k - 1) === "")) continue;
      for (let q = k - 1; q >= 0; q--) {
        if (best[q] === Infinity) continue;
        const len = at[k] - at[q], c = best[q] + (len > limit ? 12 + (len - limit) * 4 : len < limit * 0.4 && q > 0 ? 3 : 0) + (k < seg.length && want(k - 1) !== "1" ? 7 - gap[k - 1].v : 0);
        if (c < best[k]) { best[k] = c; from[k] = q; }
        if (q > 0 && want(q - 1) === "1") break; // 이미 넣은 숨은 건너뛰지 않는다
      }
    }
    const cuts: number[] = []; for (let k = from[seg.length]; k > 0; k = from[k]) cuts.unshift(k);
    let start = 0;
    for (const k of cuts) { const n = seg[k - 1]; out.push({ id: `breath:${n.id}`, kind: "breath", note: n.id, measure: n.measure, value: "1", mark: "숨", name: "이 음 뒤에서 숨", why: `${(at[k] - at[start]).toFixed(1)}초를 이어 분 뒤, ${gap[k - 1].why}`, options: [{ value: "1", name: "이 음 뒤에서 숨" }], main: true }); start = k; }
    i = j + 1;
  }
  return out;
}

export interface Want { tuning?: Tuning; bowed: boolean; breath: number } // breath 0 이면 숨을 살피지 않는다
export function hintsOf(s: Score, w: Want, picks: Picks): Hint[] {
  return [...(w.tuning ? fingers(s, w.tuning, picks) : []), ...(w.bowed ? bows(s, picks) : []), ...(w.breath ? breaths(s, w.breath, picks) : [])];
}
/** 후보 하나를 넣거나(값) 뺀다(""). 묶음이 바뀌면 그 뒤의 활 방향은 다시 계산해야 하므로 넣은 활을 비운다 */
export function setPick(list: Hint[], picks: Picks, h: Hint, value: string | null): Picks {
  const next = { ...picks }; if (value === null) delete next[h.id]; else next[h.id] = value;
  if (h.kind === "slur") for (const b of list) if (b.kind === "bow" && b.measure >= h.measure) delete next[b.id];
  return next;
}
/** 보이는 후보를 한꺼번에 넣는다. 묶음을 먼저 정하고, 그 결과로 다시 센 활과 나머지를 넣는다. 뺀 것은 건드리지 않는다 */
export function takeAll(again: (p: Picks) => Hint[], picks: Picks, want: (h: Hint) => boolean): Picks {
  let next = { ...picks }, list = again(next);
  for (let i = 0; i < 400; i++) { const h = list.find((x) => x.kind === "slur" && want(x) && next[x.id] === undefined); if (!h) break; next = setPick(list, next, h, h.value); list = again(next); } // 앞의 묶음이 뒤의 활을 바꾸므로 하나씩 정한다
  for (const h of list) if (h.kind !== "slur" && want(h) && next[h.id] === undefined) next[h.id] = h.value;
  return next;
}
/** 넣은 후보만 표준 악보 요소로 적는다. 나머지는 악보에 남지 않는다 */
export function writeHints(xml: string, list: Hint[], picks: Picks, t?: Tuning): string {
  const same = (a: string, b: string) => a.split(".").slice(0, 2).join() === b.split(".").slice(0, 2).join(); // 높이가 바뀌어 짚을 수 없게 된 자리는 적지 않는다
  const mine = list.filter((h) => picks[h.id] && ((h.kind !== "finger" && h.kind !== "tab") || same(h.value, picks[h.id]))); if (!mine.length) return xml;
  const s = readScore(xml), d = s.doc, by = new Map(s.notes.filter((n) => n.part === 0).map((n) => [n.id, n.el]));
  let slur = 6; // 원본 이음줄 번호와 겹치지 않게
  for (const h of mine) {
    const e = by.get(h.note); if (!e) continue; const v = picks[h.id];
    if (h.kind === "finger") { const [str, f, hand] = v.split("."), tech = notations(e, "technical"); all(tech, "fingering").forEach((x) => x.remove()); tech.append(make(d, "fingering", f)); void str; void hand; }
    else if (h.kind === "bow") { const tech = notations(e, "technical"); for (const n of ["down-bow", "up-bow"]) kids(tech, n).forEach((x) => x.remove()); tech.append(make(d, v === "down" ? "down-bow" : "up-bow")); }
    else if (h.kind === "slur") { const z = by.get(v); if (z) { const no = String(slur); slur = slur === 6 ? 5 : 6; notations(e, "articulations").parentElement!.prepend(make(d, "slur", "", { type: "start", number: no })); notations(z, "articulations").parentElement!.prepend(make(d, "slur", "", { type: "stop", number: no })); } }
    else if (h.kind === "breath") notations(e, "articulations").append(make(d, "breath-mark"));
    else if (h.kind === "tab" && t) { const [str, f, hand] = v.split(".").map(Number), tech = notations(e, "technical"); for (const n of ["string", "fret"]) kids(tech, n).forEach((x) => x.remove()); tech.append(make(d, "string", String(t.strings.length - str)), make(d, "fret", String(f === 0 ? 0 : hand + f - 1))); }
  }
  for (const b of all(d, "articulations")) if (!b.children.length) b.remove();
  return serialize(d);
}
