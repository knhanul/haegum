import { plain } from "./format";
import type { Facts } from "./shop";
import type { Piece } from "./types";

/** 말로 찾기. 인터넷으로 보내지 않고 이 화면 안에서 조건으로 바꾼다. 알아듣지 못한 말은 곡 이름과 태그에서 찾는다 */
export interface Song { piece: Piece; facts: Facts[]; main?: Facts; hard?: Hard }
export interface Hard { score: number; name: string; why: string[] }
export interface Cond { label: string; test: (s: Song) => boolean; sort?: (a: Song, b: Song) => number }

type Part = Facts["analysis"]["parts"][number];
const part = (f?: Facts): Part | undefined => f && f.analysis.parts[Math.max(0, f.analysis.melody)];
/** 악보에서 센 값으로 낸 난이도. 무엇 때문에 그런지 함께 말한다 */
export function hardness(f: Facts): Hard {
  const p = part(f), a = f.analysis, why: string[] = []; let v = 0;
  if (!p || !p.sung) return { score: 0, name: "", why: ["가락 음이 없어 난이도를 내지 않았습니다"] };
  const range = p.high - p.low, leaps = p.leaps / p.sung, odd = p.accidentals / p.sung, dense = a.seconds > 0 ? p.sung / a.seconds : 0, keys = a.keys.length - 1;
  const add = (w: number, t: string) => { if (w > 0) { v += w; why.push(t); } };
  add(range > 24 ? 2 : range > 17 ? 1 : 0, `음역이 ${Math.floor(range / 12)}옥타브${range % 12 ? ` ${range % 12}반음` : ""}입니다`);
  add(leaps > 0.12 ? 2 : leaps > 0.05 ? 1 : 0, `5도 넘게 뛰는 곳이 ${p.leaps}번 있습니다${p.leap_bars?.length ? ` (${p.leap_bars.slice(0, 4).map((x) => x + 1).join(", ")}마디${p.leap_bars.length > 4 ? " 등" : ""})` : ""}`);
  add((p.fastest ?? 0) > 7 ? 2 : (p.fastest ?? 0) > 4 ? 1 : 0, `가장 빠른 곳은 1초에 ${(p.fastest ?? 0).toFixed(1)}음입니다`);
  add(odd > 0.1 ? 2 : odd > 0.03 ? 1 : 0, `조표 밖의 음이 ${p.accidentals}개입니다`);
  add(keys > 0 ? 1 : 0, `조가 ${keys}번 바뀝니다`);
  add(a.meters.length > 1 ? 1 : 0, `박자가 ${a.meters.length - 1}번 바뀝니다`);
  add(a.measures > 100 ? 1 : 0, `${a.measures}마디로 깁니다`);
  if (!why.length) why.push(`음역이 좁고(${range}반음) 빠른 음과 도약이 적습니다${dense ? `. 평균 1초에 ${dense.toFixed(1)}음입니다` : ""}`);
  return { score: v, name: v <= 1 ? "쉬움" : v <= 4 ? "보통" : "어려움", why };
}
export function songs(pieces: Piece[], facts: Facts[], inst = ""): Song[] {
  const by = new Map<string, Facts[]>(); for (const f of facts) by.set(f.piece_id, [...(by.get(f.piece_id) ?? []), f]);
  return pieces.map((piece) => { const l = by.get(piece.id) ?? [], main = (inst && l.find((f) => f.instrument === inst)) || (l.find((f) => !f.arranged) ?? l[0]); return { piece, facts: l, main, hard: main && hardness(main) }; });
}
const m = (s: Song) => s.main?.analysis, low = (s: Song) => part(s.main)?.low ?? 0, high = (s: Song) => part(s.main)?.high ?? 999;
const NOTE: Record<string, number> = { 도: 0, 레: 2, 미: 4, 파: 5, 솔: 7, 라: 9, 시: 11, C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = (n: string, acc: string, o: string) => 12 * (Number(o) + 1) + NOTE[n.toUpperCase()] + (/[#♯]/.test(acc) ? 1 : /[b♭]/.test(acc) ? -1 : 0);
const rules: [RegExp, (g: RegExpMatchArray) => Cond][] = [
  [/(\d+)\s*마디\s*(이하|보다 짧은|까지|미만|이내)/, (g) => ({ label: `${g[1]}마디 이하`, test: (s) => !!m(s) && m(s)!.measures <= +g[1] })],
  [/(\d+)\s*마디\s*(이상|넘는|보다 긴)/, (g) => ({ label: `${g[1]}마디 이상`, test: (s) => (m(s)?.measures ?? 0) >= +g[1] })],
  [/(\d+)\s*분\s*(이하|보다 짧은|안에|미만|이내)/, (g) => ({ label: `약 ${g[1]}분 이하`, test: (s) => !!m(s) && m(s)!.seconds <= +g[1] * 60 })],
  [/(가장 |제일 )?쉬운|쉽게|초보/, () => ({ label: "쉬운 곡", test: (s) => !!s.hard?.name && s.hard.score <= 1, sort: (a, b) => (a.hard?.score ?? 99) - (b.hard?.score ?? 99) })],
  [/(가장 |제일 )?어려운/, () => ({ label: "어려운 곡", test: (s) => (s.hard?.score ?? 0) >= 5, sort: (a, b) => (b.hard?.score ?? 0) - (a.hard?.score ?? 0) })],
  [/([도레미파솔라시A-Ga-g])([#♯b♭]?)([2-7])\s*(보다 높은|넘는|위)\s*음?(이|가|은)?\s*(없는|안 나오는)/, (g) => ({ label: `가장 높은 음 ${g[1].toUpperCase()}${g[2]}${g[3]} 이하`, test: (s) => high(s) <= midi(g[1], g[2], g[3]) })],
  [/([도레미파솔라시A-Ga-g])([#♯b♭]?)([2-7])\s*(보다 낮은|아래)\s*음?(이|가|은)?\s*(없는|안 나오는)/, (g) => ({ label: `가장 낮은 음 ${g[1].toUpperCase()}${g[2]}${g[3]} 이상`, test: (s) => !!s.main && low(s) >= midi(g[1], g[2], g[3]) })],
  [/높은 음(이|은)?\s*(없는|적은)/, () => ({ label: "가락이 A5 이하", test: (s) => high(s) <= 81 })],
  [/도약(이|은)?\s*(적은|없는)/, () => ({ label: "도약이 적은 곡", test: (s) => { const p = part(s.main); return !!p && p.leaps / Math.max(1, p.sung) <= 0.03; } })],
  [/도약(이|은)?\s*(많은)/, () => ({ label: "도약이 많은 곡", test: (s) => { const p = part(s.main); return !!p && p.leaps / Math.max(1, p.sung) > 0.1; } })],
  [/(\d+)\s*\/\s*(\d+)\s*박?자?|(\d+)분의\s*(\d+)\s*박자/, (g) => { const t = g[1] ? `${g[1]}/${g[2]}` : `${g[4]}/${g[3]}`; return { label: `${t}박자`, test: (s) => !!m(s)?.meters.some((x) => x.text === t) }; }],
  [/노랫말|가사/, () => ({ label: "노랫말이 있는 곡", test: (s) => !!m(s)?.parts.some((p) => (p.lyrics ?? 0) > 0) })],
  [/코드(가|이)?\s*(있는|적힌)/, () => ({ label: "코드가 있는 곡", test: (s) => (m(s)?.chords ?? 0) > 0 })],
  [/반주(가|이)?\s*있는/, () => ({ label: "반주가 있는 곡", test: (s) => (m(s)?.accomp.length ?? 0) > 0 })],
  [/운지(가|이|를)?\s*(없는|비어 있는|안 적은)/, () => ({ label: "내 운지가 없는 곡", test: (s) => !!s.main && s.facts.every((f) => !f.marked) })],
  [/운지(가|이|를)?\s*(있는|적은|정한)/, () => ({ label: "내 운지가 있는 곡", test: (s) => s.facts.some((f) => f.marked > 0) })],
  [/기호(를|가)?\s*(확인|모르는)( 안 한)?|확인할 기호/, () => ({ label: "기호를 확인할 곡", test: (s) => s.facts.some((f) => f.unknown_lines > 0) })],
  [/첼로(판|용|로)?/, () => ({ label: "첼로판이 있는 곡", test: (s) => s.facts.some((f) => f.instrument === "cello") })],
  [/느린/, () => ({ label: "느린 곡", test: (s) => { const t = m(s)?.tempos[0]?.value; return !!t && t < 76; } })],
  [/빠른/, () => ({ label: "빠른 곡", test: (s) => { const t = m(s)?.tempos[0]?.value; return !!t && t >= 120; } })],
  [/오래 안 (한|켠)|요즘 안/, () => ({ label: "한 달 넘게 안 켠 곡", test: (s) => (s.piece.practiced_at ?? s.piece.state.last?.at ?? 0) < Date.now() - 30 * 86400_000 })],
  [/즐겨 ?찾(기|는)/, () => ({ label: "즐겨찾기", test: (s) => s.piece.favorite })],
  [/연습 ?중/, () => ({ label: "연습 중인 곡", test: (s) => s.piece.practicing })],
];
export function ask(q: string): { conds: Cond[]; words: string[] } {
  let left = ` ${q} `; const conds: Cond[] = [];
  for (const [re, make] of rules) { const g = left.match(re); if (g) { conds.push(make(g)); left = left.replace(g[0], " "); } }
  const words = left.split(/\s+/).filter((w) => w && !(conds.length && /^(곡|악보|노래|찾아줘|찾기|보여줘|보여|있는|있고|그리고|중에서?|중|것|거|좀|인|의|이고|이면서|고|만)$/.test(w)));
  return { conds, words };
}
export function find(list: Song[], q: string): { list: Song[]; conds: Cond[] } {
  const { conds, words } = ask(q), hit = list.filter((s) => { const t = plain([s.piece.title, s.piece.composer, s.piece.genre, s.piece.form, s.piece.jangdan, ...s.piece.tags].join(" ")); return words.every((w) => t.includes(plain(w))) && conds.every((c) => c.test(s)); }), by = conds.find((c) => c.sort)?.sort;
  return { list: by ? hit.sort(by) : hit, conds };
}
