import { useCallback, useEffect, useRef, useState } from "react";
import { now } from "../audio/engine";
import { useMic } from "../audio/mic";
import { saveTake, TakeRecorder } from "../audio/recorder";
import type { SheetHandle } from "../components/sheet";
import { api, uuid } from "../lib/api";
import { latency, prefs } from "../lib/prefs";
import type { Backing, PitchData, Recording } from "../lib/types";
import { sobak, type Jangdan } from "../music/jangdan";
import type { Timeline } from "../music/timeline";
import { analyzeTake, suspectLeak, type NoteResult, type Target } from "../pitch/analyze";
import type { Frame } from "../pitch/yin";
import { addSong, type SongMap } from "./backing";
import { useLog, type LogInfo } from "./log";
import { planPhases, type Phase, type Plan } from "./phase";
import { useTransport } from "./use-transport";

export interface Accompany { jangdan: Jangdan; on: boolean; pulses: number } // pulses: 큰박 하나를 악보의 몇 박에 맞출지
export interface Summary { rounds: number; bpm: number; full: boolean; pitch: PitchData | null; why: string; recording: Recording | null; recError: string }
interface Opts {
  song?: { visits: number[]; map: SongMap } | null; // 마디에 맞춘 반주 음원
  line: Timeline | null; plan: Plan; setPlan: (p: Partial<Plan>) => void; view: React.RefObject<SheetHandle | null>; log: LogInfo; accompany: Accompany | null; analyze: boolean;
  title: string; rangeInfo: Record<string, unknown>; measureOf?: (id: string) => number | undefined; style: "basic" | "song" | "gugak"; backing?: (bpm: number) => Backing | undefined; // 반주를 따로 두어 나중에 크기를 바꾼다
}

/** 장단을 악보의 시간에 맞춰 얹는다. 못갖춘마디가 있으면 첫 온마디에서 시작한다 */
export function addJangdan(p: Phase, a: Accompany): Phase {
  const line = p.line;
  if (!a.on || !line || !p.cursor) return p;
  const main = Math.max(...a.jangdan.groups), first = line.pulses.find((x) => x.accent === 2)?.start ?? 0, bar = (sobak(a.jangdan) / main) * a.pulses * line.pulse;
  const evs = [...p.evs];
  for (let q = first - bar * Math.ceil(first / bar); q < line.beats; q += bar) for (const s of a.jangdan.strokes) {
    const at = line.toSec(q + (s.at / main) * a.pulses * line.pulse);
    if (q + (s.at / main) * a.pulses * line.pulse >= -1e-6 && at >= p.origin - 1e-6 && at < p.origin + p.dur - 1e-6) evs.push({ t: at - p.origin, k: "janggu", hit: s.hit, vol: s.acc ? 1 : 0.7 });
  }
  return { ...p, evs: evs.sort((x, y) => x.t - y.t) };
}

