/** 음 이름과 12율명. 율명과 실음의 관계는 기준음(황종)에 따라 달라지므로 늘 기준을 받아 계산한다 */
const SHARP = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLAT = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const SOL = ["도", "도♯", "레", "미♭", "미", "파", "파♯", "솔", "라♭", "라", "시♭", "시"];
export const noteName = (midi: number, flats = true) => { const m = Math.round(midi); return `${(flats ? FLAT : SHARP)[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`; };
/** 조표의 으뜸음을 도로 읽는 계이름 */
export const solfege = (midi: number, fifths: number) => SOL[(((Math.round(midi) - ((fifths * 7) % 12)) % 12) + 12) % 12];
export const midiHz = (midi: number, a4 = 440) => a4 * 2 ** ((midi - 69) / 12);
export const hzMidi = (hz: number, a4 = 440) => 69 + 12 * Math.log2(hz / a4);
export const cents = (hz: number, target: number) => 1200 * Math.log2(hz / target);

export const YUL = ["황", "대", "태", "협", "고", "중", "유", "임", "이", "남", "무", "응"] as const;
export const YUL_HAN = ["黃", "大", "太", "夾", "姑", "仲", "蕤", "林", "夷", "南", "無", "應"] as const;
/** 해금 교재와 정악 기보에서 널리 쓰는 황종 = E♭4. 사용자가 바꿀 수 있다 */
export const HWANG = 63;
export const yulOf = (midi: number, hwang = HWANG) => { const d = Math.round(midi) - hwang; return { i: ((d % 12) + 12) % 12, oct: Math.floor(d / 12) }; };
export const yulMidi = (i: number, oct: number, hwang = HWANG) => hwang + i + 12 * oct;
const LOW = ["", "탁", "배탁"], HIGH = ["", "청", "중청"];
export const yulName = (i: number, oct: number) => `${(oct < 0 ? LOW[-oct] : HIGH[oct]) ?? ""}${YUL[i]}`;
/** 배탁중, 탁황, 황, 청태, 중청임, 黃 모두 읽는다 */
export function parseYul(s: string): { i: number; oct: number } | null {
  const t = s.trim();
  const m = /^(배탁|하배|탁|배|중청|청)?(.)$/u.exec(t);
  if (!m) return null;
  // 중청은 두 옥타브 위, 그냥 '중'은 중려다
  const i = Math.max(YUL.indexOf(m[2] as never), YUL_HAN.indexOf(m[2] as never));
  if (i < 0) return null;
  const oct = { 배탁: -2, 하배: -2, 탁: -1, 배: -1, 청: 1, 중청: 2 }[m[1] ?? ""] ?? 0;
  return { i, oct };
}
