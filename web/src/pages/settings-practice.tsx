import { useEffect, useRef, useState } from "react";
import { busNames, buses, context, now, wake } from "../audio/engine";
import { mic, micText, useMic } from "../audio/mic";
import { click, loadPiano, piano } from "../audio/sounds";
import { Fingerboard } from "../components/fingerboard";
import { Chips, Confirm, Failed, Level, Loading, Stepper } from "../components/ui";
import { api, useGet } from "../lib/api";
import { when } from "../lib/format";
import { actionNames, defaultKeys, keyLabel, type Action } from "../lib/keys";
import { defaults, latency, setPrefs, usePrefs } from "../lib/prefs";
import type { Doc, Job, Piece, Recording, Score } from "../lib/types";
import { defaultSetup, tunings } from "../music/haegum";
import { noteName } from "../music/names";
import { measureDelay } from "../pitch/calibrate";
import { jobText } from "./piece";

export function SoundSettings() {
  const pf = usePrefs(), m = useMic((f) => { const r = f.at(-1)?.rms ?? 0; setLevel((v) => Math.max(r, v * 0.8)); }), [level, setLevel] = useState(0), [devices, setDevices] = useState<MediaDeviceInfo[]>([]), [device, setDevice] = useState(mic.device), [ms, setMs] = useState(latency.get()), [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  useEffect(() => { if (m.active) void navigator.mediaDevices.enumerateDevices().then((l) => setDevices(l.filter((d) => d.kind === "audioinput"))); }, [m.active]);
  const measure = async () => {
    setBusy(true); setMsg("");
    if (!m.active && !(await m.on())) { setBusy(false); return; }
    await wake();
    const parts: { t: number; x: Float32Array }[] = [], keep = (t: number, x: Float32Array) => { parts.push({ t, x: x.slice() }); };
    mic.raw.add(keep);
    const t0 = now() + 0.5, played = Array.from({ length: 8 }, (_, i) => t0 + i * 0.6);
    played.forEach((t) => click(t, 2, 1));
    await new Promise((r) => setTimeout(r, 5800));
    mic.raw.delete(keep);
    let res: ReturnType<typeof measureDelay> = null;
    if (parts.length) { const rate = context().sampleRate, first = parts[0].t, x = new Float32Array(Math.ceil((parts.at(-1)!.t - first) * rate) + parts.at(-1)!.x.length + 8); for (const p of parts) x.set(p.x, Math.round((p.t - first) * rate)); res = measureDelay(x, rate, first, played); }
    if (res && res.delay >= 0 && res.delay < 0.4) { latency.set(res.delay); setMs(res.delay); setMsg(`지연 ${Math.round(res.delay * 1000)}ms 로 맞췄습니다.`); } else setMsg("재지 못했습니다. 헤드폰을 빼고 스피커 소리를 키운 뒤 조용한 곳에서 다시 해 주세요.");
    setBusy(false);
  };
  return (
    <div className="grid max-w-xl gap-8">
      <section><h2 className="mb-2 text-xl">음량</h2>{buses.map((b) => <Level key={b} label={busNames[b]} value={pf.volumes[b]} onChange={(v) => setPrefs({ volumes: { ...pf.volumes, [b]: v } })} />)}<div className="mt-2 flex flex-wrap gap-2"><button className="btn btn-small" onClick={() => void wake().then(async () => { await loadPiano([69]); piano(69, now() + 0.03, 1); }, (e: Error) => setMsg(e.message))}>피아노 들어 보기</button><button className="btn btn-small" onClick={() => void wake().then(() => { for (let i = 0; i < 4; i++) click(now() + 0.05 + i * 0.4, i ? 0 : 2, 1); }, (e: Error) => setMsg(e.message))}>메트로놈 들어 보기</button></div></section>
      <section className="grid gap-2"><h2 className="text-xl">음정 기준</h2><Stepper label="기준 주파수 A4" value={pf.a4} min={415} max={466} unit="Hz" onChange={(a4) => setPrefs({ a4 })} /><Stepper label="맞음으로 볼 범위" value={pf.tolerance} min={3} max={40} unit="센트" onChange={(tolerance) => setPrefs({ tolerance })} /><Stepper label="농현으로 볼 흔들림" value={pf.vibrato} min={20} max={150} step={5} unit="센트" onChange={(vibrato) => setPrefs({ vibrato })} /></section>
      <section className="grid gap-3"><h2 className="text-xl">마이크</h2>
        <div className="flex flex-wrap items-center gap-3"><button className="btn" aria-pressed={m.active} onClick={() => (m.active ? m.off() : void m.on())}>{m.active ? "끄기" : "켜서 확인하기"}</button>{m.active && <div className="h-3 min-w-40 flex-1 overflow-hidden rounded-full bg-tint" role="meter" aria-label="들어오는 소리" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, level * 5) * 100)}><div className="h-full bg-blue" style={{ width: `${Math.min(1, level * 5) * 100}%` }} /></div>}</div>
        {micText[m.state] && <p className="text-sm text-loop" role="alert">{micText[m.state]}</p>}
        {devices.length > 1 && <label className="grid gap-1 text-sm">입력 장치<select className="field text-base" value={device} onChange={(e) => { mic.device = e.target.value; setDevice(e.target.value); m.off(); setTimeout(() => void m.on(), 200); }}><option value="">기본 장치</option>{devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || "마이크"}</option>)}</select></label>}
        <p className="text-sm text-muted">음정만 볼 때는 소리를 저장하거나 서버로 보내지 않습니다. 녹음 단추를 켰을 때만 저장합니다.</p></section>
      <section className="grid gap-3"><h2 className="text-xl">박자 지연 맞추기</h2><p>{Number.isFinite(ms) ? `이 기기의 지연: ${Math.round(ms * 1000)}ms` : "아직 재지 않았습니다. 재기 전에는 박자의 빠르고 느림을 판단하지 않습니다."}</p><p className="text-sm text-muted">스피커로 딱 소리를 여덟 번 내고, 마이크로 돌아온 때를 재어 맞춥니다. 블루투스 이어폰은 지연이 커서 권하지 않습니다.</p><div className="flex gap-2"><button className="btn btn-primary" disabled={busy} onClick={() => void measure()}>{busy ? "재는 중" : "지연 재기"}</button>{Number.isFinite(ms) && <button className="btn" onClick={() => { latency.set(null); setMs(NaN); }}>지우기</button>}</div>{Number.isFinite(ms) && <Stepper label="직접 고치기" value={Math.round(ms * 1000)} min={0} max={400} step={5} unit="ms" onChange={(v) => { latency.set(v / 1000); setMs(v / 1000); }} />}{msg && <p role="status">{msg}</p>}</section>
    </div>
  );
}

