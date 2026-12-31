import { bestOctave, fit, shiftKey, thinned, type Family, type Profile, type Spec } from "./arrange";
import type { Note, Score } from "./model";

/**
 * 쉬운 편곡. 악기와 수준을 고르면 규칙대로 편곡 설정을 만들고, 무엇을 왜 바꿨는지 한 줄씩 남긴다.
 * 음을 새로 지어내지 않는다. 옥타브와 조를 옮기고, 꾸밈음과 빠른 음을 덜어 낼 뿐이라 하나씩 되돌릴 수 있다.
 */
export type Grade = "first" | "early" | "middle";
export const gradeNames: Record<Grade, string> = { first: "입문", early: "초급", middle: "중급" };
export const gradeTips: Record<Grade, string> = { first: "악기를 막 시작했을 때", early: "쉬운 곡을 끝까지 켤 수 있을 때", middle: "자리를 옮기며 켤 수 있을 때" };
/** 규칙 하나하나의 근거. sure 가 아니면 화면에 확인하지 못한 값이라고 적는다 */
export interface Source { text: string; url?: string; sure: boolean }
// keys: 이 조표 가운데 하나로 맞춘다. 비어 있으면 조를 바꾸지 않는다. 실제 소리의 조이고, 단조는 나란한조로 센다
export interface Rule { range: [number, number]; keys: number[]; single: boolean; grace: boolean; fast: boolean; fold: boolean; hints: boolean; src: { range: Source; keys: Source; rhythm: Source } }

