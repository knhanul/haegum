import type { Ev, Phase } from "./phase";

export interface Voice { when: number; stop: (at: number) => void; long?: boolean } // long: 속도를 바꾸면 끊고 다시 이어야 하는 소리
export interface Clock { now: () => number; play: (ev: Ev, when: number, dur: number, phase: Phase) => Voice | null }
export type State = "idle" | "playing" | "paused";
interface Slot { phase: Phase; start: number; from: number; next: number; told: boolean } // start 는 from 위치가 울리는 오디오 시각

const AHEAD = 0.25;
const LEAD = 0.06;

/**
 * 오디오 시계 하나로 소리를 미리 예약하고, 화면은 position() 으로 그 위치를 읽는다.
 * 멈춤, 이동, 속도 변경은 예약한 소리를 모두 거둔 뒤 다시 예약하므로 옛 소리가 남지 않는다.
 */
export class Transport {
  state: State = "idle";
  private slots: Slot[] = [];
  private voices: Voice[] = [];
  private source: Iterator<Phase> | null = null;
  private drained = false;
  private k = 1; // 진행 중 속도 배율
  private held = 0; // 멈춘 위치

  constructor(private clock: Clock, private on: { phase?: (p: Phase, at: number) => void; end?: () => void; state?: (s: State) => void } = {}) {}

  private speed(p: Phase) { return p.kind === "rest" ? 1 : p.rate * this.k; }

  start(source: Iterator<Phase>, rate = 1) {
    this.silence();
    this.slots = []; this.source = source; this.drained = false; this.k = rate; this.held = 0;
    this.pull(this.clock.now() + LEAD);
    if (!this.slots.length) { this.finish(); return; }
    this.set("playing");
    this.tick();
  }
  private pull(at: number) {
    const r = this.source?.next();
    if (!r || r.done) { this.drained = true; return; }
    this.slots.push({ phase: r.value, start: at, from: 0, next: 0, told: false });
  }
  private endOf(s: Slot) { return s.start + (s.phase.dur - s.from) / this.speed(s.phase); }

  /** 25ms 마다 부른다. 지금부터 0.25초 안에 울릴 소리만 예약한다 */
  tick() {
    if (this.state !== "playing") return;
    const now = this.clock.now(), until = now + AHEAD;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i], v = this.speed(s.phase);
      while (s.next < s.phase.evs.length) {
        const ev = s.phase.evs[s.next], when = s.start + (ev.t - s.from) / v;
        if (when > until) break;
        this.sound(ev, Math.max(when, now), (ev.d ?? 0) / v, s.phase);
        s.next++;
      }
      if (i === this.slots.length - 1 && !this.drained && this.endOf(s) <= until) this.pull(this.endOf(s));
    }
    while (this.slots.length > 1 && this.endOf(this.slots[0]) <= now) this.slots.shift();
    const cur = this.slots[0];
    if (cur && !cur.told && cur.start <= now) { cur.told = true; this.on.phase?.(cur.phase, cur.start); }
    if (this.drained && this.slots.length === 1 && this.endOf(cur) <= now) this.finish();
    if (this.voices.length > 64) this.voices = this.voices.filter((x) => x.when > now - 8);
  }
  private sound(ev: Ev, when: number, dur: number, p: Phase) { const v = this.clock.play(ev, when, dur, p); if (v) this.voices.push(v); }

  position(at = this.clock.now()): { phase: Phase; t: number } | null {
    const s = this.slots.findLast((x) => x.start <= at) ?? this.slots[0];
    if (!s) return null;
    if (this.state !== "playing") return { phase: this.slots[0].phase, t: this.held };
    return { phase: s.phase, t: Math.min(s.phase.dur, Math.max(s.from, s.from + (at - s.start) * this.speed(s.phase))) };
  }

  /** 지금 자리에서 다시 예약한다. 멈춘 음은 남은 길이만큼 다시 울린다 */
  private anchor(t: number, at: number, resound: Ev["k"][]) {
    const s = this.slots[0];
    this.slots.length = 1 + this.keepAhead();
    s.from = t; s.start = at;
    s.next = s.phase.evs.findIndex((e) => e.t >= t - 1e-4);
    if (s.next < 0) s.next = s.phase.evs.length;
    let end = this.endOf(s);
    for (const x of this.slots.slice(1)) { x.start = end; x.from = 0; x.next = 0; x.told = false; end = this.endOf(x); }
    for (const e of s.phase.evs.slice(0, s.next)) {
      const left = e.t + (e.d ?? 0) - t;
      if (!resound.includes(e.k)) continue;
      if (e.k === "song") { if (left > 0.01) this.sound({ ...e, song: [e.song![1] - ((e.song![1] - e.song![0]) * left) / e.d!, e.song![1]] }, at, left / this.speed(s.phase), s.phase); }
      else if (left > 0.15) this.sound(e, at, left / this.speed(s.phase), s.phase);
    }
  }
  private keepAhead() { return this.slots.length - 1; }

  pause() {
    if (this.state !== "playing") return;
    const p = this.position()!;
    while (this.slots.length > 1 && this.slots[0].phase !== p.phase) this.slots.shift();
    this.held = p.t;
    this.silence();
    this.set("paused");
  }
  resume() {
    if (this.state !== "paused") return;
    this.anchor(this.held, this.clock.now() + LEAD, ["piano", "song"]);
    this.set("playing");
    this.tick();
  }
  /** 지금 토막 안에서 옮긴다 */
  seek(t: number) {
    if (!this.slots.length) return;
    const p = this.position()!;
    while (this.slots.length > 1 && this.slots[0].phase !== p.phase) this.slots.shift();
    this.held = Math.min(Math.max(0, t), p.phase.dur);
    if (this.state !== "playing") return;
    this.silence();
    this.anchor(this.held, this.clock.now() + LEAD, ["piano", "song"]);
    this.tick();
  }
  /** 연주 중 속도를 바꿔도 같은 박에서 이어진다 */
  setRate(k: number) {
    if (this.state === "playing") {
      const now = this.clock.now(), p = this.position(now)!;
      while (this.slots.length > 1 && this.slots[0].phase !== p.phase) this.slots.shift();
      for (const v of this.voices) if (v.when > now || v.long) v.stop(now);
      this.voices = this.voices.filter((v) => v.when <= now && !v.long);
      this.k = k;
      this.anchor(p.t, now, ["song"]);
      this.tick();
    } else this.k = k;
  }
  get rate() { return this.k; }

  stop() {
    this.silence();
    this.slots = []; this.source = null; this.drained = true;
    if (this.state !== "idle") this.set("idle");
  }
  private finish() { this.voices = []; this.slots = []; this.source = null; if (this.state !== "idle") this.set("idle"); this.on.end?.(); }
  private silence() { const now = this.clock.now(); for (const v of this.voices) v.stop(now); this.voices = []; }
  private set(s: State) { this.state = s; this.on.state?.(s); }
}
