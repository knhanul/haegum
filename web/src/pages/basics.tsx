import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { leaveStage, now, takeStage, wake } from "../audio/engine";
import { micText, useMic } from "../audio/mic";
import { drone, loadPiano, piano } from "../audio/sounds";
import { fingText, Fingerboard, nameOf, type NameStyle } from "../components/fingerboard";
import { PitchMeter } from "../components/pitch-meter";
import { Dock, Tool } from "../components/tool";
import { Check, Chips, Failed, Icon, Level, Page, Stepper } from "../components/ui";
import { usePhone } from "../lib/phone";
import { api, useGet } from "../lib/api";
import { useKeys, useWakeLock } from "../lib/keys";
import { toolPath } from "../lib/menu";
import { setPrefs, usePrefs } from "../lib/prefs";
import type { Doc } from "../lib/types";
import { defaultRoot, fingerings, scales, sequence, tunings, type Scale, type Way } from "../music/haegum";
import { hits, jangdanChain, jangdanPhases, type ChainItem, jangdans, sobak, type Jangdan, type JangdanPlay } from "../music/jangdan";
import { noteName } from "../music/names";
import { median } from "../pitch/analyze";
import type { Frame } from "../pitch/yin";
import { accentsFor, bowingPhases, bowPresets, defaultBowing, defaultMetronome, dynamicAt, metronomePhases, Tap, type Accent, type BowData, type Bowing, type Metronome } from "../practice/basics";
import { useLog } from "../practice/log";
import { useTransport } from "../practice/use-transport";
import { JangdanRow } from "./practice";

const names = { tune: "조율", metronome: "메트로놈", piano: "피아노 기준음", ear: "청음", bow: "운궁", scale: "운지와 음계", jangdan: "장단" } as const;
type Tab = keyof typeof names;
type Group = "tune" | "basics" | "jangdan";
/** 악기와 상관없는 도구, 해금을 익히는 연습, 장단을 화면마다 나눈다 */
const groups: Record<Group, { title: string; tabs: Tab[]; back: string }> = { tune: { title: "조율·메트로놈", tabs: ["tune", "metronome", "piano", "ear"], back: "/more" }, basics: { title: "기초연습", tabs: ["bow", "scale"], back: "/instrument" }, jangdan: { title: "장단", tabs: ["jangdan"], back: "/instrument" } };
const tips: Partial<Record<Tab, string>> = { tune: "두 줄을 맞춥니다", bow: "활을 고르게 씁니다", scale: "짚는 자리와 음정", ear: "듣고 따라 켭니다", metronome: "박자와 빠르기", piano: "피아노와 지속음" };
export default function BasicsPage({ group }: { group: Group }) {
  const phone = usePhone(), [params, setParams] = useSearchParams(), g = groups[group], want = params.get("tab") as Tab | null, tab = want && g.tabs.includes(want) ? want : g.tabs[0];
  if (want && want in names && !g.tabs.includes(want)) return <Navigate replace to={toolPath(want)} />; // 옛 주소
  const tool = <>{tab === "tune" && <Tuning />}{tab === "bow" && <BowTrainer />}{tab === "scale" && <ScaleTrainer />}{tab === "ear" && <EarTrainer />}{tab === "metronome" && <MetronomeTool />}{tab === "piano" && <PianoTool />}{tab === "jangdan" && <JangdanTool />}</>;
  const row = (to: string, icon: Parameters<typeof Icon>[0]["name"], n: string, tip?: string) => <li key={to}><Link className="flex min-h-[72px] items-center gap-4 border-b border-line active:bg-tint" to={to}><span className="text-blue-dark"><Icon name={icon} size={28} /></span><span className="flex-1"><b className="block text-lg leading-tight">{n}</b><span className="text-sm text-muted">{tip}</span></span><span className="text-muted"><Icon name="right" size={18} /></span></Link></li>;
  if (phone && !want && g.tabs.length > 1) return <Page title={g.title} back={g.back}><ul>{g.tabs.map((k) => row(toolPath(k), k, names[k], tips[k]))}{group === "basics" && row("/drills", "drill", "악보 읽기 문제", "음, 리듬, 도약을 문제로 익힙니다")}</ul></Page>;
  if (phone) return <Page title={names[tab]} back={g.tabs.length > 1 ? `/${group}` : g.back}>{tool}</Page>;
  return (
    <main className="desk">
      <header className="desk-bar"><h1>{g.title}</h1></header>
      {g.tabs.length > 1 && <div className="tabs" role="tablist" aria-label={g.title}>{g.tabs.map((k) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setParams((p) => { p.set("tab", k); return p; }, { replace: true })}>{names[k]}</button>)}{group === "basics" && <Link to="/drills">악보 읽기 문제</Link>}</div>}
      <div className="desk-body"><div className="desk-page">{tool}</div></div>
    </main>
  );
}

/** 피아노 한 음. 화면을 떠나면 멈추고 다른 소리와 겹치지 않는다 */
function useTone() {
  const key = useRef({}), stopAll = useRef<(() => void)[]>([]), [error, setError] = useState("");
  const stop = useCallback(() => { stopAll.current.forEach((f) => f()); stopAll.current = []; leaveStage(key.current); }, []);
  useEffect(() => stop, [stop]);
  const play = useCallback(async (midis: number[], dur = 1.4, gap = 0, vol = 1) => {
    try { await wake(); setError(""); } catch (e) { setError((e as Error).message); return; }
    stop(); takeStage(key.current, stop);
    if (!(await loadPiano(midis))) setError("피아노 음원을 받지 못해 전자음으로 들려 드립니다.");
    const t = now() + 0.03;
    midis.forEach((m, i) => { const v = piano(m, t + i * (gap || 0), dur, vol); stopAll.current.push(() => v.stop(now())); });
  }, [stop]);
  return { play, stop, error };
}
function MicButton({ mic, main }: { mic: ReturnType<typeof useMic>; main?: boolean }) {
  const phone = usePhone(), word = mic.active ? "마이크 끄기" : "마이크 켜기";
  return <><button className={`btn ${phone && main && !mic.active ? "btn-primary" : ""}`} aria-label={word} aria-pressed={mic.active} onClick={() => (mic.active ? mic.off() : void mic.on())}><Icon name="mic" size={18} />{phone && !main ? (mic.active ? "끄기" : "마이크") : word}</button>{micText[mic.state] && <p className="text-sm text-loop" role="alert">{micText[mic.state]}</p>}</>;
}
const PlayBar = ({ st, start, label = "시작" }: { st: ReturnType<typeof useTransport>; start: () => void; label?: string }) => (
  <Dock><button className="btn btn-primary min-h-[56px] min-w-36 text-lg" onClick={() => (st.state === "playing" ? st.pause() : st.state === "paused" ? void st.resume() : start())}><Icon name={st.state === "playing" ? "pause" : "play"} />{st.state === "playing" ? "일시정지" : st.state === "paused" ? "이어서" : label}</button><button className="btn min-h-[56px]" disabled={st.state === "idle"} onClick={st.stop}>멈춤</button>{st.notice && <p className="text-sm text-loop" role="status">{st.notice}</p>}</Dock>
);

