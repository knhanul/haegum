export interface Loop { a: number | null; b: number | null; on: boolean }
export const noLoop: Loop = { a: null, b: null, on: false };
export const MIN_LOOP = 0.5;

/** 단위는 초. A 를 B 뒤에 찍으면 새 구간을 시작한 것으로 보고 B 를 지운다 */
export function setA(l: Loop, t: number): Loop {
  const keep = l.b !== null && l.b - t >= MIN_LOOP;
  return { a: t, b: keep ? l.b : null, on: keep && l.on };
}
export function setB(l: Loop, t: number): { loop: Loop; error?: string } {
  if (l.a === null) return { loop: l, error: "먼저 A 지점을 지정해 주세요." };
  if (t - l.a < MIN_LOOP) return { loop: l, error: "B 는 A 보다 0.5초 이상 뒤여야 합니다." };
  return { loop: { ...l, b: t, on: true } };
}
/** 재생 위치가 구간 끝에 닿았으면 돌아갈 위치를 준다 */
export function loopTarget(l: Loop, t: number, ended = false): number | null {
  return l.on && l.a !== null && l.b !== null && (ended || t >= l.b - 0.02) ? l.a : null;
}
/** 사용자가 직접 구간 밖으로 이동했는지 */
export const outside = (l: Loop, t: number) => l.on && l.a !== null && l.b !== null && (t < l.a - 0.05 || t > l.b + 0.05);
