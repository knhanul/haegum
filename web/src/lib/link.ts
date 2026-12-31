import { useEffect, useRef, useSyncExternalStore } from "react";
import { api, get, uuid } from "./api";

/** PC 와 휴대폰을 잇는다. PC 가 기준이고, 휴대폰은 명령과 측정값만 보낸다. 다시 붙으면 지난 명령을 되풀이하지 않고 지금 상태만 받는다. */
export interface Room { id: string; name: string; host: boolean; phones: number; online: boolean; code?: string; expires_at?: number }
export interface Stand {
  page: "practice" | "stand" | "other"; title: string; piece_id: string | null; score_id: string | null; version_id: string | null; label: string; from: number; to: number;
  bpm: number; base: number; playing: "idle" | "playing" | "paused"; mode: string; rounds: number; round: number; measure: number; click: boolean; recording: boolean; last?: number; accomp?: number | null; melody?: boolean; // 끝 마디 번호, 반주 크기(반주가 없으면 null), 선율을 함께 울리는지
  sec: number; rate: number; // 지금 악보 시각과 흐르는 빠르기. 받은 쪽은 서버 시계로 이어서 센다
}
export type Command = { do: "play" | "pause" | "stop" | "prev" | "next" | "bpm" | "repeat" | "click" | "record" | "volume" | "melody" | "range" | "page"; v?: number | string | [number, number] };
export interface PitchMsg { midi: number; cents: number | null; hz: number; sec: number | null; timing: boolean }
export interface View { room: Room | null; state: "off" | "joining" | "on" | "retry" | "gone"; online: boolean; phones: number; stand: Stand | null; round: number; at: number; rtt: number; good: boolean; nack: string; pitch: PitchMsg | null }

const blank: View = { room: null, state: "off", online: false, phones: 0, stand: null, round: 0, at: 0, rtt: 0, good: false, nack: "", pitch: null };

/** 왕복이 가장 짧았던 응답이 시계 차이를 가장 정확히 알려 준다 */
export function clockOffset(list: { rtt: number; off: number }[]): { rtt: number; off: number; good: boolean } {
  if (!list.length) return { rtt: 0, off: 0, good: false };
  const best = [...list].sort((a, b) => a.rtt - b.rtt)[0], late = [...list].sort((a, b) => a.rtt - b.rtt)[Math.floor((list.length - 1) * 0.75)];
  return { ...best, good: list.length >= 3 && best.rtt < 180 && late.rtt - best.rtt < 150 };
}