const alfred = "https://images.alfred.com/cms-assets/series-guidelines/band-orchestra-series-guidelines.pdf", aps = "https://aps2016.apsva.us/wp-content/uploads/2015/02/2009-String-Music-Curriculum8-09.pdf", uil = "https://www.uiltexas.org/music/concert-sight-reading/sight-reading-band-instrument-ranges", band = "https://www.bandworld.org/pdfs/gradingchart.pdf", lcm = "https://lcme.uwl.ac.uk/media/sgsbiyh2/lcme-piano-syllabus-2026.pdf", sing = "https://reformedworship.org/resource/highs-and-lows-singing", gtr = "https://americansongwriter.com/songwriter-u-guitar-101-the-guitar-playing-songwriter-curriculum/", hg = "https://koreascience.kr/article/JAKO200709906380558.pdf", rec = "https://en.wikipedia.org/wiki/Descant_recorder";
const ok = (text: string, url: string): Source => ({ text, url, sure: true }), guess = (text = "흔히 쓰는 값이며 자료로 확인하지 못했습니다"): Source => ({ text, sure: false });
const pos1 = ok("조율과 첫 포지션 손 자리로 계산. 알프레드 1급 이하는 손을 넓히지 않고 씁니다", alfred), pos3 = ok("셋째 포지션까지 쓰는 알프레드 2급 기준에서 계산", alfred);
const stringKeys: Record<Grade, [number[], Source]> = { first: [[1, 2], ok("알링턴 공립학교 현악 과정 첫해의 음계: 사장조, 라장조", aps)], early: [[0, 1, 2], ok("알프레드 현악 1급의 조표", alfred)], middle: [[0, 1, 2, 3, -1, -2], ok("알프레드 현악 2급의 조표", alfred)] };
const windKeys: Record<Grade, [number[], Source]> = { first: [[0, -1, -2, -3], ok("밴드 월드 1급: 플랫 하나에서 셋, 학년 말에 다장조", band)], early: [[0, -1, -2, -3, -4], ok("밴드 월드 2급: 플랫 없음에서 넷까지", band)], middle: [[0, -1, -2, -3, -4, -5], ok("밴드 월드 3급: 플랫 없음에서 다섯까지", band)] };
const stringBeat = ok("알링턴 공립학교 현악 과정: 4·5학년은 8분음표까지, 6학년에 16분음표", aps), windBeat = ok("밴드 월드 등급표: 1급은 꾸밈음 없이 단순한 리듬, 2급부터 16분음표", band);
type Range3 = Record<Grade, [number, number, Source]>;
const g3 = (a: [number, number, Source], b: [number, number, Source], c: [number, number, Source]): Range3 => ({ first: a, early: b, middle: c });
const uilRange = (lv: string) => ok(`텍사스 UIL 초견 음역 ${lv}`, uil);
const guitarKeys = ok("기타에 편한 다섯 조로 사, 다, 라, 가, 마를 듭니다", gtr), noKeys: [number[], Source] = [[], guess("조를 바꾸지 않습니다. 이 악기에 쉬운 조는 자료로 확인하지 못했습니다")];
const table: Record<string, { range: Range3; keys: Record<Grade, [number[], Source]>; beat: Source }> = {
  haegum: { range: g3([56, 75, guess()], [56, 80, ok("노정욱 외(2007), 한국음향학회지: 해금의 음역은 대략 A♭3~A♭5", hg)], [56, 87, guess()]), keys: { first: noKeys, early: noKeys, middle: noKeys }, beat: guess() },
  cello: { range: g3([36, 62, pos1], [36, 62, pos1], [36, 65, pos3]), keys: stringKeys, beat: stringBeat },
  violin: { range: g3([55, 83, pos1], [55, 83, pos1], [55, 86, pos3]), keys: stringKeys, beat: stringBeat },
  viola: { range: g3([48, 76, pos1], [48, 76, pos1], [48, 79, pos3]), keys: stringKeys, beat: stringBeat },
  flute: { range: g3([65, 84, uilRange("1단계")], [65, 89, uilRange("2·3단계")], [65, 91, uilRange("4단계")]), keys: windKeys, beat: windBeat },
  altosax: { range: g3([53, 70, uilRange("1단계")], [53, 75, uilRange("2·3단계")], [53, 77, uilRange("4단계")]), keys: windKeys, beat: windBeat },
  tenorsax: { range: g3([50, 65, uilRange("1단계")], [48, 65, uilRange("2·3단계")], [48, 70, uilRange("4단계")]), keys: windKeys, beat: windBeat },
  recorder: { range: g3([72, 88, guess()], [72, 93, guess()], [72, 98, ok("소프라노 리코더의 보통 음역 C5~D7", rec)]), keys: { first: [[0, 1, -1], guess()], early: [[0, 1, 2, -1, -2], guess()], middle: noKeys }, beat: guess() },
  piano: { range: g3([60, 79, guess()], [53, 84, guess()], [48, 88, guess()]), keys: { first: [[0, 1, -1], ok("런던 음악원(LCM) 피아노 1급 초견의 조: 다, 사, 바장조", lcm)], early: [[0, 1, 2, -1], ok("런던 음악원(LCM) 2단계 음계와 1급 초견의 조", lcm)], middle: noKeys }, beat: ok("런던 음악원(LCM) 1급 초견은 4분음표보다 긴 음만 씁니다. 여기서는 8분음표까지 둡니다", lcm) },
  voice: { range: g3([55, 72, ok("Kuhn 외(1979)를 인용한 글: 대학생 75%가 G♭3~C5를 편하게 부름", sing)], [58, 74, ok("그레그 시어: 함께 부르기 편한 음역 B♭3~D5", sing)], [55, 79, guess()]), keys: { first: noKeys, early: noKeys, middle: noKeys }, beat: guess() },
  guitar: { range: g3([40, 67, guess()], [40, 71, guess()], [40, 76, guess()]), keys: { first: [[1, 0, 2], ok("사장조가 가장 시작하기 쉽고 라, 다장조가 다음", gtr)], early: [[0, 1, 2, 3, 4], guitarKeys], middle: [[0, 1, 2, 3, 4], guitarKeys] }, beat: guess() },
};
export type Own = Partial<Omit<Rule, "src">>;
export type OwnRules = Record<string, Partial<Record<Grade, Own>>>;
/** 이 악기와 수준의 규칙. 사용자가 고친 값이 먼저다 */
export function ruleFor(p: Profile, g: Grade, own: OwnRules = {}): Rule {
  const t = table[p.id], mine = own[p.id]?.[g] ?? {}, [lo, hi, src] = t?.range[g] ?? (g === "middle" ? [p.low, p.high, guess("악기에 적은 편한 음역")] : [p.easy[0], p.easy[1], guess("악기에 적은 처음 배우는 범위")]) as [number, number, Source], [keys, ks] = t?.keys[g] ?? noKeys, chosen: Source = { text: "내가 정한 값", sure: true };
  const base: Rule = { range: [Math.max(lo, p.own ? p.low : lo), Math.min(hi, p.own ? p.high : hi)], keys, single: p.family !== "keys" && p.family !== "fret", grace: g !== "middle", fast: g !== "middle", fold: true, hints: ["bowed", "wind", "voice"].includes(p.family), src: { range: src, keys: ks, rhythm: t?.beat ?? guess() } };
  return { ...base, ...mine, src: { range: mine.range ? chosen : base.src.range, keys: mine.keys ? chosen : base.src.keys, rhythm: mine.fast !== undefined || mine.grace !== undefined ? chosen : base.src.rhythm } };
}

