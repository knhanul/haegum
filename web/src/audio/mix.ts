import type { Timeline } from "../music/timeline";
import type { TakeEdit } from "../lib/types";
import { laps, type Mark } from "../practice/align";
import { loadPiano, pianoBuffer } from "./sounds";

/** 조용한 때의 소리 크기를 잡음으로 보고, 그보다 조금 큰 데까지 부드럽게 줄인다. 연주 소리는 건드리지 않는다 */
export function quiet(x: Float32Array, rate: number, amount: number): Float32Array {
  if (amount <= 0) return x;
  const n = Math.max(1, Math.round(rate * 0.02)), env: number[] = [];
  for (let i = 0; i < x.length; i += n) { let s = 0; const e = Math.min(x.length, i + n); for (let k = i; k < e; k++) s += x[k] * x[k]; env.push(Math.sqrt(s / (e - i))); }
  const floor = [...env].sort((a, b) => a - b)[Math.floor(env.length * 0.1)] || 0, edge = Math.max(1e-5, floor * 2.2), low = 1 - amount, out = new Float32Array(x.length);
  let g = 1;
  for (let j = 0; j < env.length; j++) {
    const v = Math.min(1, Math.max(0, (env[j] - edge) / (edge * 1.5))), to = low + (1 - low) * v, from = g;
    g = to > g ? to : g + (to - g) * 0.25; // 빨리 열고 천천히 닫아 음 끝이 잘리지 않는다
    for (let k = 0; k < n && j * n + k < x.length; k++) out[j * n + k] = x[j * n + k] * (from + ((g - from) * k) / n);
  }
  return out;
}
/** 악보의 반주를 녹음의 시각에 맞춰 늘어놓는다 */
export function backingNotes(line: Timeline, marks: Mark[] | undefined, dur: number, parts: number[]): { t: number; d: number; midi: number }[] {
  return laps(marks, dur).flatMap((l) => line.notes.filter((n) => parts.includes(n.part) && n.durSec > 0).map((n) => ({ t: l.rec + (n.sec - l.score) / l.rate, d: n.durSec / l.rate, midi: n.midi })).filter((n) => n.t >= l.rec - 0.01 && n.t < l.end));
}
function room(c: BaseAudioContext): AudioBuffer {
  const len = Math.round(c.sampleRate * 1.8), b = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let last = 0; for (let i = 0; i < len; i++) { last = last * 0.6 + (Math.random() * 2 - 1) * 0.4; d[i] = last * (1 - i / len) ** 3; } }
  return b;
}
export const editOf = (e: TakeEdit, dur: number) => ({ from: Math.min(dur, Math.max(0, e.from ?? 0)), to: Math.min(dur, e.to ?? dur), gain: e.gain ?? 1, reverb: e.reverb ?? 0, denoise: e.denoise ?? 0, backing: e.backing ?? 0, shift: e.shift ?? 0 });
/** 원본은 그대로 두고 고른 값으로 새 소리를 만든다. 미리 듣기와 파일 저장이 같은 결과를 쓴다 */
export async function mix(src: AudioBuffer, edit: TakeEdit, notes: { t: number; d: number; midi: number }[]): Promise<AudioBuffer> {
  const o = editOf(edit, src.duration), len = Math.max(0.1, o.to - o.from), rate = src.sampleRate, c = new OfflineAudioContext(2, Math.ceil((len + (o.reverb ? 1.2 : 0.05)) * rate), rate);
  const own = c.createBuffer(1, src.length, rate); own.copyToChannel(quiet(src.getChannelData(0), rate, o.denoise) as Float32Array<ArrayBuffer>, 0);
  const s = new AudioBufferSourceNode(c, { buffer: own }), cut = new BiquadFilterNode(c, { type: "highpass", frequency: o.denoise ? 90 : 10 }), g = new GainNode(c, { gain: 0 }), limit = new DynamicsCompressorNode(c, { threshold: -3, ratio: 16, attack: 0.002, release: 0.12 });
  g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(o.gain, 0.01); g.gain.setValueAtTime(o.gain, Math.max(0.02, len - 0.03)); g.gain.linearRampToValueAtTime(0, len);
  s.connect(cut).connect(g).connect(limit).connect(c.destination);
  if (o.reverb) { const r = new ConvolverNode(c, { buffer: room(c) }), w = new GainNode(c, { gain: o.reverb * 0.9 }); g.connect(r).connect(w).connect(limit); }
  s.start(0, o.from, len);
  if (o.backing > 0 && notes.length) {
    await loadPiano(notes.map((n) => n.midi));
    const bg = new GainNode(c, { gain: o.backing * 0.7 }); bg.connect(limit);
    for (const n of notes) { const p = pianoBuffer(n.midi), t = n.t + o.shift - o.from; if (!p || t < 0 || t >= len) continue; const v = new GainNode(c, { gain: 1 }), a = new AudioBufferSourceNode(c, { buffer: p.buffer, playbackRate: p.rate }), end = Math.min(len, t + n.d); v.gain.setValueAtTime(1, end); v.gain.linearRampToValueAtTime(0, end + 0.1); a.connect(v).connect(bg); a.start(t); a.stop(end + 0.12); }
  }
  return c.startRendering();
}
export function wav(b: AudioBuffer): Blob {
  const n = b.numberOfChannels, len = b.length * n * 2, v = new DataView(new ArrayBuffer(44 + len)), put = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  put(0, "RIFF"); v.setUint32(4, 36 + len, true); put(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, n, true); v.setUint32(24, b.sampleRate, true); v.setUint32(28, b.sampleRate * n * 2, true); v.setUint16(32, n * 2, true); v.setUint16(34, 16, true); put(36, "data"); v.setUint32(40, len, true);
  const ch = Array.from({ length: n }, (_, i) => b.getChannelData(i));
  for (let i = 0, o = 44; i < b.length; i++) for (const c of ch) { v.setInt16(o, Math.max(-1, Math.min(1, c[i])) * 32767, true); o += 2; }
  return new Blob([v], { type: "audio/wav" });
}