function Tuning() {
  const phone = usePhone(), pf = usePrefs(), s = pf.setup, [target, setTarget] = useState<"in" | "out">("in"), [f, setF] = useState<Frame | null>(null), hist = useRef<{ t: number; c: number }[]>([]), [held, setHeld] = useState({ in: 0, out: 0 }), [got, setGot] = useState<{ in?: number; out?: number }>({});
  const tone = useTone(), dr = useRef<ReturnType<typeof drone> | null>(null), [droning, setDroning] = useState(false);
  const midi = target === "in" ? s.inner : s.outer, hz = pf.a4 * 2 ** ((midi - 69) / 12);
  const mic = useMic((list) => {
    const ok = list.filter((x) => x.hz && x.clarity > 0.85);
    if (!ok.length) { setF({ t: 0, hz: 0, clarity: 0, rms: 0 }); hist.current = []; return; }
    const h = median(ok.map((x) => x.hz)), c = 1200 * Math.log2(h / hz);
    setF({ ...ok.at(-1)!, hz: h });
    hist.current = [...hist.current.filter((x) => x.t > ok[0].t - 8), { t: ok.at(-1)!.t, c }];
    let from = ok.at(-1)!.t;
    for (let i = hist.current.length - 1; i >= 0 && Math.abs(hist.current[i].c) <= pf.tolerance; i--) from = hist.current[i].t;
    const sec = ok.at(-1)!.t - from;
    setHeld((v) => ({ ...v, [target]: Math.max(sec, 0) }));
    if (sec > 0.6) setGot((v) => ({ ...v, [target]: median(hist.current.slice(-20).map((x) => x.c)) }));
  });
  useLog({ activity: "tuning" }, mic.active);
  useWakeLock(mic.active);
  const stopDrone = useCallback(() => { dr.current?.stop(); dr.current = null; setDroning(false); }, []);
  useEffect(() => stopDrone, [stopDrone]);
  useEffect(() => { dr.current?.set(midi); hist.current = []; }, [midi]);
  const toggleDrone = async () => { if (droning) return stopDrone(); await wake(); tone.stop(); takeStage(dr, stopDrone); dr.current = drone(midi); setDroning(true); };
  const cents = f?.hz ? 1200 * Math.log2(f.hz / hz) : null, gap = s.outer - s.inner, both = got.in !== undefined && got.out !== undefined ? got.out - got.in : null;
  const save = (inner: number, outer: number) => { setPrefs({ setup: { ...s, inner, outer } }); setGot({}); };
  return (
    <Tool cols="lg:grid-cols-[1.3fr_1fr]" title="조율 설정" main={
      <section className="card grid content-start gap-4">
        <div className="grid grid-cols-2 gap-2">{([["in", s.inner, "안줄"], ["out", s.outer, "바깥줄"]] as const).map(([k, m, n]) => <button key={k} aria-pressed={target === k} className="rounded-2xl border-2 border-line p-4 text-left aria-pressed:border-blue aria-pressed:bg-blue-soft" onClick={() => setTarget(k)}><span className="block font-semibold">{n}</span><span className="block text-3xl font-bold">{noteName(m)}</span><span className="text-sm text-muted">{(pf.a4 * 2 ** ((m - 69) / 12)).toFixed(1)}Hz · {nameOf(m, "yul", pf.hwang)}</span>{got[k] !== undefined && <span className={`mt-1 block text-sm font-semibold ${Math.abs(got[k]!) <= pf.tolerance ? "text-good" : "text-loop"}`}>{got[k]! > 0 ? "+" : ""}{got[k]!.toFixed(0)}센트{Math.abs(got[k]!) <= pf.tolerance ? " 맞음" : ""}</span>}</button>)}</div>
        <PitchMeter big={phone} hz={f?.hz ?? 0} cents={mic.active ? cents : null} midi={midi} tolerance={pf.tolerance} />
        <p className="text-center" data-testid="tune-hold">{mic.active ? `맞는 음을 ${held[target].toFixed(1)}초 유지` : "마이크를 켜고 개방현을 길게 켜세요."}</p>
        <Dock><MicButton mic={mic} main /><button className="btn" onClick={() => { stopDrone(); void tone.play([midi], 3); }}>{phone ? "피아노" : "피아노로 듣기"}</button><button className="btn" aria-pressed={droning} onClick={() => void toggleDrone()}>{droning ? "지속음 끄기" : phone ? "지속음" : "지속음으로 듣기"}</button></Dock>
        {tone.error && <Failed message={tone.error} />}
        {both !== null && <p className="rounded-xl bg-tint px-4 py-3" role="status">두 줄 간격이 정한 간격({gap === 7 ? "완전5도" : `${gap}반음`})보다 <b>{Math.abs(both).toFixed(0)}센트 {both > 0 ? "넓습니다" : "좁습니다"}</b>.</p>}
      </section>
    } side={
      <section className="grid content-start gap-4">
        <div><h2 className="mb-2 text-lg">조율 음</h2><div className="grid gap-2">{tunings.map((t) => <button key={t.id} className="chip rounded-xl py-2 text-left" aria-pressed={s.inner === t.inner && s.outer === t.outer} onClick={() => save(t.inner, t.outer)}>{t.name}<span className="block text-sm font-normal opacity-80">{t.note}</span></button>)}</div></div>
        <Stepper label={`안줄 ${noteName(s.inner)}`} value={s.inner} min={43} max={69} onChange={(v) => save(Math.round(v), s.outer)} /><Stepper label={`바깥줄 ${noteName(s.outer)}`} value={s.outer} min={48} max={76} onChange={(v) => save(s.inner, Math.round(v))} />
        <Stepper label="기준 주파수 A4" value={pf.a4} min={415} max={466} step={1} unit="Hz" onChange={(a4) => setPrefs({ a4 })} />
        <Stepper label="맞음으로 볼 범위" value={pf.tolerance} min={3} max={40} unit="센트" onChange={(tolerance) => setPrefs({ tolerance })} />
        <p className="text-sm text-muted">조율은 곡과 합주에 따라 다릅니다. 고른 값은 저장되어 운지와 음계에도 쓰입니다.</p>
      </section>
    } />
  );
}