export function HaegumSettings() {
  const pf = usePrefs(), s = pf.setup, [at, setAt] = useState(s.positions[0]?.id), p = s.positions.find((x) => x.id === at) ?? s.positions[0];
  const put = (v: Partial<typeof p>) => setPrefs({ setup: { ...s, positions: s.positions.map((x) => (x.id === p.id ? { ...x, ...v } : x)) } });
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <section className="grid content-start gap-3"><h2 className="text-xl">두 줄의 음</h2><div className="flex flex-wrap gap-1.5">{tunings.map((t) => <button key={t.id} className="chip chip-small" aria-pressed={s.inner === t.inner && s.outer === t.outer} onClick={() => setPrefs({ setup: { ...s, inner: t.inner, outer: t.outer } })}>{t.name}</button>)}</div><Stepper label={`안줄 ${noteName(s.inner)}`} value={s.inner} min={43} max={69} onChange={(v) => setPrefs({ setup: { ...s, inner: Math.round(v) } })} /><Stepper label={`바깥줄 ${noteName(s.outer)}`} value={s.outer} min={48} max={76} onChange={(v) => setPrefs({ setup: { ...s, outer: Math.round(v) } })} />
        <label className="flex items-center justify-between gap-2">황종의 높이<select className="field w-40" value={pf.hwang} onChange={(e) => setPrefs({ hwang: Number(e.target.value) })}>{Array.from({ length: 13 }, (_, i) => 58 + i).map((m) => <option key={m} value={m}>{noteName(m)}{m === 63 ? " (정악)" : ""}</option>)}</select></label></section>
      <section className="grid content-start gap-3"><h2 className="text-xl">손가락 자리</h2><Chips label="자리" options={s.positions.map((x) => [x.id, x.name] as const)} value={p.id} onChange={setAt} />
        <label className="flex items-center justify-between gap-2">이름<input className="field w-48" value={p.name} onChange={(e) => put({ name: e.target.value })} /></label><Stepper label="개방현에서 1지까지" value={p.base} min={1} max={30} unit="반음" onChange={(v) => put({ base: Math.round(v) })} />{[1, 2, 3].map((i) => <Stepper key={i} label={`1지에서 ${i + 1}지까지`} value={p.shape[i]} min={p.shape[i - 1] + 1} max={14} unit="반음" onChange={(v) => { const shape = [...p.shape]; shape[i] = Math.round(v); for (let k = i + 1; k < 4; k++) shape[k] = Math.max(shape[k], shape[k - 1] + 1); put({ shape }); }} />)}
        <div className="flex flex-wrap gap-2"><button className="btn btn-small" onClick={() => { const id = `p${Date.now()}`; setPrefs({ setup: { ...s, positions: [...s.positions, { ...p, id, name: "새 자리" }] } }); setAt(id); }}>자리 더하기</button><button className="btn btn-small" disabled={s.positions.length < 2} onClick={() => setPrefs({ setup: { ...s, positions: s.positions.filter((x) => x.id !== p.id) } })}>이 자리 빼기</button><button className="btn btn-small" onClick={() => { setPrefs({ setup: defaultSetup, hwang: defaults.hwang }); setAt(defaultSetup.positions[0].id); }}>처음 값으로</button></div>
        <Fingerboard setup={s} position={p.id} target={null} style="note" hwang={pf.hwang} fifths={0} weak={{}} onPick={() => {}} /><p className="text-sm text-muted">유파, 악기, 곡에 따라 자리와 손모양이 다릅니다. 선생님께 배운 값으로 고쳐 쓰세요.</p></section>
    </div>
  );
}