export type Kind = "octave" | "key" | "single" | "grace" | "fast" | "fold" | "spike" | "hints";
/** 바꾼 것 하나. measure 가 없으면 곡 전체에 걸친다. id 를 off 에 넣으면 되돌아간다 */
export interface Change { id: string; kind: Kind; measure?: number; text: string; why: string; src?: Source; undone?: boolean }
export interface Easy { grade: Grade; off: string[] }
export const isGrade = (v: unknown): v is Grade => typeof v === "string" && v in gradeNames;

const names = ["다", "내림라", "라", "내림마", "마", "바", "올림바", "사", "내림가", "가", "내림나", "나"];
export const keyText = (f: number, minor = false) => f === -6 && !minor ? "내림사장조" : `${names[(((f * 7 + (minor ? 9 : 0)) % 12) + 12) % 12]}${minor ? "단조" : "장조"}`;
const signs = (f: number) => (f > 0 ? `샵 ${f}개` : f < 0 ? `플랫 ${-f}개` : "샵과 플랫이 없는");
const oct = (n: number) => `${Math.abs(n) === 12 ? "한" : Math.abs(n) === 24 ? "두" : "세"} 옥타브 ${n < 0 ? "내렸" : "올렸"}습니다`;
const inside = (m: number, r: [number, number]) => m >= r[0] && m <= r[1];
const topOf = (l: Note[]) => { const m = new Map<string, Note>(); for (const n of l) { const k = `${n.measure}|${n.at.toFixed(4)}|${n.grace ? "g" : ""}`, o = m.get(k); if (!o || (n.midi ?? -1) > (o.midi ?? -1)) m.set(k, n); } return [...m.values()].sort((a, b) => a.measure - b.measure || a.at - b.at); };