function BowTrainer() {
  const pf = usePrefs(), [b, setB] = useState<Bowing>(defaultBowing), live = useRef(b), st = useTransport({ end: () => log.round(b.bpm) }), [x, setX] = useState(0), [preset, setPreset] = useState("long");
  live.current = b;
  const log = useLog({ activity: "bowing", mode: preset }, st.state === "playing");
  useWakeLock(st.state === "playing");
  const pitch = (string: "in" | "out", k: number) => (string === "in" ? pf.setup.inner : pf.setup.outer) + [0, ...pf.setup.positions[1].shape.map((v) => v + pf.setup.positions[1].base)][k % 5];
  useEffect(() => { if (st.state === "idle") { setX(0); return; } let id = requestAnimationFrame(function f() { const p = st.t.position(); if (p) setX(p.t / p.phase.dur); id = requestAnimationFrame(f); }); return () => cancelAnimationFrame(id); }, [st.state, st.t]);
  const start = () => void st.start(bowingPhases(() => live.current, pitch), [pf.setup.inner, pf.setup.outer, ...[0, 1, 2, 3, 4].flatMap((k) => [pitch("in", k), pitch("out", k)])]);
  const p = st.phase, d = p?.data as BowData | undefined, left = d ? Math.max(1, Math.ceil((1 - x) * d.beats - 1e-6)) : 0, word = (v: "pull" | "push") => (v === "pull" ? "당기기" : "밀기"), str = { in: "안줄", out: "바깥줄", double: "두 줄" };
  const set = (v: Partial<Bowing>) => setB({ ...b, ...v });
  const bowX = d ? (d.dir === "pull" ? x : 1 - x) : 0.5, W = 600;
  return (
    <Tool cols="lg:grid-cols-[1.4fr_1fr]" title="운궁 설정" main={
      <section className="card grid content-start gap-4">
        <div className="text-center" role="status" aria-live="polite">
          <p className="text-4xl font-bold">{p?.kind === "count" ? "예비 박" : d ? word(d.dir) : word(b.first)} <span className="text-2xl">{d ? str[d.string] : str[b.string === "alt" ? "in" : b.string]}</span></p>
          <p className="mt-1 text-muted">{p?.kind === "count" ? "준비하세요" : d ? <>남은 박 <b className="text-xl text-ink tabular-nums">{left}</b> · 다음은 {word(d.next)}{b.bows ? ` · ${p!.round}/${b.bows}번째 활` : ` · ${p!.round}번째 활`}</> : `${b.beats}박에 한 활`}</p>
        </div>
        <svg viewBox={`0 0 ${W} 190`} className="mx-auto block h-auto max-h-[45dvh] w-full" role="img" aria-label="활의 위치와 세기 목표">
          <path d={Array.from({ length: 41 }, (_, i) => `${i ? "L" : "M"}${(i / 40) * W},${110 - dynamicAt(b.shape, d?.dir === "push" ? 1 - i / 40 : i / 40) * 100}`).join(" ") + ` L${W},110 L0,110 Z`} fill="#e2edff" stroke="#026ef8" strokeWidth="2" />
          <text x="6" y="20" fontSize="19" fill="#55627d">세게</text><text x="6" y="104" fontSize="19" fill="#55627d">여리게</text>
          <line x1="0" x2={W} y1="140" y2="140" stroke="#0d1b3d" strokeWidth="5" strokeLinecap="round" />
          {Array.from({ length: Math.max(1, b.beats) + 1 }, (_, i) => <line key={i} x1={(i / Math.max(1, b.beats)) * W} x2={(i / Math.max(1, b.beats)) * W} y1="132" y2="148" stroke="var(--color-muted)" />)}
          <g transform={`translate(${Math.min(W - 12, Math.max(12, bowX * W))},0)`}><line y1="0" y2="152" stroke="#d9480f" strokeWidth="3" /><circle cy="140" r="12" fill="#d9480f" /></g>
          <text x="0" y="176" fontSize="19" fill="#55627d">왼쪽 (활 손잡이 쪽)</text><text x={W} y="176" textAnchor="end" fontSize="19" fill="#55627d">오른쪽 (활 끝)</text>
        </svg>
        <PlayBar st={st} start={start} label="운궁 시작" />
        <p className="text-sm text-muted">당기기는 왼쪽에서 오른쪽으로, 밀기는 오른쪽에서 왼쪽으로 가는 활입니다. 화면은 순서를 안내할 뿐, 실제 활 방향이나 자세를 마이크로 재지 않습니다. 정확한 자세는 선생님과 확인하세요.</p>
      </section>
    } side={
      <section className="grid content-start gap-4">
        <div className="grid gap-2"><Chips label="운궁 연습" options={bowPresets.map((x) => [x.id, x.name] as const)} value={preset} onChange={(id) => { setPreset(id); set(bowPresets.find((x) => x.id === id)!.set); }} /><p className="text-sm text-muted">{bowPresets.find((x) => x.id === preset)?.tip}</p></div>
        <div><p className="mb-1 font-medium">한 활의 길이</p><Chips label="한 활의 길이" options={[[1, "1박"], [2, "2박"], [4, "4박"], [8, "8박"], [16, "16박"]]} value={b.beats} onChange={(beats) => set({ beats })} /></div>
        <div><p className="mb-1 font-medium">줄</p><Chips label="줄" options={[["in", "안줄"], ["out", "바깥줄"], ["alt", "번갈아"], ["double", "두 줄 함께"]]} value={b.string} onChange={(string) => set({ string })} /></div>
        <div><p className="mb-1 font-medium">첫 활</p><Chips label="첫 활" options={[["pull", "⊓ 당기기"], ["push", "∨ 밀기"]]} value={b.first} onChange={(first) => set({ first })} /></div>
        <div><p className="mb-1 font-medium">세기</p><Chips label="세기" options={[["even", "고르게"], ["cresc", "점점 세게"], ["decresc", "점점 여리게"], ["swell", "가운데 세게"]]} value={b.shape} onChange={(shape) => set({ shape })} /></div>
        <Stepper label="빠르기" value={b.bpm} min={20} max={200} unit="BPM" onChange={(bpm) => set({ bpm })} />
        <Stepper label="활 수 (0이면 계속)" value={b.bows} min={0} max={200} onChange={(bows) => set({ bows })} />
        <Stepper label="한 활에 켤 음" value={b.notes} min={1} max={8} unit="개" onChange={(notes) => set({ notes })} />
        <Check label="피아노로 음 알려 주기" on={b.guide === "piano"} onChange={(v) => set({ guide: v ? "piano" : "none" })} />
      </section>
    } />
  );
}

