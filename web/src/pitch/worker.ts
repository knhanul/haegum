import { Yin, type Frame } from "./yin";

let yin: Yin | null = null, rate = 48000, buf: Float32Array = new Float32Array(0), at = 0;
addEventListener("message", (e: MessageEvent<{ rate?: number; t?: number; x?: Float32Array }>) => {
  if (e.data.rate) { rate = e.data.rate; yin = new Yin(rate); buf = new Float32Array(0); return; }
  const { t, x } = e.data;
  if (!yin || !x || t === undefined) return;
  if (!buf.length || Math.abs(at + buf.length / rate - t) > 0.02) { buf = x; at = t; }
  else { const n = new Float32Array(buf.length + x.length); n.set(buf); n.set(x, buf.length); buf = n; }
  const hop = Math.round(rate * 0.01), frames: Frame[] = [];
  let i = 0;
  for (; i + yin.size <= buf.length; i += hop) frames.push(yin.detect(buf.subarray(i, i + yin.size), at + (i + yin.size / 2) / rate));
  if (i) { buf = buf.slice(i); at += i / rate; }
  if (frames.length) postMessage(frames);
});