class Remote {
  view: View = blank;
  private ws: WebSocket | null = null;
  private subs = new Set<() => void>();
  private n = 0;
  private seq = 0;
  private pings: { rtt: number; off: number }[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private beat: ReturnType<typeof setInterval> | undefined;
  private tries = 0;
  private last: { round: number; data: Stand } | null = null;
  onCommand: ((c: Command) => void) | null = null;

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  private put(p: Partial<View>) { this.view = { ...this.view, ...p }; this.subs.forEach((f) => f()); }

  /** 새로고침하거나 다시 열었을 때 이 기기의 연결을 찾는다 */
  async resume() {
    if (this.view.room) return;
    const list = await get<Room[]>("/remotes").catch(() => [] as Room[]);
    if (list[0] && !this.view.room) this.connect(list[0]);
  }
  async open(name: string): Promise<Room> { const r = await api<Room>("POST", "/remotes", { name }); if (this.view.room?.id === r.id) this.put({ room: r }); else this.connect(r); return r; }
  async join(code: string, name: string) { const r = await api<Room>("POST", "/remotes/join", { code, name }); this.connect(r); }
  async leave() { const r = this.view.room; this.drop(); this.put(blank); if (r) await api("DELETE", `/remotes/${r.id}`).catch(() => {}); }
  private drop() { clearTimeout(this.timer); clearInterval(this.beat); const w = this.ws; this.ws = null; w?.close(); }

  private connect(room: Room) {
    this.drop();
    this.put({ ...blank, room, state: "joining", phones: room.phones, online: room.online });
    const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/v1/remotes/${room.id}/socket?as=${room.host ? "pc" : "phone"}`);
    this.ws = ws; this.n = 0; this.seq = 0; this.pings = [];
    ws.onopen = () => { this.tries = 0; const ping = () => this.raw({ t: "ping", c: performance.now() }); ping(); setTimeout(ping, 200); setTimeout(ping, 500); clearInterval(this.beat); this.beat = setInterval(ping, 4000); };
    ws.onmessage = (e) => { if (this.ws === ws) this.got(JSON.parse(e.data as string)); };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      clearInterval(this.beat); this.ws = null;
      if (e.code === 4404) return this.put({ ...blank, state: "gone" });
      this.put({ state: "retry", online: false, good: false });
      this.timer = setTimeout(() => { get<Room[]>("/remotes").then((l) => { const r = l.find((x) => x.id === room.id); if (r) this.connect(r); else this.put({ ...blank, state: "gone" }); }, () => { this.timer = setTimeout(() => this.connect(room), 3000); }); }, Math.min(8000, 500 * 2 ** this.tries++));
    };
  }
  private raw(m: object) { if (this.ws?.readyState === 1) { this.ws.send(JSON.stringify(m)); return true; } return false; }
  private post(m: object) { return this.raw({ ...m, n: ++this.n }); }

  private got(m: any) {
    if (m.t === "pong") { const rtt = performance.now() - m.c; this.pings = [...this.pings.slice(-9), { rtt, off: m.s - (performance.now() - rtt / 2) }]; const c = clockOffset(this.pings); return this.put({ rtt: Math.round(c.rtt), good: c.good }); }
    if (m.seq && m.seq <= this.seq) return;
    this.seq = m.seq ?? this.seq;
    switch (m.t) {
      case "hello":
        this.put({ state: "on", online: m.online, phones: m.phones, round: m.round, at: m.s, stand: m.data ?? null });
        if (this.view.room?.host && this.last) this.publish(this.last.data, this.last.round); // 다시 붙은 PC 는 지금 화면을 바로 알린다
        break;
      case "state": this.put({ stand: m.data, round: m.round, at: m.s, nack: "" }); break;
      case "online": this.put({ online: m.online }); break;
      case "peers": this.put({ phones: m.phones, room: this.view.room && { ...this.view.room, code: undefined } }); break;
      case "cmd": this.onCommand?.(m.data as Command); break;
      case "nack": this.put({ nack: m.why === "offline" ? "PC 화면이 닫혀 있어 전하지 못했습니다." : "PC 화면이 그 사이 바뀌었습니다. 다시 눌러 주세요." }); break;
      case "pitch": this.put({ pitch: m.data }); break;
      case "bye": this.drop(); this.put({ ...blank, state: "gone" }); break;
    }
  }
  publish(s: Stand, round: number) { this.last = { round, data: s }; if (this.view.room?.host) this.post({ t: "state", round, data: s }); }
  forget() { this.last = null; }
  send(c: Command) { this.put({ nack: "" }); if (!this.post({ t: "cmd", id: uuid(), data: c })) this.put({ nack: "연결이 끊겨 전하지 못했습니다. 다시 연결되면 눌러 주세요." }); }
  pitch(p: PitchMsg) { this.post({ t: "pitch", round: this.view.round, data: p }); }
  /** 서버 시계로 본 지금 시각 */
  now() { return performance.now() + clockOffset(this.pings).off; }
  /** PC 가 지금 울리는 악보 시각(초) */
  position(): number | null { const s = this.view.stand; return s?.playing === "playing" && s.rate > 0 ? s.sec + ((this.now() - this.view.at) / 1000) * s.rate : null; }
}
export const remote = new Remote();
export const useRemote = () => useSyncExternalStore(remote.subscribe, () => remote.view);

/** PC 의 연습 화면이 자기 상태를 알리고 명령을 받는다 */
export function useStand(stand: Stand | null, round: number, run: (c: Command) => void) {
  const f = useRef(run);
  f.current = run;
  const key = stand ? JSON.stringify({ ...stand, sec: 0 }) : "";
  useEffect(() => { if (stand) remote.publish(stand, round); }, [key, round]);
  useEffect(() => {
    const h = (c: Command) => f.current(c);
    remote.onCommand = h;
    return () => { if (remote.onCommand === h) { remote.onCommand = null; remote.publish({ page: "other", title: document.title, piece_id: null, score_id: null, version_id: null, label: "", from: 0, to: 0, bpm: 0, base: 0, playing: "idle", mode: "", rounds: 0, round: 0, measure: -1, click: false, recording: false, sec: 0, rate: 0 }, 0); remote.forget(); } };
  }, []);
}
export const deviceName = () => { const u = navigator.userAgent; return /iPhone/.test(u) ? "아이폰" : /iPad/.test(u) ? "아이패드" : /Android/.test(u) ? (/Mobile/.test(u) ? "안드로이드 폰" : "안드로이드 태블릿") : /Mac/.test(u) ? "맥" : /Windows/.test(u) ? "윈도우 PC" : "PC"; };