function ScaleTrainer() {
  const phone = usePhone();
  const pf = usePrefs(), own = useGet<Doc<Scale>[]>("/docs?kind=scale"), all: Scale[] = [...scales, ...(own.data ?? []).map((d) => ({ ...d.data, id: d.id, name: d.name, own: true }))];
  const [sid, setSid] = useState("major"), sc = all.find((x) => x.id === sid) ?? scales[0], [root, setRoot] = useState(70), [way, setWay] = useState<Way>("both"), [octs, setOcts] = useState(1), [style, setStyle] = useState<NameStyle>("solfege"), [pos, setPos] = useState("p7"), [seq, setSeq] = useState<number[]>([]), [i, setI] = useState(-1), [hold, setHold] = useState(0), [mine, setMine] = useState<string | null>(null);
  const tone = useTone(), hz = useRef(0), [show, setShow] = useState(0), acc = useRef(-900), last = useRef(0), miss = useRef(0), target = i >= 0 ? seq[i] : null;
  const next = useCallback((good: boolean) => {
    if (target === null) return;
    const w = { ...pf.weakScale }, slow = !good || miss.current > 4000;
    w[target] = Math.max(0, Math.min(1, (w[target] ?? 0) * 0.75 + (slow ? 0.3 : -0.05)));
    setPrefs({ weakScale: w }); miss.current = 0; acc.current = -900; setHold(0);
    if (i + 1 < seq.length) setI(i + 1); else { log.round(null); setI(-1); }
  }, [target, i, seq, pf.weakScale]);
  const mic = useMic((f) => {
    const ok = f.filter((x) => x.hz), t = performance.now(), dt = Math.min(150, t - last.current);
    last.current = t; hz.current = ok.length ? median(ok.map((x) => x.hz)) : 0; setShow(hz.current);
    if (target === null) return;
    if (acc.current < 0) { acc.current = Math.min(0, acc.current + dt); return; }
    const c = hz.current ? 1200 * Math.log2(hz.current / (pf.a4 * 2 ** ((target - 69) / 12))) : null, good = c !== null && Math.abs(c) <= pf.tolerance * 1.5;
    if (!good && hz.current) miss.current += dt;
    acc.current = good ? acc.current + dt : Math.max(0, acc.current - dt * 0.5);
    setHold(Math.min(1, acc.current / (pf.hold * 1000)));
    if (acc.current >= pf.hold * 1000) next(true);
  });
  const log = useLog({ activity: "scale", mode: sc.name }, i >= 0);
  useWakeLock(i >= 0);
  useEffect(() => { if (target !== null) { void tone.play([target], 0.8); const f = fingerings(target, pf.setup)[0]; if (f?.position) setPos(f.position); } }, [target, i]);
  const start = () => { setSeq(sequence(root, sc.steps, octs, way, pf.weakScale)); setI(0); acc.current = -900; miss.current = 0; };
  const cents = show && target !== null ? 1200 * Math.log2(show / (pf.a4 * 2 ** ((target - 69) / 12))) : null, list = target !== null ? fingerings(target, pf.setup) : [];
  const saveOwn = async () => { const steps = [...new Set((mine ?? "").split(/[\s,]+/).filter(Boolean).map(Number))].filter((x) => Number.isInteger(x) && x >= 0 && x < 12).sort((a, b) => a - b); if (steps.length < 2) return; const d = await api<Doc>("POST", "/docs", { kind: "scale", name: `내 음계 ${steps.join("·")}`, data: { name: "", steps } }); own.reload(); setSid(d.id); setMine(null); };
  return (
    <Tool cols="lg:grid-cols-[1fr_1.1fr]" sideFirst title="음계와 자리" main={
      <section className="card grid content-start gap-4">
        {target === null ? <div className="grid gap-3 text-center"><p>{seq.length && i < 0 ? "한 바퀴를 마쳤습니다." : `${sc.name}, ${noteName(root)}부터`}</p>{phone ? <Dock><button className="btn btn-primary" onClick={start}>연습 시작</button><MicButton mic={mic} /></Dock> : <><button className="btn btn-primary min-h-[56px] text-lg" onClick={start}>연습 시작</button><MicButton mic={mic} /></>}<p className="text-sm text-muted">마이크를 켜면 맞는 음을 유지할 때 다음 음으로 넘어갑니다. 켜지 않으면 단추로 넘깁니다.</p></div> : <>
          <div className="flex items-baseline justify-between"><p className="text-4xl font-bold">{nameOf(target, style, pf.hwang, 0)}</p><span className="text-muted">{i + 1}/{seq.length}</span></div>
          <PitchMeter hz={show} cents={mic.active ? cents : null} midi={target} tolerance={pf.tolerance} />
          {mic.active && <div className="h-2 overflow-hidden rounded-full bg-tint" role="progressbar" aria-label="유지" aria-valuenow={Math.round(hold * 100)}><div className="h-full bg-blue" style={{ width: `${hold * 100}%` }} /></div>}
          <p className="text-sm">{list.slice(0, 3).map((f) => fingText(f, pf.setup)).join(" 또는 ")}</p>
          {phone ? <><Dock><button className="btn" onClick={() => next(false)}>어려워요</button><button className="btn btn-primary" onClick={() => next(true)}>맞았어요, 다음</button></Dock>
            <div className="grid grid-cols-3 gap-2 [&>p]:col-span-3"><button className="btn px-1" onClick={() => void tone.play([target], 1)}>다시 듣기</button><MicButton mic={mic} /><button className="btn px-1" onClick={() => setI(-1)}>그만</button></div></>
            : <div className="flex flex-wrap gap-2"><button className="btn" onClick={() => void tone.play([target], 1)}>다시 듣기</button><button className="btn btn-primary" onClick={() => next(true)}>맞았어요, 다음</button><button className="btn" onClick={() => next(false)}>어려워요, 다음</button><button className="btn" onClick={() => setI(-1)}>그만</button><MicButton mic={mic} /></div>}</>}
        {tone.error && <Failed message={tone.error} />}
        <Fingerboard setup={pf.setup} position={pos} target={target} style={style} hwang={pf.hwang} fifths={0} weak={pf.weakScale} onPick={(m) => void tone.play([m], 1)} />
        <p className="text-sm text-muted">주황 테두리는 자주 어려워한 음입니다. 유파와 악기에 따라 짚는 자리가 다릅니다. <Link className="underline" to="/settings?tab=haegum">자리 고치기</Link></p>
      </section>
    } side={
      <section className="grid content-start gap-4">
        <div><p className="mb-1 font-medium">음계</p><Chips label="음계" options={all.map((s) => [s.id, s.name] as const)} value={sid} onChange={(id) => { setSid(id); setRoot(defaultRoot(all.find((x) => x.id === id)!)); if (["pyeong", "gyemyeon", "yul"].includes(id)) setStyle("yul"); setI(-1); }} />
          {mine === null ? <button className="mt-2 text-sm font-semibold text-blue-dark underline" onClick={() => setMine("0 2 4 7 9")}>내 음계 만들기</button> : <span className="mt-2 flex gap-2"><input className="field field-small" aria-label="반음 간격" value={mine} onChange={(e) => setMine(e.target.value)} /><button className="btn btn-small" onClick={() => void saveOwn()}>저장</button></span>}{mine !== null && <p className="text-sm text-muted">첫 음에서 몇 반음 위인지 적습니다. 예: 0 2 4 7 9</p>}</div>
        <label className="flex items-center justify-between gap-3">첫 음<select className="field w-40" value={root} onChange={(e) => { setRoot(Number(e.target.value)); setI(-1); }}>{Array.from({ length: 25 }, (_, k) => 56 + k).map((m) => <option key={m} value={m}>{noteName(m)} ({nameOf(m, "yul", pf.hwang)})</option>)}</select></label>
        <div><p className="mb-1 font-medium">순서</p><Chips label="순서" options={[["up", "올라가기"], ["down", "내려오기"], ["both", "왕복"], ["random", "무작위"], ["weak", "약한 음 위주"]]} value={way} onChange={(w) => { setWay(w); setI(-1); }} /></div>
        <Stepper label="옥타브 수" value={octs} min={1} max={2} onChange={(v) => { setOcts(v); setI(-1); }} />
        <Stepper label="맞게 유지할 시간" value={pf.hold} min={0.5} max={8} step={0.5} unit="초" onChange={(h) => setPrefs({ hold: h })} />
        <Chips label="음 이름" options={[["solfege", "계이름"], ["yul", "율명"], ["note", "음이름"]]} value={style} onChange={setStyle} />
        <Chips label="자리" options={pf.setup.positions.map((p) => [p.id, p.name] as const)} value={pos} onChange={setPos} />
      </section>
    } />
  );
}