export function useBench(o: Opts) {
  const ref = useRef(o);
  ref.current = o;
  const [measure, setMeasure] = useState(-1);
  const [beat, setBeat] = useState(0);
  const [startAt, setStartAt] = useState(0); // 멈춰 있을 때 고른 시작 위치(악보 초)
  const [summary, setSummary] = useState<Summary | null>(null);
  const [recording, setRecording] = useState(false);
  const [live, setLive] = useState<{ hz: number; cents: number | null; midi: number | null } | null>(null);
  const [leak, setLeak] = useState(false);
  const [result, setResult] = useState<PitchData | null>(null);
  const frames = useRef<Frame[]>([]);
  const cur = useRef<{ p: Phase; at: number; clean: boolean } | null>(null);
  const taken = useRef<(NoteResult & { m?: number })[]>([]);
  const rec = useRef(new TakeRecorder());
  const recMeta = useRef<{ at: number; marks: [number, number, number][]; bpm: number; manual: boolean } | null>(null);
  const done = useRef({ rounds: 0, bpm: 0, why: "" });

  const mic = useMic((list) => {
    frames.current.push(...list);
    if (frames.current.length > 30_000) frames.current.splice(0, 10_000);
    const f = list.at(-1), c = cur.current;
    if (!f) return;
    let midi: number | null = null;
    if (c?.p.line && c.p.cursor) { const pos = stage.t.position(f.t); if (pos) midi = c.p.line.notes.findLast((n) => n.part === 0 && n.sec <= pos.phase.origin + pos.t && n.sec + n.durSec > pos.phase.origin + pos.t)?.midi ?? null; }
    setLive({ hz: f.hz, midi, cents: f.hz && midi !== null ? 1200 * Math.log2(f.hz / (prefs().a4 * 2 ** ((midi - 69) / 12))) : null });
  });

  const finishRec = useCallback(async (tail = 0.35) => {
    const m = recMeta.current;
    if (!m || !rec.current.active) return;
    recMeta.current = null;
    if (tail) await new Promise((r) => setTimeout(r, tail * 1000));
    const take = await rec.current.stop();
    setRecording(false);
    if (!take || take.ms < 700) return;
    const { log, title, rangeInfo } = ref.current;
    try {
      const r = await saveTake(uuid(), take.blob, { piece_id: log.piece_id ?? null, score_id: log.score_id ?? null, title, range: { ...rangeInfo, marks: m.marks.slice(0, 200) }, backing: ref.current.backing?.(m.bpm), bpm: m.bpm || null, duration_ms: take.ms, offset_ms: Math.round((m.marks[0]?.[0] ?? 0) * 1000), created_at: Date.now() - take.ms });
      setSummary((s) => ({ ...(s ?? blank()), recording: r, recError: "" }));
    } catch (e) { setSummary((s) => ({ ...(s ?? blank()), recError: `${(e as Error).message} 녹음은 이 기기에 남아 있습니다.` })); }
  }, []);
  const blank = (): Summary => ({ rounds: 0, bpm: 0, full: false, pitch: null, why: "", recording: null, recError: "" });

  /** 토막 하나가 끝났을 때 그 동안의 소리를 분석한다 */
  const judge = useCallback((c: { p: Phase; at: number; clean: boolean } | null) => {
    if (!c?.p.line || !c.p.cursor || !frames.current.length || !ref.current.analyze) return;
    const k = c.p.rate, from = c.p.origin, line = c.p.line;
    const targets: Target[] = line.notes.filter((n) => n.part === 0 && n.sec >= from - 1e-6 && n.sec < from + c.p.dur - 1e-6 && n.durSec > 0 && !n.src.grace).map((n) => ({ id: n.id, at: c.at + (n.sec - from) / k, dur: Math.min(n.durSec, from + c.p.dur - n.sec) / k, midi: n.midi, soft: n.soft, finger: n.src.finger || undefined, string: n.src.string || undefined }));
    const mine = frames.current.filter((f) => f.t > c.at - 0.3 && f.t < c.at + c.p.dur / k + 0.4);
    const lat = latency.get();
    if (c.p.kind === "demo") { if (suspectLeak(mine, targets, prefs().a4)) setLeak(true); return; }
    if (!c.clean) { done.current.why = "중간에 멈추거나 속도를 바꾼 부분은 판단하지 않았습니다."; return; }
    const r = analyzeTake(mine, targets, { a4: prefs().a4, latency: Number.isFinite(lat) ? lat : 0.05, vibrato: prefs().vibrato, style: ref.current.style });
    if (c.p.piano > 0 && suspectLeak(mine, targets, prefs().a4) && r.cents !== null && r.cents < 4) { setLeak(true); done.current.why = "스피커 소리가 마이크로 들어와 판단하지 않았습니다. 헤드폰을 쓰면 정확합니다."; return; }
    taken.current.push(...r.notes.map((n) => ({ ...n, onset: Number.isFinite(lat) ? n.onset : undefined, m: ref.current.measureOf?.(n.id) })));
  }, []);
  const collect = useCallback((): PitchData | null => {
    const n = taken.current;
    if (!n.length) return null;
    const ok = n.filter((x) => x.verdict !== "held"), steady = ok.filter((x) => x.verdict === "stable" || ref.current.style === "gugak"), on = ok.filter((x) => x.onset !== undefined).map((x) => x.onset!);
    const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
    const enough = steady.length >= Math.max(3, n.length * 0.3);
    if (!enough) done.current.why ||= ok.length ? "확실하게 들린 음이 적어 전체 결과를 내지 않았습니다." : "소리가 잡히지 않았습니다. 마이크 위치와 입력을 확인해 주세요.";
    return { cents: enough ? Math.round(med(steady.map((x) => Math.abs(x.cents!)))) : null, timing: on.length >= 3 ? Math.round(med(on)) : null, judged: ok.length, held: n.length - ok.length, bpm: done.current.bpm, range: String(ref.current.rangeInfo.label ?? ""), notes: n.slice(-600).map(({ midi, cents, verdict, finger, string, onset, m }) => ({ midi, cents, verdict, finger, string, onset, m })) };
  }, []);

  const wrapUp = useCallback((full: boolean) => {
    judge(cur.current);
    cur.current = null;
    const pitch = collect();
    if (pitch) {
      setResult(pitch);
      if (pitch.judged >= 3) void api("POST", "/practice/pitch", { piece_id: ref.current.log.piece_id ?? null, score_id: ref.current.log.score_id ?? null, data: pitch }).catch(() => {});
    }
    if (done.current.rounds || pitch) setSummary((s) => ({ ...(s ?? blank()), rounds: done.current.rounds, bpm: done.current.bpm, full, pitch, why: done.current.why }));
    ref.current.view.current?.light([], -1);
    setMeasure(-1);
    if (!recMeta.current?.manual) void finishRec();
  }, [judge, collect, finishRec]);

  const stage = useTransport({
    phase: (p, at) => {
      const before = cur.current;
      judge(before);
      if (before && before.p.round < p.round && before.p.round > 0) finishRound(before.p);
      else if (before?.p.kind === "play" && p.kind === "rest") finishRound(before.p);
      cur.current = { p, at, clean: true };
      if (p.record && !rec.current.active && ref.current && micOn.current) {
        if (rec.current.start()) { recMeta.current = { at: rec.current.startedAt, marks: [], bpm: p.bpm, manual: false }; setRecording(true); }
      } else if (!p.record && p.kind !== "demo" && recMeta.current && !recMeta.current.manual) void finishRec();
      if (recMeta.current && p.cursor && p.kind !== "demo") recMeta.current.marks.push([Math.round((at - recMeta.current.at) * 1000) / 1000, Math.round(p.origin * 1000) / 1000, Math.round(p.rate * 1000) / 1000]);
    },
    end: () => { if (cur.current) finishRound(cur.current.p); wrapUp(true); },
    pause: () => { if (cur.current) cur.current.clean = false; },
  });
  const counted = useRef(0);
  const finishRound = (p: Phase) => {
    if (p.kind === "count" || p.kind === "rest" || p.round <= counted.current || ref.current.plan.mode === "listen") return;
    counted.current = p.round;
    const bpm = Math.round(p.bpm * stage.t.rate * 10) / 10;
    done.current.rounds++; done.current.bpm = Math.max(done.current.bpm, bpm);
    log.round(bpm);
  };
  const micOn = useRef(false);
  micOn.current = mic.active;
  const log = useLog(o.log, stage.state === "playing");

  // 화면의 위치 표시는 오디오 시계를 읽기만 한다
  useEffect(() => {
    if (stage.state === "idle") return;
    let id = 0, lit = "", m = -2, b = -1;
    const step = () => {
      const pos = stage.t.position();
      if (pos) {
        const { phase: p, t } = pos;
        const left = p.kind === "count" ? Math.floor(t / (60 / p.line!.baseBpm)) + 1 : p.kind === "rest" ? Math.ceil(p.dur - t) : 0;
        if (left !== b) { b = left; setBeat(left); }
        if (p.line && p.cursor) {
          const s = p.origin + t + 0.02, v = p.line.visits.findLast((x) => x.sec <= s) ?? p.line.visits[0], on = p.line.notes.filter((n) => n.sec <= s && n.sec + n.durSec > s).flatMap((n) => n.ids), key = on.join();
          if (key !== lit || v.measure !== m) { lit = key; m = v.measure; ref.current.view.current?.light(on, v.measure); setMeasure(v.measure); }
        }
      }
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [stage.state, stage.t]);

  const play = useCallback(async () => {
    if (stage.state === "playing") return stage.pause();
    if (stage.state === "paused") return void stage.resume();
    const { line, plan, accompany, analyze, song } = ref.current;
    if (!line) return;
    if ((analyze || plan.record !== "none") && !micOn.current) { const ok = await mic.on(); micOn.current = ok; } // 허락하지 않아도 연습은 이어진다
    setSummary(null); setResult(null); setLeak(false);
    frames.current = []; taken.current = []; cur.current = null; counted.current = 0; done.current = { rounds: 0, bpm: 0, why: "" };
    const base = planPhases(line, plan, startAt);
    stage.t.setRate(1);
    void stage.start((function* () { for (const q of base) { const p = song ? addSong(q, song.visits, song.map) : q; yield accompany ? addJangdan(p, accompany) : p; } })(), new Set(line.notes.map((n) => n.midi)));
  }, [stage, startAt, mic]);
  const stop = useCallback(() => { if (stage.state === "idle") return; const at = stage.t.rate; stage.stop(); if (at !== 1 && !ref.current.plan.ramp.on) ref.current.setPlan({ bpm: Math.round(ref.current.plan.bpm * at) }); wrapUp(false); }, [stage, wrapUp]);
  /** 켠 채로 빠르기를 바꾼다. 화면의 숫자와 소리가 같이 바뀐다 */
  const setBpm = useCallback((bpm: number) => {
    const v = Math.min(300, Math.max(20, Math.round(bpm)));
    if (stage.state !== "idle" && stage.phase && stage.phase.bpm) { if (cur.current) cur.current.clean = false; stage.t.setRate(v / stage.phase.bpm); }
    if (!ref.current.plan.ramp.on || stage.state === "idle") ref.current.setPlan({ bpm: v });
    setShown(v);
  }, [stage]);
  const [shown, setShown] = useState(0);
  useEffect(() => { setShown(Math.round((stage.phase?.bpm ?? 0) * stage.t.rate)); }, [stage.phase, stage.t]);
  const jump = useCallback((sec: number) => {
    const p = stage.t.position();
    if (stage.state === "idle") { setStartAt(sec); return; }
    if (cur.current) cur.current.clean = false;
    if (p?.phase.cursor && sec >= p.phase.origin && sec < p.phase.origin + p.phase.dur) stage.t.seek(sec - p.phase.origin);
  }, [stage]);
  /** 앞뒤 마디로 */
  const move = useCallback((by: number) => {
    const line = ref.current.line;
    if (!line) return;
    const p = stage.t.position(), at = stage.state === "idle" ? startAt : p ? p.phase.origin + p.t : 0;
    const i = line.visits.findLastIndex((v) => v.sec <= at + 0.02), to = line.visits[Math.min(line.visits.length - 1, Math.max(0, by < 0 && at - line.visits[i].sec > 0.7 ? i : i + by))];
    jump(to.sec);
    ref.current.view.current?.light([], to.measure);
  }, [jump, stage, startAt]);
  const toggleRec = useCallback(async () => {
    if (rec.current.active) return finishRec(0);
    if (!micOn.current && !(await mic.on())) return;
    if (rec.current.start()) { recMeta.current = { at: rec.current.startedAt, marks: [], bpm: ref.current.plan.bpm, manual: true }; setRecording(true); }
    else stage.setNotice("이 브라우저에서는 녹음할 수 없습니다.");
    const pos = stage.t.position();
    if (pos?.phase.cursor && stage.state === "playing" && recMeta.current) recMeta.current.marks.push([now() - recMeta.current.at, pos.phase.origin + pos.t, pos.phase.rate]);
  }, [finishRec, mic, stage]);
  useEffect(() => () => { void finishRec(0); }, [finishRec]);
  return { stage, mic, measure, beat, startAt, setStartAt, summary, setSummary, recording, toggleRec, live, leak, result, play, stop, setBpm, shown, jump, move, log };
}
export type Bench = ReturnType<typeof useBench>;
