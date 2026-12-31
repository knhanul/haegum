import { getBlob } from "../lib/api";
import type { Voice } from "../practice/transport";
import { context, out } from "./engine";
import { stretch, type Joint } from "./stretch";

/** 반주 음원. 디코드한 소리는 크므로 한 곡만 들고 있는다 */
export interface Song { file: string; rate: number; ch: Float32Array[]; sec: number }
const LONGEST = 15 * 60, STEREO = 5 * 60; // 5분이 넘으면 한 줄로 합쳐 기억 공간을 아낀다
let held: { file: string; song: Promise<Song> } | null = null;

export async function decodeSong(file: string, blob: Blob): Promise<Song> {
  const b = await context().decodeAudioData(await blob.arrayBuffer()).catch(() => { throw new Error("이 브라우저에서 읽을 수 없는 음원입니다. MP3, M4A, WAV 로 바꿔 넣어 주세요."); });
  if (b.duration > LONGEST) throw new Error("15분이 넘는 음원은 쓸 수 없습니다. 곡 하나씩 나누어 넣어 주세요.");
  let ch = [b.getChannelData(0), ...(b.numberOfChannels > 1 ? [b.getChannelData(1)] : [])];
  if (ch.length > 1 && b.duration > STEREO) { const m = new Float32Array(b.length); for (let i = 0; i < m.length; i++) m[i] = (ch[0][i] + ch[1][i]) / 2; ch = [m]; }
  return { file, rate: b.sampleRate, ch, sec: b.duration };
}
export function loadSong(file: string): Promise<Song> {
  if (held?.file !== file) {
    const song = getBlob(`/files/${file}/content`).then((b) => decodeSong(file, b));
    held = { file, song };
    song.catch(() => { if (held?.song === song) held = null; });
  }
  return held!.song;
}

let using: Song | null = null, pitch = 0, joint: Joint | null = null;
/** 다음에 트는 반주. semis 는 음원을 옮길 반음 수다 */
export function setSong(s: Song | null, semis = 0) { using = s; pitch = semis; joint = null; }

const EDGE = 0.012;
/** 음원의 [a, b] ms 를 dur 초 동안 울린다. 이어지는 토막끼리는 짧게 겹쳐 이음매를 없앤다 */
export function playSong([a, b]: [number, number], when: number, dur: number, vol = 1): Voice | null {
  const s = using;
  if (!s || dur < 0.003) return null;
  const c = context(), up = 2 ** (pitch / 12), n = Math.max(1, Math.round(dur * up * s.rate)), extra = Math.round(EDGE * up * s.rate), x0 = (a / 1000) * s.rate, x1 = (b / 1000) * s.rate;
  let ch: Float32Array[], speed = up;
  if (!pitch && Math.abs((x1 - x0) / n - 1) < 0.003) { // 원래 빠르기면 손대지 않은 소리를 그대로 쓴다
    const from = Math.round(x0), len = Math.max(1, Math.round(x1) - from) + extra;
    ch = s.ch.map((x) => { const o = new Float32Array(len), l = Math.max(0, from), r = Math.min(x.length, from + len); if (r > l) o.set(x.subarray(l, r), l - from); return o; });
    speed = (x1 - x0) / (dur * s.rate); joint = { at: x1, tail: x1 };
  } else { const r = stretch(s.ch, s.rate, x0, x1, n, extra, joint); ch = r.out; joint = r.joint; }
  const buf = c.createBuffer(ch.length, ch[0].length, s.rate), g = new GainNode(c, { gain: 0 }), node = new AudioBufferSourceNode(c, { buffer: buf, playbackRate: speed });
  ch.forEach((x, i) => buf.copyToChannel(x as Float32Array<ArrayBuffer>, i));
  const at = Math.max(when, c.currentTime + 0.002), late = at - when, end = when + dur; // 만드는 동안 늦었으면 그만큼 건너뛴다
  if (at >= end) return null;
  g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + EDGE);
  g.gain.setValueAtTime(vol, Math.max(at + EDGE, end)); g.gain.linearRampToValueAtTime(0, Math.max(at + EDGE, end) + EDGE);
  node.connect(g).connect(out("song"));
  node.start(at, late * speed); node.stop(end + EDGE * 2);
  node.onended = () => g.disconnect();
  return { when, long: true, stop: (t) => {
    const x = Math.max(t, c.currentTime);
    if (at >= x) { try { node.stop(0); } catch { /* 이미 끝남 */ } node.disconnect(); return; }
    g.gain.cancelAndHoldAtTime?.(x);
    if (!g.gain.cancelAndHoldAtTime) { g.gain.cancelScheduledValues(x); g.gain.setValueAtTime(g.gain.value, x); }
    g.gain.linearRampToValueAtTime(0, x + 0.015);
    try { node.stop(x + 0.02); } catch { /* 이미 끝남 */ }
  } };
}
