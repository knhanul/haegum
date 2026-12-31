import type { Hit } from "../music/jangdan";
import type { Voice } from "../practice/transport";
import { context, out, type Bus } from "./engine";

const NAMES = ["C", "Cs", "D", "Ds", "E", "F", "Fs", "G", "Gs", "A", "As", "B"];
/** 받아 둔 음원은 A0 부터 단3도 간격이다 */
const sampleOf = (midi: number) => Math.min(108, Math.max(21, 21 + Math.round((midi - 21) / 3) * 3));
const loaded = new Map<number, AudioBuffer>();
const loading = new Map<number, Promise<void>>();
let tuning = 440;
let failed = false;
export const setTuning = (a4: number) => { tuning = a4; };
export const pianoFailed = () => failed;

function load(s: number) {
  let p = loading.get(s);
  if (!p) {
    p = (async () => {
      const res = await fetch(`/audio/piano/${NAMES[s % 12]}${Math.floor(s / 12) - 1}.mp3`);
      if (!res.ok) throw new Error(String(res.status));
      const raw = await context().decodeAudioData(await res.arrayBuffer()), d = raw.getChannelData(0);
      let i = 0;
      while (i < d.length && Math.abs(d[i]) < 0.004) i++; // 앞쪽의 빈 소리를 잘라야 박에 맞는다
      const from = Math.max(0, i - Math.round(raw.sampleRate * 0.002)), len = Math.min(raw.length - from, raw.sampleRate * 12);
      const b = context().createBuffer(raw.numberOfChannels, len, raw.sampleRate);
      for (let c = 0; c < raw.numberOfChannels; c++) b.copyToChannel(raw.getChannelData(c).subarray(from, from + len), c);
      loaded.set(s, b);
      failed = false;
    })().catch((e) => { loading.delete(s); failed = true; throw e; });
    loading.set(s, p);
  }
  return p;
}
/** 파일로 섞을 때 쓰는 음원과 배속 */
export const pianoBuffer = (midi: number) => { const s = sampleOf(midi), b = loaded.get(s); return b && { buffer: b, rate: 2 ** ((midi - s) / 12) * (tuning / 440) }; };
/** 쓸 음만 미리 받는다. 받지 못하면 false. 이때는 전자음으로 대신 울린다 */
export async function loadPiano(midis: Iterable<number>): Promise<boolean> {
  const need = new Set([...midis].map(sampleOf));
  return (await Promise.allSettled([...need].map(load))).every((r) => r.status === "fulfilled");
}

function voice(when: number, g: GainNode, nodes: AudioScheduledSourceNode[]): Voice {
  return { when, stop: (at) => {
    // 아직 울리지 않은 소리는 없애고, 울리는 소리는 짧게 줄여 끊는 잡음을 막는다
    const t = Math.max(at, context().currentTime);
    if (when >= t) { for (const n of nodes) { try { n.stop(0); } catch { /* 이미 끝남 */ } n.disconnect(); } return; }
    g.gain.cancelAndHoldAtTime?.(t);
    if (!g.gain.cancelAndHoldAtTime) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); }
    g.gain.linearRampToValueAtTime(0, t + 0.03);
    for (const n of nodes) { try { n.stop(t + 0.04); } catch { /* 이미 끝남 */ } }
  } };
}

export function piano(midi: number, when: number, dur: number, vol = 1): Voice {
  const c = context(), s = sampleOf(midi), buf = loaded.get(s), g = new GainNode(c, { gain: vol });
  const end = when + Math.max(0.08, dur);
  g.connect(out("piano"));
  g.gain.setValueAtTime(vol, when);
  g.gain.setValueAtTime(vol, end);
  g.gain.exponentialRampToValueAtTime(0.0008 * vol + 1e-6, end + 0.12);
  let n: AudioScheduledSourceNode;
  if (buf) n = new AudioBufferSourceNode(c, { buffer: buf, playbackRate: 2 ** ((midi - s) / 12) * (tuning / 440) });
  else { void load(s).catch(() => {}); n = new OscillatorNode(c, { type: "triangle", frequency: tuning * 2 ** ((midi - 69) / 12) }); }
  n.connect(g);
  n.start(when);
  n.stop(end + 0.13);
  n.onended = () => g.disconnect();
  return voice(when, g, [n]);
}