export function KeySettings() {
  const pf = usePrefs(), [wait, setWait] = useState<Action | null>(null), [msg, setMsg] = useState(""), keys = { ...defaultKeys, ...pf.keys };
  useEffect(() => {
    if (!wait) return;
    const f = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); if (["Tab", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight"].includes(e.code)) return; const used = (Object.keys(keys) as Action[]).find((a) => a !== wait && keys[a] === e.code); setPrefs({ keys: { ...pf.keys, [wait]: e.code, ...(used ? { [used]: "" } : {}) } }); setMsg(used ? `${keyLabel(e.code)} 키를 쓰던 "${actionNames[used]}"는 비웠습니다.` : ""); setWait(null); };
    addEventListener("keydown", f, true);
    return () => removeEventListener("keydown", f, true);
  }, [wait, pf.keys]);
  return (
    <div className="max-w-xl"><p className="mb-3 text-muted">바꿀 동작을 누른 뒤 원하는 키나 블루투스 페달을 누르세요. 페달은 대개 Page Up, Page Down 키로 들어옵니다.</p>{msg && <p className="notice mb-3" role="status">{msg}</p>}
      <ul className="border-t border-line">{(Object.keys(actionNames) as Action[]).map((a) => <li key={a} className="flex items-center justify-between gap-3 border-b border-line py-2"><span>{actionNames[a]}</span><button className="btn btn-small min-w-28" aria-pressed={wait === a} onClick={() => setWait(wait === a ? null : a)}>{wait === a ? "키를 누르세요" : keys[a] ? keyLabel(keys[a]) : "없음"}</button></li>)}</ul>
      <button className="btn mt-4" onClick={() => { setPrefs({ keys: {} }); setMsg("처음 값으로 돌렸습니다."); }}>처음 값으로</button></div>
  );
}

export function Trash() {
  const p = useGet<Piece[]>("/pieces?trashed=1"), s = useGet<Score[]>("/scores?trashed=1"), d = useGet<Doc[]>("/docs?trashed=1"), r = useGet<Recording[]>("/recordings?trashed=1"), [ask, setAsk] = useState<{ kind: string; id: string; name: string } | null>(null), [err, setErr] = useState("");
  const lists = [p, s, d, r], error = lists.find((x) => x.error)?.error, docName: Record<string, string> = { jeonggan: "정간보", jangdan: "장단", scale: "음계", routine: "루틴", preset: "연습 설정" };
  const rows = [...(p.data ?? []).map((x) => ({ kind: "piece", path: "pieces", id: x.id, name: x.title, what: "곡", at: x.trashed_at })), ...(s.data ?? []).filter((x) => x.trashed_at).map((x) => ({ kind: "score", path: "scores", id: x.id, name: `${x.piece_title} ${x.title}`, what: "악보", at: x.trashed_at })), ...(d.data ?? []).map((x) => ({ kind: "doc", path: "docs", id: x.id, name: x.name, what: docName[x.kind] ?? "설정", at: x.trashed_at })), ...(r.data ?? []).map((x) => ({ kind: "recording", path: "recordings", id: x.id, name: x.title || "녹음", what: "녹음", at: x.trashed_at }))].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const run = async (fn: () => Promise<unknown>) => { setErr(""); try { await fn(); lists.forEach((x) => x.reload()); } catch (e) { setErr((e as Error).message); } };
  if (error) return <Failed message={error} retry={() => lists.forEach((x) => x.reload())} />;
  if (lists.some((x) => !x.data)) return <Loading />;
  return (
    <div>{err && <Failed message={err} />}{!rows.length && <p className="py-10 text-center text-muted">휴지통이 비어 있습니다.</p>}
      <ul>{rows.map((x) => <li key={x.kind + x.id} className="flex flex-wrap items-center gap-2 border-b border-line py-3"><span className="badge">{x.what}</span><span className="min-w-0 flex-1">{x.name}<span className="block text-sm text-muted">{x.at && when(x.at)}에 버림</span></span><button className="btn btn-small" onClick={() => void run(() => api("POST", `/${x.path}/${x.id}/restore`))}>되살리기</button><button className="btn btn-small text-loop" onClick={() => setAsk(x)}>완전히 지우기</button></li>)}</ul>
      {ask && <Confirm text={`"${ask.name}"을(를) 완전히 지울까요? 원본 파일까지 지워지고 되살릴 수 없습니다.`} yes="완전히 지우기" onYes={() => void run(() => api("DELETE", `/trash/${ask.kind}/${ask.id}`))} onClose={() => setAsk(null)} />}</div>
  );
}

export function ConverterSettings() {
  const st = useGet<{ enabled: boolean; online: boolean; last_seen: number; queued: number; running: number }>("/conversions/status"), jobs = useGet<Job[]>("/conversions"), t = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => { t.current = setInterval(() => { if (document.visibilityState === "visible") { st.reload(); jobs.reload(); } }, 5000); return () => clearInterval(t.current); }, []);
  if (st.error) return <Failed message={st.error} retry={st.reload} />;
  if (!st.data) return <Loading />;
  return (
    <div className="grid max-w-2xl gap-4"><p className="flex items-center gap-2"><span className={`badge ${st.data.online ? "badge-good" : "badge-warn"}`}>{!st.data.enabled ? "켜지 않음" : st.data.online ? "동작 중" : "쉬는 중"}</span>{st.data.enabled ? `기다리는 악보 ${st.data.queued}개, 바꾸는 중 ${st.data.running}개` : "서버에 변환기를 켜지 않았습니다."}</p>
      <p className="text-muted">악보 그림을 읽어 연주할 수 있는 악보로 바꿉니다. 이 서버 안에서만 처리하고 밖으로 보내지 않습니다. 한 번에 하나씩 바꾸며, 결과는 원본과 나란히 놓고 확인한 뒤 써야 합니다. 변환기가 쉬는 동안 맡긴 악보는 다시 켜지면 이어서 바꿉니다.</p>
      <ul>{jobs.data?.map((j) => <li key={j.id} className="border-b border-line py-2"><a className="font-semibold hover:text-blue-dark" href={`/edit/${j.score_id}`}>{when(j.created_at)}</a> <span className="text-sm text-muted">{[jobText[j.state], j.message].filter(Boolean).join(" · ")}</span></li>)}</ul></div>
  );
}
