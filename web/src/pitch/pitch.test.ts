import { describe, expect, test } from "vitest";
import { analyzeTake, onsets, smooth, suspectLeak, vibrato, type Target } from "./analyze";
import { track } from "./yin";
import { midiHz } from "../music/names";

const RATE = 48000;
/** 배음이 있는 소리. hz 는 시각의 함수 */
function tone(sec: number, hz: (t: number) => number, amp: (t: number) => number = () => 0.2, harmonics = [1, 0.7, 0.5, 0.35, 0.2]) {
  const out = new Float32Array(Math.round(sec * RATE));
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    ph += hz(t) / RATE;
    const a = amp(t);
    for (let k = 0; k < harmonics.length; k++) out[i] += a * harmonics[k] * Math.sin(2 * Math.PI * ph * (k + 1));
  }
  return out;
}
const env = (t: number, dur: number) => 0.2 * Math.min(1, t / 0.03, Math.max(0, dur - t) / 0.03);
/** 음마다 센트와 시작 밀림(초)을 주고 연주를 만든다 */
function take(list: { midi: number; dur: number; cents?: number; late?: number; quiet?: boolean }[]) {
  const total = list.reduce((a, b) => a + b.dur, 0.5), buf = new Float32Array(Math.round(total * RATE)), targets: Target[] = [];
  let at = 0.2;
  list.forEach((x, i) => {
    targets.push({ id: String(i), at, dur: x.dur, midi: x.midi, soft: false });
    if (!x.quiet) buf.set(tone(x.dur - 0.05, () => midiHz(x.midi) * 2 ** ((x.cents ?? 0) / 1200), (t) => env(t, x.dur - 0.05)), Math.round((at + (x.late ?? 0)) * RATE));
    at += x.dur;
  });
  return { frames: track(buf, RATE), targets };
}
const opt = { a4: 440, latency: 0, vibrato: 40, style: "basic" as const };

describe("음높이", () => {
  test.each([[196, 0], [293.66, 10], [440, -10], [659.26, 30], [1174.66, 5]])("%d Hz, %d 센트를 2센트 안에서 맞춘다", (hz, c) => {
    const f = track(tone(0.4, () => hz * 2 ** (c / 1200)), RATE).filter((x) => x.hz);
    expect(f.length).toBeGreaterThan(20);
    for (const x of f) expect(Math.abs(1200 * Math.log2(x.hz / hz) - c)).toBeLessThan(2);
  });
  test("조용한 소리와 잡음은 음으로 읽지 않는다", () => {
    expect(track(new Float32Array(RATE), RATE).every((x) => !x.hz)).toBe(true);
    let s = 7;
    const noise = Float32Array.from({ length: RATE }, () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.4);
    expect(track(noise, RATE).filter((x) => x.hz).length).toBeLessThan(3);
  });
  test("기본음이 약하고 배음이 센 소리도 옥타브를 틀리지 않는다", () => {
    const f = track(tone(0.4, () => 311, () => 0.15, [0.3, 1, 0.8, 0.5]), RATE).filter((x) => x.hz);
    for (const x of f) expect(x.hz).toBeCloseTo(311, -1);
  });
  test("한두 번 튄 옥타브는 앞뒤에 맞춘다", () => {
    const f = Array.from({ length: 20 }, (_, i) => ({ t: i / 100, hz: i === 9 ? 880 : 440, clarity: 1, rms: 0.1 }));
    expect(smooth(f)[9].hz).toBe(440);
  });
});

describe("연주 분석", () => {
  test("음정 차이와 박자 밀림을 되찾는다", () => {
    const { frames, targets } = take([{ midi: 63, dur: 0.6, cents: 12 }, { midi: 68, dur: 0.6, cents: -20, late: 0.04 }, { midi: 70, dur: 0.6, cents: 0, late: 0.06 }, { midi: 68, dur: 0.8, cents: 25, late: 0.05 }]);
    const r = analyzeTake(frames, targets, opt);
    expect(r.notes.map((n) => n.verdict)).toEqual(["stable", "stable", "stable", "stable"]);
    [12, -20, 0, 25].forEach((c, i) => expect(Math.abs(r.notes[i].cents! - c)).toBeLessThan(3));
    [0, 40, 60, 50].forEach((ms, i) => expect(Math.abs(r.notes[i].onset! - ms)).toBeLessThan(25));
  });
  test("농현은 오답이 아니라 흔든 음으로 보고 중심음을 잰다", () => {
    const buf = new Float32Array(RATE * 2);
    buf.set(tone(1.6, (t) => midiHz(68) * 2 ** ((8 + 45 * Math.sin(2 * Math.PI * 5 * t)) / 1200), (t) => env(t, 1.6)), 0.2 * RATE);
    const f = track(buf, RATE);
    const n = analyzeTake(f, [{ id: "a", at: 0.2, dur: 1.6, midi: 68, soft: false }], opt).notes[0];
    expect(n.verdict).toBe("expressive");
    expect(Math.abs(n.cents! - 8)).toBeLessThan(12);
    const v = vibrato(f.filter((x) => x.t > 0.3 && x.t < 1.7))!;
    expect(v.hz).toBeCloseTo(5, 0);
    expect(v.width).toBeGreaterThan(70);
    expect(v.width).toBeLessThan(110);
  });
  test("쉬거나 소리가 없으면 판단하지 않는다", () => {
    const { frames, targets } = take([{ midi: 63, dur: 0.6, quiet: true }, { midi: 65, dur: 0.6 }, { midi: 67, dur: 0.08 }]);
    const r = analyzeTake(frames, targets, opt);
    expect(r.notes[0]).toMatchObject({ verdict: "held" });
    expect(r.notes[1].verdict).toBe("stable");
    expect(r.notes[2].reason).toBe("너무 짧은 음");
    expect(r.timing).toBeNull(); // 몇 개 안 되면 박자를 말하지 않는다
  });
  test("다른 음을 켜면 어떤 음에 가까운지 알려 준다", () => {
    const { frames, targets } = take([{ midi: 63, dur: 0.6, cents: 200 }]);
    expect(analyzeTake(frames, targets, opt).notes[0].nearest).toBe(65);
  });
  test("소리 지연을 빼고 박자를 잰다", () => {
    const { frames, targets } = take([60, 62, 64, 65].map((midi) => ({ midi, dur: 0.5, late: 0.12 })));
    expect(Math.abs(analyzeTake(frames, targets, { ...opt, latency: 0.12 }).timing!)).toBeLessThan(20);
  });
  test("같은 음을 다시 켜면 두 번 시작한 것으로 센다", () => {
    const { frames } = take([{ midi: 63, dur: 0.5 }, { midi: 63, dur: 0.5 }]);
    expect(onsets(frames).length).toBe(2);
  });
  test("스피커 소리가 들어오면 알아챈다", () => {
    const { frames, targets } = take([63, 65, 67, 68].map((midi) => ({ midi, dur: 0.5 })));
    expect(suspectLeak(frames, targets, 440)).toBe(true);
    expect(suspectLeak(frames, targets.map((t) => ({ ...t, midi: t.midi + 1 })), 440)).toBe(false);
  });
});
