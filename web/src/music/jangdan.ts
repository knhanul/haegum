import type { Ev, Phase } from "../practice/phase";

/** 장구 치는 법. 덩은 양손, 쿵(궁)은 북편, 덕(딱)은 채편, 기덕은 겹쳐 치기, 더러러러는 채 굴리기 */
export type Hit = "덩" | "쿵" | "덕" | "기덕" | "더러" | "변죽";
export const hits: Hit[] = ["덩", "쿵", "덕", "기덕", "더러", "변죽"];
export interface Stroke { at: number; hit: Hit; say: string; acc?: boolean } // at 은 0부터 세는 소박
export interface Jangdan { id: string; name: string; meter: string; groups: number[]; strokes: Stroke[]; bpm: number; unit: string; tempo: string; note: string; source: { name: string; url: string }[]; own?: boolean }

const dict = (n: number, name: string) => ({ name: `국악사전 ${name}`, url: `https://www.gugak.go.kr/ency/topic/view/${n}` });
const wiki = { name: "위키백과 장단", url: "https://ko.wikipedia.org/wiki/장단" };
const aks = (id: string, name: string) => ({ name: `한국민족문화대백과 ${name}`, url: `https://encykorea.aks.ac.kr/Article/${id}` });
const s = (text: string): Stroke[] => text.trim().split(/\s+/).map((x) => {
  const m = /^([가-힣]+)([\d.]+)(!?)$/.exec(x)!;
  const map: Record<string, Hit> = { 덩: "덩", 쿵: "쿵", 궁: "쿵", 구웅: "쿵", 덕: "덕", 딱: "덕", 기덕: "기덕", 더러러러: "더러", 변죽: "변죽" };
  return { at: Number(m[2]), hit: map[m[1]], say: m[1], ...(m[3] ? { acc: true } : {}) };
});
const three = (n: number) => Array.from({ length: n }, () => 3), two = (n: number) => Array.from({ length: n }, () => 2);
const unknown = "출처에서 빠르기를 확인하지 못해 연습 시작값만 넣었습니다.";

export const jangdans: Jangdan[] = [
  { id: "semachi", name: "세마치", meter: "9/8", groups: three(3), strokes: s("덩0! 덩3 덕5 쿵6 덕7"), bpm: 90, unit: "점4분음표", tempo: unknown, note: "", source: [wiki, aks("E0048356", "장단")] },
  { id: "gutgeori", name: "굿거리", meter: "12/8", groups: three(4), strokes: s("덩0! 기덕2 쿵3 더러러러5 쿵6 기덕8! 쿵9 더러러러11"), bpm: 80, unit: "점4분음표", tempo: "점4분음표 80~90", note: "강세는 1, 9번째 소박", source: [dict(1321, "굿거리")] },
  { id: "jungmori", name: "중모리", meter: "12/4", groups: two(12), strokes: s("덩0! 궁2 딱4 궁6 딱8 딱10 딱11 궁12 궁14 딱16! 구웅18 궁22"), bpm: 84, unit: "4분음표", tempo: "4분음표 80~90", note: "아홉째 박에 강세", source: [dict(1322, "중모리")] },
  { id: "jungjungmori", name: "중중모리", meter: "12/8", groups: three(4), strokes: s("덩0! 덕2 쿵3 덕4 덕5 쿵6 쿵7 덕8! 쿵9 쿵11"), bpm: 80, unit: "점4분음표", tempo: "점4분음표 80~90 (곡에 따라 50~90)", note: "아홉째 소박에 강세", source: [dict(1319, "중중모리")] },
  { id: "jajinmori", name: "자진모리", meter: "12/8", groups: three(4), strokes: s("덩0! 쿵3 쿵6 덕8! 쿵9"), bpm: 100, unit: "점4분음표", tempo: "점4분음표 100~110 (곡에 따라 90~144)", note: "", source: [dict(1318, "자진모리")] },
  { id: "hwimori", name: "휘모리 (단모리)", meter: "4/4", groups: two(4), strokes: s("덩0! 덩2 쿵4 덕5 쿵6"), bpm: 116, unit: "4분음표", tempo: unknown, note: "가야금산조에서는 단모리라고도 부릅니다.", source: [dict(1594, "휘모리"), wiki] },
  { id: "jinyang-push", name: "진양조 (맺는 각)", meter: "18/8", groups: three(6), strokes: s("덩0! 덕12"), bpm: 40, unit: "점4분음표", tempo: unknown, note: "네 각이 밀고 달고 맺고 푸는 흐름으로 이어집니다. 이것은 맺는 각의 골격입니다.", source: [aks("E0054786", "진양")] },
  { id: "jinyang", name: "진양조 (푸는 각)", meter: "18/8", groups: three(6), strokes: s("덩0! 쿵12 쿵15"), bpm: 40, unit: "점4분음표", tempo: unknown, note: "푸는 각의 골격입니다.", source: [aks("E0054786", "진양")] },
  { id: "eotmori", name: "엇모리", meter: "10/8", groups: [3, 2, 3, 2], strokes: s("덩0! 궁2 딱3 궁5 궁7 딱8!"), bpm: 100, unit: "3소박 한 박", tempo: unknown, note: "3+2+3+2 로 묶입니다. 긴 박과 짧은 박이 번갈아 나옵니다.", source: [aks("E0036249", "엇모리")] },
  { id: "jajin-taryeong", name: "잦은타령 (볶는타령)", meter: "12/8", groups: three(4), strokes: s("덩0! 변죽6! 변죽8!"), bpm: 110, unit: "점4분음표", tempo: "3소박 조금 빠른 4박자. 숫자는 연습 시작값", note: "타령을 빠르게 치는 장단입니다. 전체 구음을 확인하지 못해 박과 강세의 골격만 넣었습니다.", source: [aks("E0058697", "타령장단")] },
  { id: "taryeong", name: "타령", meter: "12/8", groups: three(4), strokes: s("덩0! 변죽6! 변죽8"), bpm: 70, unit: "점4분음표", tempo: unknown, note: "전체 구음을 확인하지 못해 박과 강세의 골격만 넣었습니다.", source: [aks("E0058697", "타령")] },
];

