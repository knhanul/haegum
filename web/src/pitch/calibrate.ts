import { median } from "./analyze";

/** 스피커로 낸 짧은 소리가 마이크에 돌아온 때를 찾아 지연(초)을 잰다. 흩어지면 null */
export function measureDelay(x: Float32Array, rate: number, t0: number, played: number[]): { delay: number; spread: number } | null {
  const w = Math.round(rate * 0.002), env: number[] = [];
  for (let i = 0; i + w <= x.length; i += w) { let e = 0; for (let k = i + 1; k < i + w; k++) { const d = x[k] - x[k - 1]; e += d * d; } env.push(Math.sqrt(e / w)); }
  const floor = median(env) + 1e-5, found: number[] = [];
  for (const p of played) {
    const a = Math.floor(((p - t0) * rate) / w), part = env.slice(Math.max(0, a), a + Math.round(0.45 / 0.002));
    const top = Math.max(0, ...part);
    if (top < floor * 6) continue;
    const at = part.findIndex((e) => e > top * 0.35);
    found.push(((Math.max(0, a) + at) * w) / rate + t0 - p);
  }
  if (found.length < Math.max(3, played.length * 0.6)) return null;
  const delay = median(found), spread = median(found.map((v) => Math.abs(v - delay)));
  return spread > 0.012 ? null : { delay: Math.round(delay * 1000) / 1000, spread };
}