export type Timbre = "piano" | "bowed" | "wind" | "pluck" | "voice";
export const timbreNames: Record<Timbre, string> = { piano: "피아노", bowed: "활로 켜는 소리", wind: "부는 소리", pluck: "뜯는 소리", voice: "사람 소리" };
/** 악기 번호(GM)를 소리 결로 바꾼다. 실제 악기 녹음이 아니라 음높이와 이어짐을 견주어 들으려는 합성음이다 */
export const timbreOf = (program: number | null): Timbre => (program === null || program < 24 ? "piano" : program < 40 ? "pluck" : program < 52 || program === 110 ? "bowed" : program < 56 ? "voice" : program < 80 ? "wind" : "piano");
export function tone(kind: Exclude<Timbre, "piano">, midi: number, when: number, dur: number, vol = 1): Voice {
  const c = context(), hz = tuning * 2 ** ((midi - 69) / 12), g = new GainNode(c, { gain: 0 }), f = new BiquadFilterNode(c, { type: "lowpass", Q: 0.5, frequency: { bowed: Math.min(5200, 900 + hz * 4), wind: 900 + hz * 2.2, pluck: 700 + hz * 5, voice: 700 + hz * 2 }[kind] });
  const nodes: AudioScheduledSourceNode[] = [new OscillatorNode(c, { type: kind === "bowed" ? "sawtooth" : "triangle", frequency: hz })], end = when + Math.max(0.1, dur), peak = vol * { bowed: 0.3, wind: 0.6, pluck: 0.7, voice: 0.55 }[kind];
  if (kind !== "bowed") nodes.push(new OscillatorNode(c, { type: "sine", frequency: hz * 2, detune: 2 }));
  if (kind !== "pluck" && dur > 0.35) { const v = new OscillatorNode(c, { frequency: 5.3 }), d = new GainNode(c, { gain: 0 }); d.gain.setValueAtTime(0, when + 0.2); d.gain.linearRampToValueAtTime(hz * 0.006, when + 0.5); v.connect(d); for (const n of nodes) d.connect((n as OscillatorNode).frequency); nodes.push(v); }
  nodes.forEach((n, i) => { if (i < (kind === "bowed" ? 1 : 2)) { const a = new GainNode(c, { gain: i ? 0.22 : 1 }); n.connect(a).connect(f); } });
  g.gain.setValueAtTime(0, when);
  if (kind === "pluck") { g.gain.linearRampToValueAtTime(peak, when + 0.004); g.gain.exponentialRampToValueAtTime(0.001, when + Math.min(2.4, Math.max(0.3, dur * 1.2))); }
  else { g.gain.linearRampToValueAtTime(peak, when + (kind === "bowed" ? 0.045 : 0.03)); g.gain.setValueAtTime(peak * 0.92, Math.max(when + 0.05, end - 0.03)); g.gain.linearRampToValueAtTime(0, end + 0.06); }
  f.connect(g).connect(out("piano"));
  for (const n of nodes) { n.start(when); n.stop(end + 0.1); }
  nodes[0].onended = () => g.disconnect();
  return voice(when, g, nodes);
}

export type ClickKind = "click" | "wood" | "beep";
let clickKind: ClickKind = "click";
export const setClickKind = (k: ClickKind) => { clickKind = k; };
export function click(when: number, acc: 0 | 1 | 2 | 3 = 0, vol = 1): Voice {
  const c = context(), hz = { click: [1000, 1300, 1800, 750], wood: [620, 760, 980, 480], beep: [880, 1175, 1760, 660] }[clickKind][acc];
  const g = new GainNode(c, { gain: 0 }), peak = vol * [0.55, 0.75, 1, 0.3][acc], len = clickKind === "beep" ? 0.07 : 0.035;
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(peak, when + 0.001);
  g.gain.exponentialRampToValueAtTime(0.0005, when + len);
  const o = new OscillatorNode(c, { type: clickKind === "click" ? "square" : "sine", frequency: hz });
  o.connect(g).connect(out("click"));
  o.start(when);
  o.stop(when + len + 0.01);
  o.onended = () => g.disconnect();
  return voice(when, g, [o]);
}

let noise: AudioBuffer | null = null;
function noiseBuffer() {
  if (noise) return noise;
  const c = context();
  noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}
