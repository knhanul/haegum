/** YIN 음높이 추정. 단선율만 다룬다. 확실하지 않으면 hz 를 0 으로 둔다 */
export interface Frame { t: number; hz: number; clarity: number; rms: number }
export interface YinOptions { min: number; max: number; threshold: number; floor: number }
export const yinDefaults: YinOptions = { min: 90, max: 1800, threshold: 0.15, floor: 0.004 };

export class Yin {
  readonly size: number;
  private half: number;
  private d: Float32Array;
  private lo: number;
  constructor(private rate: number, private o: YinOptions = yinDefaults) {
    const top = Math.ceil(rate / o.min) + 2;
    this.lo = Math.max(2, Math.floor(rate / o.max));
    this.half = Math.max(top, Math.round(rate * 0.021));
    this.size = this.half + top;
    this.d = new Float32Array(top);
  }
  /** buf 는 size 개 표본 */
  detect(buf: Float32Array, t: number): Frame {
    let e = 0;
    for (let i = 0; i < buf.length; i++) e += buf[i] * buf[i];
    const rms = Math.sqrt(e / buf.length);
    if (rms < this.o.floor) return { t, hz: 0, clarity: 0, rms };
    const { d, half } = this, n = d.length;
    let sum = 0, tau = 0;
    d[0] = 1;
    for (let k = 1; k < n; k++) {
      let s = 0;
      for (let i = 0; i < half; i++) { const x = buf[i] - buf[i + k]; s += x * x; }
      sum += s;
      d[k] = sum ? (s * k) / sum : 1;
    }
    for (let k = this.lo; k < n - 1; k++) if (d[k] < this.o.threshold) { while (k + 1 < n - 1 && d[k + 1] < d[k]) k++; tau = k; break; }
    if (!tau) { let best = this.lo; for (let k = this.lo; k < n - 1; k++) if (d[k] < d[best]) best = k; return { t, hz: 0, clarity: 1 - d[best], rms }; }
    // 배음 때문에 한 옥타브 아래를 고르는 일을 막으려고 절반 주기도 거의 같게 맞는지 본다
    const h = Math.round(tau / 2);
    if (h >= this.lo && Math.min(d[h - 1], d[h], d[h + 1]) < d[tau] + 0.02) tau = [h - 1, h, h + 1].reduce((a, b) => (d[b] < d[a] ? b : a));
    const a = d[tau - 1], b = d[tau], c = d[tau + 1], den = a - 2 * b + c;
    const shift = den > 1e-9 ? Math.max(-1, Math.min(1, (a - c) / (2 * den))) : 0;
    return { t, hz: this.rate / (tau + shift), clarity: 1 - b, rms };
  }
}

/** 녹음 파일처럼 이미 있는 소리를 통째로 분석한다 */
export function track(samples: Float32Array, rate: number, hop = 0.01, o = yinDefaults): Frame[] {
  const y = new Yin(rate, o), step = Math.max(1, Math.round(rate * hop)), out: Frame[] = [];
  for (let i = 0; i + y.size <= samples.length; i += step) out.push(y.detect(samples.subarray(i, i + y.size), (i + y.size / 2) / rate));
  return out;
}