function EarTrainer() {
  const phone = usePhone();
  const pf = usePrefs(), tone = useTone(), [sid, setSid] = useState("major"), [count, setCount] = useState(3), [q, setQ] = useState<number[]>([]), [show, setShow] = useState(false), [result, setResult] = useState<{ midi: number; cents: number | null }[] | null>(null), [listening, setListening] = useState(false), buf = useRef<Frame[]>([]), [hz, setHz] = useState(0);
  const mic = useMic((f) => { if (listening) buf.current.push(...f); setHz(f.at(-1)?.hz ?? 0); });
  const log = useLog({ activity: "ear", mode: sid }, q.length > 0);
  const make = () => { const s = scales.find((x) => x.id === sid)!, r = defaultRoot(s), up = sequence(r, s.steps, 1, "up"), out: number[] = [r]; while (out.length < count) { const near = up.filter((m) => m !== out.at(-1) && Math.abs(m - out.at(-1)!) <= 7); out.push(near[Math.floor(Math.random() * near.length)]); } setQ(out); setShow(false); setResult(null); void tone.play(out, 0.7, 0.75); };
  const finish = () => {
    setListening(false);
    // 자리 잡은 음을 순서대로 뽑아 문제와 견준다
    const seg: number[][] = [];
    for (const f of buf.current) { if (!f.hz || f.clarity < 0.85) { if (seg.at(-1)?.length) seg.push([]); continue; } const m = 69 + 12 * Math.log2(f.hz / pf.a4), g = seg.at(-1); if (g?.length && Math.abs(m - median(g.slice(-12))) < 0.6) g.push(m); else seg.push([m]); }
    const heard = seg.filter((g) => g.length >= 15).map((g) => median(g));
    const r = q.map((midi, i) => ({ midi, cents: heard[i] === undefined ? null : Math.round((heard[i] - midi) * 100) }));
    setResult(r); setShow(true); log.round(null); log.rate(r.every((x) => x.cents !== null && Math.abs(x.cents) <= 50));
  };
  const answer = async () => { if (!mic.active && !(await mic.on())) return; tone.stop(); buf.current = []; setResult(null); setListening(true); };
  return (
    <div className="mx-auto grid max-w-2xl gap-5">
      <Chips strip label="음계" options={scales.map((s) => [s.id, s.name] as const)} value={sid} onChange={setSid} /><Stepper label="들려줄 음" value={count} min={1} max={8} unit="개" onChange={setCount} />
      <section className="card grid gap-4 text-center">
        <p className="text-muted">듣고, 같은 음을 순서대로 켠 뒤, 결과를 견주어 보세요.</p>
        {phone ? <>
          <Dock>{listening ? <button className="btn btn-primary" onClick={finish}>다 켰어요</button> : q.length > 0 && <button className="btn" onClick={() => void answer()}>따라 켜기</button>}{!listening && <button className="btn btn-primary" onClick={make}>{q.length ? "새 문제 듣기" : "문제 듣기"}</button>}</Dock>
          {q.length > 0 && <div className="grid grid-cols-2 gap-2"><button className="btn" onClick={() => void tone.play(q, 0.7, 0.75)}>다시 듣기</button><button className="btn" onClick={() => setShow(!show)}>{show ? "답 가리기" : "답 보기"}</button></div>}
        </> : <div className="flex flex-wrap justify-center gap-2"><button className="btn btn-primary min-h-[56px] text-lg" onClick={make}>{q.length ? "새 문제 듣기" : "문제 듣기"}</button>{q.length > 0 && <><button className="btn min-h-[56px]" onClick={() => void tone.play(q, 0.7, 0.75)}>다시 듣기</button>{listening ? <button className="btn min-h-[56px] border-loop text-loop" onClick={finish}>다 켰어요</button> : <button className="btn min-h-[56px]" onClick={() => void answer()}>따라 켜기</button>}<button className="btn min-h-[56px]" onClick={() => setShow(!show)}>{show ? "답 가리기" : "답 보기"}</button></>}</div>}
        {micText[mic.state] && <p className="text-sm text-loop" role="alert">{micText[mic.state]}</p>}{listening && <p role="status">듣고 있습니다. {hz ? noteName(69 + 12 * Math.log2(hz / pf.a4)) : ""}</p>}
        {q.length > 0 && <ol className="flex flex-wrap justify-center gap-2">{q.map((m, i) => { const r = result?.[i]; return <li key={i} className="grid min-w-20 rounded-xl bg-tint px-3 py-2"><b className="text-xl">{show ? nameOf(m, ["pyeong", "gyemyeon", "yul"].includes(sid) ? "yul" : "solfege", pf.hwang) : "?"}</b>{r && <span className={`text-sm font-semibold ${r.cents !== null && Math.abs(r.cents) <= 50 ? "text-good" : "text-loop"}`}>{r.cents === null ? "들리지 않음" : Math.abs(r.cents) <= 50 ? `맞음 ${r.cents > 0 ? "+" : ""}${r.cents}` : `${Math.round(Math.abs(r.cents) / 100)}반음 ${r.cents > 0 ? "높음" : "낮음"}`}</span>}</li>; })}</ol>}
        {tone.error && <Failed message={tone.error} />}
      </section>
    </div>
  );
}