export const sobak = (j: Pick<Jangdan, "groups">) => j.groups.reduce((a, b) => a + b, 0);
/** 큰박이 시작하는 소박 자리 */
export const beatStarts = (j: Pick<Jangdan, "groups">) => j.groups.map((_, i) => j.groups.slice(0, i).reduce((a, b) => a + b, 0));

export interface JangdanPlay { bpm: number; mute: "none" | "left" | "right"; every: number; random: number; click: boolean; bars: number; seed: number } // every: 몇 장단마다 한 장단을 비울지. random: 비울 확률(%)
/** 한 장단을 한 토막으로 끝없이 만든다. 소박의 길이는 가장 많은 묶음을 한 박으로 본다 */
export function* jangdanPhases(j: Jangdan, o: () => JangdanPlay, evs?: (bar: number, unit: number) => Ev[]): Generator<Phase> {
  const main = Math.max(...j.groups);
  let seed = o().seed || 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let bar = 0; o().bars === 0 || bar < o().bars; bar++) {
    const p = o(), unit = 60 / p.bpm / main;
    const quiet = (p.every > 1 && bar % p.every === p.every - 1) || rnd() * 100 < p.random;
    const list: Ev[] = quiet ? [] : j.strokes.filter((x) => !(p.mute === "left" && x.hit === "쿵") && !(p.mute === "right" && x.hit !== "쿵" && x.hit !== "덩")).map((x) => ({
      t: x.at * unit, k: "janggu", hit: x.hit === "덩" && p.mute === "left" ? "덕" : x.hit === "덩" && p.mute === "right" ? "쿵" : x.hit, vol: x.acc ? 1 : 0.72 }));
    if (p.click) beatStarts(j).forEach((at, i) => list.push({ t: at * unit, k: "click", acc: i ? 0 : 2 }));
    if (evs) list.push(...evs(bar, unit));
    list.sort((a, b) => a.t - b.t);
    yield { kind: "play", label: quiet ? "빈 장단" : j.name, round: bar + 1, rounds: p.bars, rate: 1, bpm: p.bpm, dur: sobak(j) * unit, evs: list, origin: 0, cursor: true, piano: 0, record: false, data: { quiet, unit, id: j.id } };
  }
}
export interface ChainItem { id: string; bars: number; bpm: number }
/** 여러 장단을 정한 수만큼 차례로 잇는다. times 번 돌고, 0 이면 멈출 때까지 돈다 */
export function* jangdanChain(items: { j: Jangdan; bars: number; bpm: number }[], o: () => JangdanPlay, times: number): Generator<Phase> {
  if (!items.length) return;
  for (let n = 0; times === 0 || n < times; n++) for (const it of items) yield* jangdanPhases(it.j, () => ({ ...o(), bpm: it.bpm, bars: Math.max(1, it.bars), seed: o().seed + n }));
}
