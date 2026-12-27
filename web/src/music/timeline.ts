import { EPS, pulseOf, type Measure, type Note, type Score } from "./model";

/** 반복 기호와 끝맺음을 풀어 실제 연주 순서를 만든다. 구간의 일부만 고르면 그 안에서 짝이 맞는 반복만 따른다 */
export function unroll(ms: Measure[], from: number, to: number): { order: number[]; warnings: string[] } {
  const order: number[] = [], warnings: string[] = [];
  const whole = from === 0 && to === ms.length - 1;
  const hasLast = ms.slice(from, to + 1).some((m) => m.endings.length && m.endings.includes(m.lastEnding));
  let i = from, start = from, pass = 1, jumped = false, opened = from === 0;
  while (i <= to) {
    if (order.length > 5000) { warnings.push("반복 기호가 끝나지 않아 여기서 멈췄습니다."); break; }
    const m = ms[i];
    if (m.forward) { opened = true; if (start !== i) { start = i; pass = 1; } }
    if (m.endings.length && (jumped || !opened ? hasLast && !m.endings.includes(m.lastEnding) : !m.endings.includes(pass))) { i++; continue; }
    order.push(i);
    if (jumped && m.marks.has("fine")) break;
    if (jumped && m.marks.has("tocoda")) {
      const c = ms.findIndex((x, k) => k > i && x.marks.has("coda"));
      if (c < 0) warnings.push("코다를 찾지 못해 이어서 연주합니다."); else { i = c; jumped = true; continue; }
    }
    if (m.backward && opened && !jumped) {
      if (pass < m.times) { pass++; i = start; continue; }
      pass = 1; start = i + 1;
    }
    if (whole && !jumped && (m.marks.has("dacapo") || m.marks.has("dalsegno"))) {
      const s = m.marks.has("dacapo") ? 0 : ms.findIndex((x) => x.marks.has("segno"));
      if (s < 0) warnings.push("세뇨를 찾지 못해 이어서 연주합니다."); else { jumped = true; i = s; continue; }
    }
    i++;
  }
  return { order, warnings };
}

export interface Visit { measure: number; start: number; len: number; sec: number }
export interface PlayNote { id: string; ids: string[]; part: number; midi: number; start: number; dur: number; sec: number; durSec: number; visit: number; soft: boolean; src: Note }
export interface Rest { start: number; dur: number; visit: number; id: string }
export interface Pulse { start: number; sec: number; accent: 0 | 1 | 2; visit: number; n: number }
/** sec 는 악보에 적힌 빠르기로 연주할 때의 초다. 연습 속도는 재생할 때 나눈다 */
export interface Timeline { visits: Visit[]; notes: PlayNote[]; rests: Rest[]; pulses: Pulse[]; beats: number; sec: number; warnings: string[]; pulse: number; baseBpm: number; toSec: (q: number) => number; toBeat: (s: number) => number }

export function buildTimeline(score: Score, from = 0, to = score.measures.length - 1, once = false): Timeline {
  // once: 반복 기호를 따르지 않고 적힌 차례대로 한 번만 간다
  const { order, warnings } = once ? { order: Array.from({ length: to - from + 1 }, (_, i) => from + i), warnings: [] } : unroll(score.measures, from, to);
  const visits: Visit[] = [], segs: { q: number; sec: number; qpm: number }[] = [];
  let q = 0, sec = 0;
  for (const mi of order) {
    const m = score.measures[mi];
    visits.push({ measure: mi, start: q, len: m.len, sec });
    let at = 0, qpm = m.tempo;
    segs.push({ q, sec, qpm });
    for (const [t, v] of m.tempos) {
      if (t >= m.len) break;
      sec += ((t - at) * 60) / qpm; at = t; qpm = v;
      segs.push({ q: q + t, sec, qpm });
    }
    sec += ((m.len - at) * 60) / qpm;
    q += m.len;
  }
  const seg = (v: number, key: "q" | "sec") => { let lo = 0, hi = segs.length - 1; while (lo < hi) { const c = (lo + hi + 1) >> 1; if (segs[c][key] <= v + EPS) lo = c; else hi = c - 1; } return segs[lo]; };
  const toSec = (v: number) => { const s = seg(v, "q"); return s ? s.sec + ((v - s.q) * 60) / s.qpm : 0; };
  const toBeat = (v: number) => { const s = seg(v, "sec"); return s ? s.q + ((v - s.sec) * s.qpm) / 60 : 0; };

  const byMeasure = new Map<number, Note[]>();
  for (const n of score.notes) { const l = byMeasure.get(n.measure); if (l) l.push(n); else byMeasure.set(n.measure, [n]); }
  const notes: PlayNote[] = [], rests: Rest[] = [], pulses: Pulse[] = [];
  const held = new Map<string, PlayNote>(); // 붙임줄로 이어질 수 있는 음
  const slurring = new Set<string>();
  visits.forEach((v, vi) => {
    for (const n of byMeasure.get(v.measure) ?? []) {
      const start = v.start + n.at;
      if (n.midi === null) { if (n.part === 0 && n.dur > 0) rests.push({ start, dur: n.dur, visit: vi, id: n.id }); continue; }
      const key = `${n.part}:${n.midi}`, lane = `${n.part}:${n.voice}`;
      const from = held.get(key);
      if (n.tieStop && from && Math.abs(from.start + from.dur - start) < 0.01) {
        from.dur += n.dur; from.ids.push(n.id); from.durSec = toSec(from.start + from.dur) - from.sec;
        if (!n.tieStart) held.delete(key);
      } else {
        const dur = n.grace ? 0 : n.dur;
        const p: PlayNote = { id: n.id, ids: [n.id], part: n.part, midi: n.midi, start, dur, sec: toSec(start), durSec: toSec(start + dur) - toSec(start), visit: vi, soft: slurring.has(lane), src: n };
        if (n.grace) { p.sec = Math.max(0, p.sec - 0.08); p.durSec = 0.08; }
        notes.push(p);
        if (n.tieStart) held.set(key, p); else held.delete(key);
      }
      if (n.slurStart) slurring.add(lane);
      if (n.slurStop && !n.slurStart) slurring.delete(lane);
    }
    const m = score.measures[v.measure], p = pulseOf(m);
    const lead = v.len < m.nominal - EPS && (m.implicit || v.measure === 0) ? m.nominal - v.len : 0; // 못갖춘마디는 뒤쪽 박부터 센다
    for (let k = Math.ceil(lead / p - EPS); k * p < lead + v.len - EPS; k++) {
      const s = v.start + k * p - lead;
      pulses.push({ start: s, sec: toSec(s), accent: k === 0 ? 2 : m.beats === 4 && k === 2 ? 1 : 0, visit: vi, n: k + 1 });
    }
  });
  notes.sort((a, b) => a.sec - b.sec || a.midi - b.midi);
  rests.sort((a, b) => a.start - b.start);
  const first = score.measures[order[0] ?? from], pulse = first ? pulseOf(first) : 1;
  return { visits, notes, rests, pulses, beats: q, sec, warnings, pulse, baseBpm: (first?.tempo ?? 80) / pulse, toSec, toBeat };
}