function MetronomeTool() {
  const phone = usePhone();
  const [m, setM] = useState<Metronome>(() => { try { return { ...defaultMetronome, ...JSON.parse(localStorage.getItem("haegum.metronome") ?? "{}") }; } catch { return defaultMetronome; } }), live = useRef(m), pf = usePrefs(), tap = useRef(new Tap());
  live.current = m;
  const st = useTransport({ end: () => setDone(true) }), [beat, setBeat] = useState(-1), [done, setDone] = useState(false);
  useLog({ activity: "metronome" }, st.state === "playing");
  useWakeLock(st.state === "playing");
  const set = (v: Partial<Metronome>) => { const n = { ...m, ...v }; setM(n); localStorage.setItem("haegum.metronome", JSON.stringify(n)); };
  useEffect(() => { if (st.state === "idle") { setBeat(-1); return; } let id = requestAnimationFrame(function f() { const p = st.t.position(); if (p) setBeat(p.phase.kind === "count" ? Math.floor(p.t / (60 / p.phase.bpm)) : Math.floor((p.t / p.phase.dur) * live.current.beats + 1e-6)); id = requestAnimationFrame(f); }); return () => cancelAnimationFrame(id); }, [st.state, st.t]);
  // 켠 채로 숫자를 바꾸면 바로 빨라지거나 느려진다. 마디는 시작할 때의 빠르기로 만들고 배율만 바꿔 박이 겹치지 않는다
  const base = useRef(m.bpm);
  const setBpm = (bpm: number) => { const v = Math.min(300, Math.max(20, Math.round(bpm))); set({ bpm: v }); if (st.state !== "idle" && st.phase) st.t.setRate(v / st.phase.bpm); };
  const start = () => { setDone(false); base.current = m.bpm; st.t.setRate(1); void st.start(metronomePhases(() => ({ ...live.current, bpm: base.current, target: live.current.target / st.t.rate }))); };
  const silent = (st.phase?.data as { silent?: boolean } | undefined)?.silent;
  useKeys(pf.keys, { play: () => (st.state === "playing" ? st.pause() : st.state === "paused" ? void st.resume() : start()), stop: st.stop, slower: () => setBpm(m.bpm - 1), faster: () => setBpm(m.bpm + 1) });
  return (
    <Tool cols="lg:grid-cols-[1.2fr_1fr]" title="메트로놈 설정" main={
      <section className="card grid content-start gap-5 text-center">
        <p className="text-7xl font-bold tabular-nums" data-testid="metro-bpm">{st.phase && st.state !== "idle" ? Math.round(st.phase.bpm * st.t.rate) : m.bpm}<span className="ml-1 text-xl font-medium text-muted">BPM</span></p>
        <input type="range" min={20} max={240} value={Math.min(240, m.bpm)} aria-label="빠르기" className="h-10 w-full accent-blue" onChange={(e) => setBpm(Number(e.target.value))} />
        <div className={phone ? "grid grid-cols-4 gap-2 [&>:last-child]:col-span-4" : "flex flex-wrap justify-center gap-2"}>{[-5, -1, 1, 5].map((d) => <button key={d} className="btn" onClick={() => setBpm(m.bpm + d)}>{d > 0 ? "+" : "−"}{Math.abs(d)}</button>)}<button className="btn" onPointerDown={(e) => { const v = tap.current.hit(e.timeStamp); if (v) setBpm(v); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat) { const v = tap.current.hit(e.timeStamp); if (v) setBpm(v); } }}>두드려 맞추기</button></div>
        {m.visual && <div className="flex flex-wrap justify-center gap-2" aria-label="박">{Array.from({ length: m.beats }, (_, i) => <button key={i} aria-label={`${i + 1}박 ${["약", "중", "강", "소리 없음"][m.accents[i] ?? 0]}`} title="누르면 세기가 바뀝니다" className={`grid place-items-center rounded-full border-2 font-bold ${["size-9", "size-11", "size-13", "size-9 border-dashed"][m.accents[i] ?? 0]} ${beat === i && st.state === "playing" ? (i ? "border-blue bg-blue text-white" : "border-loop bg-loop text-white") : "border-edge"} ${silent ? "opacity-50" : ""}`} onClick={() => set({ accents: m.accents.map((a, k) => (k === i ? (((a + 1) % 4) as Accent) : a)) })}>{i + 1}</button>)}</div>}
        <p className="h-6 text-muted" role="status">{done ? "정한 시간이 끝났습니다." : silent ? "소리 없는 마디입니다. 속으로 박을 세세요." : st.phase?.kind === "count" ? "예비 박" : ""}</p>
        <div className="flex justify-center"><PlayBar st={st} start={start} label={phone ? "켜기" : "메트로놈 켜기"} /></div>
      </section>
    } side={
      <section className="grid content-start gap-3">
        <div><p className="mb-1 font-medium">박자</p><Chips label="박자" options={["2/4", "3/4", "4/4", "5/4", "6/4", "3/8", "6/8", "9/8", "12/8"].map((x) => [x, x] as const)} value={`${m.beats}/${m.unit}`} onChange={(v) => { const [a, b] = v.split("/").map(Number); set({ beats: a, unit: b, accents: accentsFor(a, b) }); }} /></div>
        <div><p className="mb-1 font-medium">한 박 나누기</p><Chips label="한 박 나누기" options={[[1, "안 나눔"], [2, "둘"], [3, "셋"], [4, "넷"]]} value={m.sub} onChange={(sub) => set({ sub })} /></div>
        <div><p className="mb-1 font-medium">소리</p><Chips label="소리" options={[["click", "딱"], ["wood", "나무"], ["beep", "전자음"]]} value={pf.click} onChange={(click) => setPrefs({ click })} /></div>
        <Check label="소리 내기" on={m.sound} onChange={(sound) => set({ sound })} /><Check label="박을 화면에 보이기" on={m.visual} onChange={(visual) => set({ visual })} />
        <Stepper label="예비 박" value={m.countIn} min={0} max={12} unit="박" onChange={(countIn) => set({ countIn })} />
        <Check label="소리 없는 마디 넣기" hint="속으로 박을 지키는 연습" on={m.mute > 0} onChange={(v) => set({ mute: v ? 2 : 0 })} />
        {m.mute > 0 && <><Stepper label="소리 내는 마디" value={m.play} min={1} max={16} onChange={(play) => set({ play })} /><Stepper label="소리 없는 마디" value={m.mute} min={1} max={16} onChange={(mute) => set({ mute })} /></>}
        <Check label="차츰 빠르게" on={m.ramp > 0} onChange={(v) => set({ ramp: v ? 5 : 0, target: Math.max(m.target, m.bpm + 20) })} />
        {m.ramp > 0 && <><Stepper label="몇 마디마다" value={m.every} min={1} max={64} onChange={(every) => set({ every })} /><Stepper label="빨라지는 폭" value={m.ramp} min={1} max={30} unit="BPM" onChange={(ramp) => set({ ramp })} /><Stepper label="목표" value={m.target} min={20} max={300} unit="BPM" onChange={(target) => set({ target })} /></>}
        <Stepper label="타이머 (0이면 계속)" value={m.minutes} min={0} max={120} unit="분" onChange={(minutes) => set({ minutes })} />
      </section>
    } />
  );
}

