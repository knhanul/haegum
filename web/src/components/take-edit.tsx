import { useEffect, useMemo, useRef, useState } from "react";
import { leaveStage, now, out, takeStage, wake } from "../audio/engine";
import { backingNotes, editOf, mix, wav } from "../audio/mix";
import { api, getText, useGet } from "../lib/api";
import { fileName, saveBlob, type Analysis } from "../lib/shop";
import type { Backing, Recording, Score, TakeEdit } from "../lib/types";
import { melodyFirst } from "../music/arrange";
import { readScore } from "../music/model";
import { buildTimeline, type Timeline } from "../music/timeline";
import type { Mark } from "../practice/align";
import { Icon, Level, Stepper } from "./ui";

/** 녹음 다듬기. 원본 파일은 그대로 두고 값만 저장한다. 언제든 처음으로 돌아간다 */
export function TakeEditor({ rec, buf, set }: { rec: Recording; buf: AudioBuffer; set: (r: Recording) => void }) {
  const [e, setE] = useState<TakeEdit>(rec.edit ?? {}), [line, setLine] = useState<Timeline | null>(null), [busy, setBusy] = useState(""), [err, setErr] = useState(""), [at, setAt] = useState<number | null>(null), stop = useRef<(() => void) | null>(null), key = useRef({}), box = useRef<HTMLDivElement>(null);
  const o = editOf(e, buf.duration), bk = rec.backing as Partial<Backing>, score = useGet<Score>(!bk?.version_id && rec.score_id ? `/scores/${rec.score_id}` : null), version = bk?.version_id ?? score.data?.version_id ?? "";
  useEffect(() => { if (!version || !rec.range.marks?.length) return; let live = true; Promise.all([getText(`/versions/${version}/xml`), api<{ analysis: Analysis }>("GET", `/versions/${version}/info`).catch(() => null)]).then(([x, i]) => { if (!live) return; const s = readScore(melodyFirst(x, i?.analysis.melody ?? 0)); setLine(buildTimeline(s, rec.range.from ?? 0, rec.range.to ?? s.measures.length - 1)); }, () => {}); return () => { live = false; }; }, [version]);
  const notes = useMemo(() => { if (!line) return []; const parts = bk?.parts?.length ? bk.parts : [...new Set(line.notes.map((n) => n.part))].filter((p) => p > 0); return backingNotes(line, rec.range.marks as Mark[], buf.duration, parts.length ? parts : [0]); }, [line, buf]);
  const peaks = useMemo(() => { const x = buf.getChannelData(0), n = 400, w = Math.max(1, Math.floor(x.length / n)); let d = ""; for (let i = 0; i < n; i++) { let m = 0; for (let k = i * w; k < (i + 1) * w && k < x.length; k += 8) m = Math.max(m, Math.abs(x[k])); const h = Math.max(0.6, m * 24); d += `M${i} ${25 - h}v${h * 2}`; } return d; }, [buf]);
  const halt = () => { stop.current?.(); stop.current = null; setAt(null); leaveStage(key.current); };
  useEffect(() => halt, []);
  const same = JSON.stringify(editOf(rec.edit ?? {}, buf.duration)) === JSON.stringify(o), plain = JSON.stringify(editOf({}, buf.duration)) === JSON.stringify(o);
  const hear = async () => {
    if (stop.current) return halt();
    setErr(""); setBusy("소리를 만드는 중");
    try { const c = await wake(), b = await mix(buf, e, notes), s = new AudioBufferSourceNode(c, { buffer: b }), t0 = now() + 0.03; let raf = 0; takeStage(key.current, halt); s.connect(out("rec")); s.start(t0); s.onended = halt; stop.current = () => { cancelAnimationFrame(raf); s.onended = null; try { s.stop(); } catch { /* 끝남 */ } }; const f = () => { setAt(o.from + Math.max(0, now() - t0)); raf = requestAnimationFrame(f); }; f(); } catch (x) { setErr((x as Error).message); }
    setBusy("");
  };
  const save = async (v: TakeEdit) => { setErr(""); try { const r = await api<Recording>("PATCH", `/recordings/${rec.id}`, { edit: v }); set(r); setE(v); } catch (x) { setErr((x as Error).message); } };
  const file = async () => { setBusy("파일을 만드는 중"); try { saveBlob(wav(await mix(buf, e, notes)), `${fileName(rec.title || "녹음")}.wav`); } catch (x) { setErr((x as Error).message); } setBusy(""); };
  const drag = (k: "from" | "to") => (ev: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(), el = ev.currentTarget as HTMLElement; el.setPointerCapture(ev.pointerId); const mv = (m: globalThis.PointerEvent) => { const t = Math.min(1, Math.max(0, (m.clientX - r.left) / r.width)) * buf.duration; setE((x) => { const c = editOf(x, buf.duration); return k === "from" ? { ...x, from: Math.min(t, c.to - 0.3) } : { ...x, to: Math.max(t, c.from + 0.3) }; }); }; el.addEventListener("pointermove", mv); el.addEventListener("lostpointercapture", () => el.removeEventListener("pointermove", mv), { once: true }); };
  const nudge = (k: "from" | "to") => (ev: React.KeyboardEvent) => { const d = { ArrowLeft: -0.1, ArrowRight: 0.1 }[ev.key]; if (!d) return; ev.preventDefault(); setE({ ...e, [k]: k === "from" ? Math.min(o.to - 0.3, Math.max(0, o.from + d)) : Math.max(o.from + 0.3, Math.min(buf.duration, o.to + d)) }); };
  const pct = (t: number) => `${(t / buf.duration) * 100}%`;
  return (
    <section className="grid gap-3 border-t border-line pt-4" aria-label="녹음 다듬기">
      <div className="flex items-baseline justify-between"><h2 className="text-lg">다듬기</h2><span className="text-sm text-muted tabular-nums">{(o.to - o.from).toFixed(1)}초</span></div>
      <div ref={box} className="relative h-16 rounded-lg bg-tint select-none">
        <svg viewBox="0 0 400 50" preserveAspectRatio="none" className="h-full w-full text-ink" aria-hidden="true"><path d={peaks} stroke="currentColor" strokeWidth="0.9" /></svg>
        <i className="absolute inset-y-0 left-0 bg-panel/75" style={{ width: pct(o.from) }} /><i className="absolute inset-y-0 right-0 bg-panel/75" style={{ width: pct(buf.duration - o.to) }} />
        {(["from", "to"] as const).map((k) => <button key={k} type="button" role="slider" aria-label={k === "from" ? "시작 자르기" : "끝 자르기"} aria-valuemin={0} aria-valuemax={Math.round(buf.duration)} aria-valuenow={Math.round(o[k])} aria-valuetext={`${o[k].toFixed(1)}초`} className="absolute inset-y-0 -ml-3 w-6 cursor-ew-resize touch-none" style={{ left: pct(o[k]) }} onPointerDown={drag(k)} onKeyDown={nudge(k)}><i className="mx-auto block h-full w-1 rounded bg-blue" /></button>)}
        {at !== null && <i className="pointer-events-none absolute inset-y-0 w-0.5 bg-loop" style={{ left: pct(at) }} />}
      </div>
      <Level label="녹음 크기" value={o.gain / 2} onChange={(v) => setE({ ...e, gain: v * 2 })} />
      <Level label="잡음 줄이기" value={o.denoise} onChange={(v) => setE({ ...e, denoise: v })} />
      <Level label="울림" value={o.reverb} onChange={(v) => setE({ ...e, reverb: v })} />
      {notes.length > 0 && <Level label={bk?.parts?.length ? "반주 넣기" : "피아노 넣기"} value={o.backing} onChange={(v) => setE({ ...e, backing: v })} />}
      {notes.length > 0 && o.backing > 0 && <Stepper label="반주 시작 맞추기" value={Math.round(o.shift * 1000)} min={-1500} max={1500} step={20} unit="ms" onChange={(v) => setE({ ...e, shift: v / 1000 })} />}
      {err && <p className="text-sm text-bad" role="alert">{err}</p>}
      <div className="flex flex-wrap gap-2"><button className="btn" onClick={() => void hear()} disabled={!!busy}><Icon name={at !== null ? "stop" : "play"} size={18} />{busy || (at !== null ? "멈추기" : "다듬은 소리 듣기")}</button><button className="btn btn-primary" disabled={same} onClick={() => void save(e)}>다듬은 값 저장</button><button className="btn" disabled={!!busy} onClick={() => void file()}>WAV로 내보내기</button><button className="btn" disabled={plain && same} onClick={() => void save({})}><Icon name="undo" size={18} />원본으로</button></div>
      <p className="text-sm text-muted">원본 녹음은 바꾸지 않습니다.</p>
    </section>
  );
}