/** 합성 장구. 실제 장구 녹음이 아니라 북편의 낮은 울림과 채편의 밝은 타격을 흉내 낸 소리다 */
export function janggu(hit: Hit, when: number, vol = 1): Voice {
  const c = context(), g = new GainNode(c, { gain: 1 }), nodes: AudioScheduledSourceNode[] = [];
  g.connect(out("janggu"));
  const drum = (at: number, v: number) => {
    const o = new OscillatorNode(c, { type: "sine" }), a = new GainNode(c, { gain: 0 }), o2 = new OscillatorNode(c, { type: "sine", frequency: 176 }), a2 = new GainNode(c, { gain: 0 });
    o.frequency.setValueAtTime(150, at); o.frequency.exponentialRampToValueAtTime(92, at + 0.09);
    a.gain.setValueAtTime(0, at); a.gain.linearRampToValueAtTime(v, at + 0.004); a.gain.exponentialRampToValueAtTime(0.001, at + 0.42);
    a2.gain.setValueAtTime(0, at); a2.gain.linearRampToValueAtTime(v * 0.35, at + 0.003); a2.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
    o.connect(a).connect(g); o2.connect(a2).connect(g);
    for (const x of [o, o2]) { x.start(at); x.stop(at + 0.45); nodes.push(x); }
  };
  const stick = (at: number, v: number, edge = false) => {
    const n = new AudioBufferSourceNode(c, { buffer: noiseBuffer() }), f = new BiquadFilterNode(c, { type: "bandpass", frequency: edge ? 3200 : 1900, Q: edge ? 3 : 1.4 }), a = new GainNode(c, { gain: 0 });
    a.gain.setValueAtTime(0, at); a.gain.linearRampToValueAtTime(v * 1.5, at + 0.0015); a.gain.exponentialRampToValueAtTime(0.001, at + (edge ? 0.05 : 0.09));
    n.connect(f).connect(a).connect(g); n.start(at, Math.random() * 0.5); n.stop(at + 0.12); nodes.push(n);
    const o = new OscillatorNode(c, { type: "triangle", frequency: edge ? 720 : 430 }), b = new GainNode(c, { gain: 0 });
    b.gain.setValueAtTime(0, at); b.gain.linearRampToValueAtTime(v * 0.5, at + 0.0015); b.gain.exponentialRampToValueAtTime(0.001, at + 0.1);
    o.connect(b).connect(g); o.start(at); o.stop(at + 0.12); nodes.push(o);
  };
  if (hit === "덩" || hit === "쿵") drum(when, vol);
  if (hit === "덩" || hit === "덕") stick(when, vol * 0.8);
  if (hit === "변죽") stick(when, vol * 0.7, true);
  if (hit === "기덕") { stick(when - Math.min(0.055, Math.max(0, when - c.currentTime)), vol * 0.4); stick(when, vol * 0.8); }
  if (hit === "더러") for (let i = 0; i < 4; i++) stick(when + i * 0.045, vol * (0.55 - i * 0.09));
  nodes.at(-1)!.onended = () => setTimeout(() => g.disconnect(), 500);
  return voice(when, g, nodes);
}

/** 끊기지 않는 기준음. 활로 켜는 소리에 가깝게 배음을 넣는다 */
export function drone(midi: number, bus: Bus = "drone"): { stop: () => void; set: (midi: number) => void } {
  const c = context(), hz = (m: number) => tuning * 2 ** ((m - 69) / 12), g = new GainNode(c, { gain: 0 }), f = new BiquadFilterNode(c, { type: "lowpass", frequency: 2200, Q: 0.3 });
  const list = [new OscillatorNode(c, { type: "sawtooth", frequency: hz(midi) }), new OscillatorNode(c, { type: "sine", frequency: hz(midi) })];
  for (const o of list) { o.connect(f); o.start(); }
  f.connect(g).connect(out(bus));
  g.gain.setTargetAtTime(0.28, c.currentTime, 0.06);
  let done = false;
  return {
    set: (m) => list.forEach((o) => o.frequency.setTargetAtTime(hz(m), c.currentTime, 0.02)),
    stop: () => { if (done) return; done = true; g.gain.setTargetAtTime(0, c.currentTime, 0.04); list.forEach((o) => o.stop(c.currentTime + 0.3)); setTimeout(() => g.disconnect(), 500); },
  };
}