function PianoTool() {
  const pf = usePrefs(), tone = useTone(), [oct, setOct] = useState(pf.octave), [style, setStyle] = useState<NameStyle>("note"), [last, setLast] = useState<number | null>(null), [every, setEvery] = useState(0), [on, setOn] = useState(false), dr = useRef<ReturnType<typeof drone> | null>(null);
  useLog({ activity: "tone" }, on);
  const stop = useCallback(() => { dr.current?.stop(); dr.current = null; setOn(false); }, []);
  useEffect(() => stop, [stop]);
  const hit = (m: number) => { setLast(m); if (dr.current) dr.current.set(m); else void tone.play([m], 2.2); };
  useEffect(() => { if (!on || dr.current || !every || last === null) return; const t = setInterval(() => void tone.play([last], Math.min(every * 0.9, 4)), every * 1000); return () => clearInterval(t); }, [on, every, last, tone]);
  const sustain = async () => { if (dr.current) return stop(); await wake(); tone.stop(); takeStage(dr, stop); dr.current = drone(last ?? 69); setLast(last ?? 69); setOn(true); };
  const base = 12 * (oct + 1), white = [0, 2, 4, 5, 7, 9, 11], keys = [0, 1].flatMap((o) => white.map((w) => base + 12 * o + w)), black = [0, 1].flatMap((o) => [1, 3, 6, 8, 10].map((b) => base + 12 * o + b)), ww = 100 / 14;
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><Stepper label="옥타브" value={oct} min={1} max={6} onChange={(v) => { setOct(v); setPrefs({ octave: v }); }} /><Chips label="음 이름" options={[["note", "음이름"], ["solfege", "계이름"], ["yul", "율명"]]} value={style} onChange={setStyle} /></div>
      <div className="relative h-56 touch-manipulation select-none" role="group" aria-label="피아노 건반">
        {keys.map((m, i) => <button key={m} aria-label={noteName(m)} className={`absolute inset-y-0 rounded-b-lg border border-edge pb-2 text-xs font-semibold sm:text-sm ${last === m ? "bg-blue-soft" : "bg-panel"} flex items-end justify-center`} style={{ left: `${i * ww}%`, width: `${ww}%` }} onPointerDown={() => hit(m)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hit(m); } }}>{nameOf(m, style, pf.hwang, 0)}</button>)}
        {black.map((m) => { const o = Math.floor((m - base) / 12), k = (m - base) % 12, at = o * 7 + { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 }[k]!; return <button key={m} aria-label={noteName(m)} className={`absolute top-0 z-10 h-[60%] rounded-b-md ${last === m ? "bg-blue" : "bg-solid"}`} style={{ left: `${at * ww - ww * 0.32}%`, width: `${ww * 0.64}%` }} onPointerDown={() => hit(m)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hit(m); } }} />; })}
      </div>
      <p className="text-center text-lg font-bold" role="status">{last !== null && `${noteName(last)} · ${nameOf(last, "yul", pf.hwang)} · ${(pf.a4 * 2 ** ((last - 69) / 12)).toFixed(1)}Hz`}</p>
      <div className="flex flex-wrap gap-2"><button className="btn" aria-pressed={!!dr.current} onClick={() => void sustain()}>{dr.current ? "지속음 끄기" : "지속음"}</button><button className="btn" disabled={last === null} aria-pressed={on && !dr.current} onClick={() => { if (on) return stop(); const e = every || 3; setEvery(e); setOn(true); void tone.play([last!], 2); }}>{on && !dr.current ? "되풀이 끄기" : "되풀이"}</button><Chips label="되풀이 간격" options={[[2, "2초"], [3, "3초"], [5, "5초"], [8, "8초"]]} value={every || 3} onChange={setEvery} /></div>
      <div className="max-w-md"><Level label="피아노" value={pf.volumes.piano} onChange={(v) => setPrefs({ volumes: { ...pf.volumes, piano: v } })} /><Level label="지속음" value={pf.volumes.drone} onChange={(v) => setPrefs({ volumes: { ...pf.volumes, drone: v } })} /></div>
      {tone.error && <Failed message={tone.error} />}
    </div>
  );
}