/** 규칙을 곡에 대어 편곡 설정과 바꾼 이유를 만든다. 원본 점수만 보고 정하므로 같은 입력에는 늘 같은 답이 나온다 */
export function easyPlan(xml: string, s: Score, melody: number, p: Profile, rule: Rule, off: string[], bars: (m: number) => string, name: (midi: number) => string): { spec: Partial<Spec>; changes: Change[]; left: number[] } {
  const no = new Set(off), changes: Change[] = [], add = (c: Change) => { changes.push({ ...c, undone: no.has(c.id) }); return !no.has(c.id); };
  const mine = s.notes.filter((n) => n.part === melody && n.midi !== null), line = topOf(s.notes.filter((n) => n.part === melody && (n.staff <= 1 || p.family === "keys"))).filter((n) => n.midi !== null && !n.grace), midis = line.map((n) => n.midi!);
  if (!midis.length) return { spec: {}, changes, left: [] };
  const count = new Map<number, number>(); for (const m of s.measures) count.set(m.fifths, (count.get(m.fifths) ?? 0) + 1);
  const home = [...count].sort((a, b) => b[1] - a[1])[0][0], [lo, hi] = rule.range;
  const miss = (d: number) => midis.reduce((t, m) => t + Math.max(0, lo - m - d, m + d - hi), 0) / midis.length;
  const spot = (k: number) => miss(k) === 0 ? 0 : bestOctave(midis.map((m) => m + k), { low: lo, high: hi, clef: p.clef });
  // 조를 먼저 고른다. 원래 조가 규칙에 맞고 음역에도 들면 그대로 둔다. 아니면 가장 적게 옮기는 쪽을 고른다
  let key = 0;
  if (rule.keys.length || p.family === "voice") {
    const cost = (k: number) => miss(k + spot(k)) * 4 + (rule.keys.length && !rule.keys.includes(shiftKey(home, k)) ? 40 : 0) + Math.abs(k) * 0.35 + (k ? 0.6 : 0), best = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].map((k) => ({ k, c: cost(k) })).sort((a, b) => a.c - b.c)[0].k;
    if (best && add({ id: "key", kind: "key", text: `${keyText(home)}를 ${keyText(shiftKey(home, best))}로 옮겼습니다`, why: rule.keys.length && !rule.keys.includes(home) ? `${signs(home)} 조보다 ${signs(shiftKey(home, best))} 조가 이 수준에 맞습니다. 단조 곡이면 나란한 단조로 함께 옮겨집니다. 반주와 코드도 같은 만큼 옮겼습니다` : `${name(lo)}~${name(hi)} 안에 더 많은 음이 들어옵니다. 반주와 코드도 같은 만큼 옮겼습니다`, src: rule.keys.length ? rule.src.keys : rule.src.range })) key = best;
  }
  let sound = spot(key);
  if (sound && !add({ id: "octave", kind: "octave", text: `가락 전체를 ${oct(sound)}`, why: `${p.name}의 이 수준 음역 ${name(lo)}~${name(hi)}에 가장 많은 음이 들어오는 자리입니다`, src: rule.src.range })) sound = 0;
  const up = key + sound;
  const chords = mine.some((n) => n.chord), solo = rule.single && chords && add({ id: "single", kind: "single", text: "겹친 음은 맨 위 음만 남겼습니다", why: "한 번에 한 음만 켜거나 불면 됩니다. 필요하면 되돌려 두 음을 함께 연주하세요" });
  // 꾸밈음과 빠른 음은 마디마다 되돌릴 수 있다
  const bar = (m: number) => `${bars(m)}마디`, keep = new Set<number>();
  const graces = new Map<number, number>(), quick = rule.fast ? thinned(xml, melody) : new Map<number, { cut: number; even: number }>();
  for (const n of mine) if (n.grace) graces.set(n.measure, (graces.get(n.measure) ?? 0) + 1);
  const soften = rule.fast ? "easy" as const : rule.grace ? "plain" as const : "same" as const;
  if (soften !== "same") for (const m of [...new Set([...graces.keys(), ...quick.keys()])].sort((a, b) => a - b)) {
    const g = graces.get(m) ?? 0, q = quick.get(m);
    if (!add({ id: `ease:${m}`, kind: q ? "fast" : "grace", measure: m, text: `${bar(m)}: ${[g && `꾸밈음 ${g}개를 뺐습니다`, q?.cut && `빠른 음 ${q.cut}개를 덜어 냈습니다`, q?.even && `붙점 리듬 ${q.even}곳을 고르게 폈습니다`].filter(Boolean).join(". ")}`, why: q ? "반 박마다 첫 음은 그대로 남아 가락의 뼈대가 이어집니다" : "꾸밈음 없이도 가락과 박은 그대로입니다", src: rule.src.rhythm })) keep.add(m);
  }
  // 그래도 음역을 벗어나는 곳은 악구, 마디, 음의 차례로 옥타브를 접는다. 되도록 넓게 옮겨야 가락이 덜 끊긴다
  const fold: Record<string, number> = {}, left = new Set<number>();
  if (rule.fold) {
    const phrases: Note[][] = [], starts = s.measures.reduce<number[]>((l, m) => [...l, l.at(-1)! + (m.beats * 4) / m.beatType], [0]); let end = -1, now: Note[] = [];
    for (const n of line) { const at = starts[n.measure] + n.at; if (now.length && (at > end + 1e-6 || n.measure - now[0].measure > 3)) { phrases.push(now); now = []; } now.push(n); end = at + n.dur; }
    if (now.length) phrases.push(now);
    const step = (l: Note[]) => [-12, 12, -24, 24].find((d) => l.every((n) => inside(n.midi! + up + d, rule.range)));
    const put = (l: Note[], d: number) => { for (const n of l) for (const x of mine) if (x.measure === n.measure && Math.abs(x.at - n.at) < 1e-6) fold[x.id] = d; };
    for (const ph of phrases) {
      const bad = ph.filter((n) => !inside(n.midi! + up, rule.range)); if (!bad.length) continue;
      const all = bad.length * 3 >= ph.length ? step(ph) : undefined, ms = [...new Set((all ? ph : bad).map((n) => n.measure))];
      for (const m of ms) {
        const here = ph.filter((n) => n.measure === m), out = here.filter((n) => !inside(n.midi! + up, rule.range)), whole = all ?? (out.length * 2 >= here.length ? step(here) : undefined), list = whole ? here : out, d = whole ?? step(out), worst = out.length ? out.reduce((a, b) => (Math.abs(b.midi! + up - (lo + hi) / 2) > Math.abs(a.midi! + up - (lo + hi) / 2) ? b : a)) : null;
        if (!d) { left.add(m); continue; }
        if (add({ id: `fold:${m}`, kind: "fold", measure: m, text: `${bar(m)}: ${whole ? "" : `${out.length}개 음을 `}${oct(d)}`, why: worst ? `${name(worst.midi! + up)} 음이 ${name(lo)}~${name(hi)}를 벗어납니다` : "앞뒤 마디와 한 악구라 함께 옮겼습니다", src: rule.src.range })) put(list, d); else if (out.length) left.add(m);
      }
    }
    // 앞뒤에서 한 옥타브 넘게 혼자 튀는 음은 안으로 들인다
    const pitch = (n: Note) => n.midi! + up + (fold[n.id] ?? 0);
    if (rule.fast) line.forEach((n, i) => { const a = line[i - 1], b = line[i + 1]; if (!a || !b || n.tieStart || n.tieStop || fold[n.id] !== undefined) return; const x = pitch(n) - pitch(a), y = pitch(n) - pitch(b); if (Math.abs(x) <= 12 || Math.abs(y) <= 12 || x * y < 0) return; const d = x > 0 ? -12 : 12; if (inside(pitch(n) + d, rule.range) && add({ id: `spike:${n.id}`, kind: "spike", measure: n.measure, text: `${bar(n.measure)}: 혼자 튀는 ${name(pitch(n))} 음을 ${oct(d)}`, why: "앞뒤 음과 한 옥타브 넘게 떨어져 있습니다. 가락의 느낌이 달라질 수 있으니 들어 보고 정하세요", src: guess("일반적인 편곡 방법이며 자료로 확인하지 못했습니다") })) put([n], d); });
  }
  return { spec: { key, sound, moveAll: true, clef: p.clef, write: p.write, ease: soften, keepBars: [...keep], solo, fold, easy: false }, changes, left: [...left].sort((a, b) => a - b) };
}
/** 고른 곡이 이 규칙에 얼마나 맞는지 목록에서 미리 본다 */
export const easyFit = (low: number, high: number, p: Profile, r: Rule) => fit(low, high, { low: r.range[0], high: r.range[1], easy: r.range, clef: p.clef });
export const easyFamilies: Family[] = ["bowed", "wind", "keys", "fret", "voice", "haegum"];
