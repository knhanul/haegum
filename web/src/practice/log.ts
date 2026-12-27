import { useEffect, useMemo, useRef } from "react";
import { api, ApiError, uuid } from "../lib/api";

export interface LogInfo { activity: string; piece_id?: string | null; section_id?: string | null; score_id?: string | null; mode?: string; range?: Record<string, unknown> }
interface Body extends LogInfo { bpm: number | null; rounds: number; finished: boolean; accurate: boolean | null; note: string | null; spans: [number, number][] }
const KEY = "haegum.log";
const read = (): Record<string, Body> => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } };
const write = (v: Record<string, Body>) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* 저장 공간 없음 */ } };

let sending = false;
/** 보내지 못한 기록은 이 기기에 남아 있다가 다음에 보낸다. 서버가 겹친 시각을 지우므로 두 번 보내도 된다 */
export async function flushLogs(keepalive = false) {
  if (sending && !keepalive) return;
  sending = true;
  try {
    for (const [id, b] of Object.entries(read())) {
      try { await api("PUT", `/practice/sessions/${id}`, b, { keepalive }); }
      catch (e) { if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.status === 401 || e.status === 403) return; } // 형식이 틀린 기록은 버린다
      const v = read(), left = v[id]?.spans.filter((s) => !b.spans.some((x) => x[0] === s[0] && x[1] === s[1])) ?? [];
      if (left.length) v[id] = { ...v[id], spans: left }; else delete v[id];
      write(v);
    }
  } finally { sending = false; }
}

/** 실제로 연습한 시각만 모은다. 화면을 열어 둔 시간은 세지 않는다 */
export class PracticeLog {
  private id = uuid();
  private from = 0;
  private body: Body;
  private ms = 0;
  constructor(private info: LogInfo) { this.body = this.blank(); }
  private blank(): Body { return { ...this.info, bpm: null, rounds: 0, finished: false, accurate: null, note: null, spans: [] }; }
  get active() { return this.from > 0; }
  get total() { return this.ms + (this.from ? Date.now() - this.from : 0); }
  setInfo(i: Partial<LogInfo>) { Object.assign(this.info, i); Object.assign(this.body, i); }
  begin() { if (!this.from) this.from = Date.now(); }
  pause() { this.cut(); this.from = 0; this.store(); void flushLogs(); }
  private cut() {
    const t = Date.now();
    if (!this.from || t - this.from < 300) return;
    this.body.spans.push([this.from, t]);
    this.ms += t - this.from;
    this.from = t;
  }
  /** 한 회를 끝까지 마쳤을 때. 끝까지 한 것과 정확하게 한 것은 따로 적는다 */
  round(bpm: number | null) { this.body.rounds++; this.body.finished = true; if (bpm) this.body.bpm = Math.max(this.body.bpm ?? 0, Math.round(bpm * 10) / 10); this.save(); }
  rate(accurate: boolean) { this.body.accurate = accurate; this.save(); }
  note(text: string) { this.body.note = text; this.save(); }
  save(keepalive = false) { this.cut(); this.store(); void flushLogs(keepalive); }
  private store() {
    if (this.ms < 1000 && !this.body.rounds) return;
    const v = read(), old = v[this.id]?.spans ?? [];
    v[this.id] = { ...this.body, spans: [...old, ...this.body.spans] };
    this.body.spans = [];
    write(v);
  }
}

export function useLog(info: LogInfo, active: boolean): PracticeLog {
  const ref = useRef(info);
  const log = useMemo(() => new PracticeLog({ ...ref.current }), []);
  const key = JSON.stringify(info);
  useEffect(() => { log.setInfo(info); }, [log, key]);
  useEffect(() => {
    if (!active) return;
    log.begin();
    const id = setInterval(() => log.save(), 15_000);
    const hide = () => { if (document.visibilityState === "hidden") log.save(true); };
    document.addEventListener("visibilitychange", hide);
    addEventListener("pagehide", hide);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", hide); removeEventListener("pagehide", hide); log.pause(); };
  }, [log, active]);
  return log;
}