function JangdanTool() {
  const own = useGet<Doc<Jangdan>[]>("/docs?kind=jangdan"), all: (Jangdan & { doc?: Doc<Jangdan> })[] = useMemo(() => [...jangdans, ...(own.data ?? []).map((d) => ({ ...d.data, id: d.id, name: d.name, own: true, doc: d }))], [own.data]);
  const pf = usePrefs(), [id, setId] = useState("gutgeori"), j = all.find((x) => x.id === id) ?? jangdans[1], [o, setO] = useState<JangdanPlay>({ bpm: j.bpm, mute: "none", every: 0, random: 0, click: false, bars: 0, seed: 7 }), live = useRef(o), [at, setAt] = useState(-1), [edit, setEdit] = useState<Jangdan | null>(null), [err, setErr] = useState(""), [taps, setTaps] = useState<number[]>([]);
  live.current = o;
  const st = useTransport({ end: () => log.round(o.bpm) }), log = useLog({ activity: "jangdan", mode: j.name }, st.state === "playing"), playing = st.state !== "idle" ? all.find((x) => x.id === (st.phase?.data as { id?: string })?.id) : undefined, shown = edit ?? playing ?? j;
  useWakeLock(st.state === "playing");
  useEffect(() => { if (st.state === "idle") { setAt(-1); return; } let q = requestAnimationFrame(function f() { const p = st.t.position(), u = (p?.phase.data as { unit?: number })?.unit; if (p && u) setAt(Math.floor(p.t / u + 1e-6)); q = requestAnimationFrame(f); }); return () => cancelAnimationFrame(q); }, [st.state, st.t]);
  const [chain, setChain] = useState<ChainItem[]>([]), linked = chain.length > 0 && !edit;
  const start = () => { setTaps([]); void st.start(linked ? jangdanChain(chain.map((c) => ({ ...c, j: all.find((x) => x.id === c.id)! })).filter((c) => c.j), () => live.current, 0) : jangdanPhases(shown, () => live.current)); };
  const set = (v: Partial<JangdanPlay>) => setO({ ...o, ...v }), quiet = (st.phase?.data as { quiet?: boolean })?.quiet;
  /** 화면을 두드려 박을 지켰는지 본다. 가장 가까운 큰박과의 차이다 */
  const tap = () => { const p = st.t.position(), u = (p?.phase.data as { unit?: number })?.unit; if (!p || !u) return; let best = 9, a = 0; for (const g of [...shown.groups, 0]) { const d = p.t - a * u; if (Math.abs(d) < Math.abs(best)) best = d; a += g; } setTaps((t) => [...t.slice(-15), Math.round(best * 1000)]); };
  const save = async () => { if (!edit) return; setErr(""); try { const { id: _, own: __, ...data } = edit; const old = all.find((x) => x.id === edit.id)?.doc; const body = { kind: "jangdan", name: edit.name.trim() || "내 장단", data: { ...data, id: "" } }; const d = old ? await api<Doc>("PUT", `/docs/${old.id}`, { ...body, base_version: old.version }) : await api<Doc>("POST", "/docs", body); own.reload(); setId(d.id); setEdit(null); } catch (e) { setErr((e as Error).message); } };
  const cycle = (i: number) => { if (!edit) return; const cur = edit.strokes.find((s) => s.at === i), next = cur ? hits[hits.indexOf(cur.hit) + 1] : hits[0]; setEdit({ ...edit, strokes: [...edit.strokes.filter((s) => s.at !== i), ...(next ? [{ at: i, hit: next, say: next === "더러" ? "더러러러" : next, acc: cur?.acc ?? i === 0 }] : [])].sort((a, b) => a.at - b.at) }); };
  return (
    <Tool cols="lg:grid-cols-[1.4fr_1fr]" title="장단 설정" main={
      <section className="card grid content-start gap-4">
        <Chips strip label="장단" options={all.map((x) => [x.id, x.name] as const)} value={j.id} onChange={(k) => { st.stop(); setEdit(null); setId(k); set({ bpm: all.find((x) => x.id === k)!.bpm }); }} />
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-2xl">{edit ? <input className="field" aria-label="장단 이름" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /> : shown.name}</h2><span className="text-muted">{shown.meter} · {shown.groups.join("+")}</span></div>
        {edit ? <><div className="grid grid-cols-6 gap-1 sm:grid-cols-12">{Array.from({ length: sobak(edit) }, (_, i) => { const s = edit.strokes.find((x) => x.at === i); return <button key={i} className="grid h-14 place-items-center rounded-lg border border-line text-sm font-bold" aria-label={`${i + 1}번째 ${s?.say ?? "빔"}`} onClick={() => cycle(i)}>{s?.say ?? <span className="text-line">·</span>}</button>; })}</div><p className="text-sm text-muted">칸을 누를 때마다 덩, 쿵, 덕, 기덕, 더러러러, 변죽, 빔 순서로 바뀝니다.</p>
          <label className="flex items-center gap-2 text-sm">큰박 묶음<input className="field field-small w-40" value={edit.groups.join("+")} onChange={(e) => { const g = e.target.value.split("+").map(Number).filter((n) => n >= 1 && n <= 12); if (g.length && g.reduce((a, b) => a + b, 0) <= 48) setEdit({ ...edit, groups: g, strokes: edit.strokes.filter((s) => s.at < g.reduce((a, b) => a + b, 0)) }); }} /></label></> : <JangdanRow j={shown} at={quiet ? undefined : at} />}
        {quiet && <p className="text-center font-semibold text-loop" role="status">빈 장단입니다. 속으로 이어 가세요.</p>}
        <PlayBar st={st} start={start} label="장단 듣기" />
        {st.state === "playing" && <div className="flex flex-wrap items-center gap-3"><button className="btn min-h-[64px] flex-1 text-lg" onPointerDown={tap}>큰박마다 두드리기</button>{taps.length >= 4 && <p className="text-sm">차이 가운데 값 {median(taps) > 0 ? "+" : ""}{median(taps)}ms</p>}</div>}
        {!edit && <><p className="text-sm text-muted">{[j.tempo && `빠르기: ${j.tempo}`, j.note].filter(Boolean).join(". ")}</p>{j.source?.length > 0 && <p className="text-sm text-muted">출처: {j.source.map((s, i) => <a key={i} className="mr-2 underline" href={s.url} target="_blank" rel="noreferrer">{s.name}</a>)}</p>}</>}
        {err && <Failed message={err} />}
        <div className="flex flex-wrap gap-2">{edit ? <><button className="btn btn-primary" onClick={() => void save()}>저장</button><button className="btn" onClick={() => setEdit(null)}>그만두기</button></> : <><button className="btn btn-small" onClick={() => { st.stop(); setEdit(j.own ? j : { ...structuredClone(j), id: "new", name: `${j.name} (내 것)`, own: true, source: [], tempo: "", note: "" }); }}>{j.own ? "고치기" : "고쳐서 내 장단으로"}</button>{j.own && <button className="btn btn-small text-loop" onClick={() => void api("DELETE", `/docs/${j.id}`).then(() => { own.reload(); setId("gutgeori"); })}>휴지통으로</button>}</>}</div>
      </section>
    } side={
      <section className="grid content-start gap-4">
        <Stepper label={`빠르기 (${shown.unit})`} value={o.bpm} min={10} max={240} unit="BPM" onChange={(bpm) => set({ bpm })} />
        <div><p className="mb-1 font-medium">듣는 쪽</p><Chips label="듣는 쪽" options={[["none", "양쪽"], ["left", "채편만"], ["right", "북편만"]]} value={o.mute} onChange={(mute) => set({ mute })} /></div>
        <div><p className="mb-1 font-medium">빈 장단</p><Chips label="빈 장단" options={[[0, "없음"], [2, "번갈아"], [4, "네 번에 한 번"]]} value={o.every} onChange={(every) => set({ every })} /></div>
        <Stepper label="무작위로 비우기" value={o.random} min={0} max={80} step={10} unit="%" onChange={(random) => set({ random })} />
        <Check label="큰박에 메트로놈" on={o.click} onChange={(click) => set({ click })} />
        <section className="grid gap-2" aria-label="장단 잇기"><p className="font-medium">장단 잇기</p>
          {chain.map((c, i) => <div key={i} className="flex items-center gap-2 rounded-xl border border-line px-3 py-1"><span className="min-w-0 flex-1 truncate font-semibold">{i + 1}. {all.find((x) => x.id === c.id)?.name ?? "지운 장단"}</span><input className="field field-small w-16 text-center" type="number" min={1} max={99} aria-label={`${i + 1}번째 장단 수`} value={c.bars} onChange={(e) => setChain(chain.map((x, k) => (k === i ? { ...x, bars: Math.min(99, Math.max(1, Number(e.target.value) || 1)) } : x)))} /><span className="text-sm text-muted">번 · {c.bpm}</span><button className="iconbtn" aria-label={`${i + 1}번째 빼기`} onClick={() => setChain(chain.filter((_, k) => k !== i))}>×</button></div>)}
          <button className="btn btn-small w-fit" onClick={() => setChain([...chain, { id: j.id, bars: 4, bpm: o.bpm }])}>{j.name} 이어 붙이기</button>
          {chain.length > 0 && <p className="text-sm text-muted">차례대로 치고 처음으로 돌아갑니다. 빠르기는 붙일 때의 값을 씁니다.</p>}
        </section>
        <Stepper label="장단 수 (0이면 계속)" value={o.bars} min={0} max={200} onChange={(bars) => set({ bars })} />
        <Level label="장구" value={pf.volumes.janggu} onChange={(v) => setPrefs({ volumes: { ...pf.volumes, janggu: v } })} />
        <p className="text-sm text-muted">소리는 합성한 장구입니다. 구음과 치는 자리는 유파와 곡에 따라 다를 수 있습니다.</p>
      </section>
    } />
  );
}
