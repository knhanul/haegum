import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { micText, useMic } from "../audio/mic";
import { downloadBlob, dropPending, pendingTakes, saveTake, TakeRecorder, type Pending } from "../audio/recorder";
import { Chips, Confirm, Failed, Icon, Loading, Page, useTitle } from "../components/ui";
import { useGet, uuid } from "../lib/api";
import { clock, when } from "../lib/format";
import { useWakeLock } from "../lib/keys";
import { usePhone } from "../lib/phone";
import type { Piece, Recording } from "../lib/types";
import type { Mark } from "../practice/align";
import { lastUrl } from "../practice/last";

/** 악보 없이 바로 남기는 녹음과, 그동안 남긴 녹음 */
export default function RecordPage() {
  useTitle("녹음");
  const phone = usePhone(), list = useGet<Recording[]>("/recordings"), pieces = useGet<Piece[]>("/pieces"), [piece, setPiece] = useState(""), [kind, setKind] = useState<"audio" | "video">("audio"), [only, setOnly] = useState("");
  const [left, setLeft] = useState<Pending[]>([]), [drop, setDrop] = useState(""), [busy, setBusy] = useState(""), [err, setErr] = useState("");
  const load = useCallback(() => { void pendingTakes().then(setLeft); }, []); useEffect(load, [load]);
  const again = async (p: Pending) => { setBusy(p.id); setErr(""); try { await saveTake(p.id, p.blob, p.info); list.reload(); } catch (e) { setErr((e as Error).message); } setBusy(""); load(); };
  const recent = useMemo(() => [...(pieces.data ?? [])].filter((p) => p.state.last).sort((a, b) => b.state.last!.at - a.state.last!.at).slice(0, 8), [pieces.data]);
  const pick = pieces.data?.find((p) => p.id === piece), names = useMemo(() => [...new Map((list.data ?? []).filter((r) => r.piece_id).map((r) => [r.piece_id!, r.piece_title ?? ""]))], [list.data]);
  const shown = (list.data ?? []).filter((r) => !only || r.piece_id === only), days = new Map<string, Recording[]>();
  for (const r of shown) { const d = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" }).format(r.created_at); days.set(d, [...(days.get(d) ?? []), r]); }
  const saved = () => { list.reload(); load(); };
  const booth = (
    <div className="grid gap-4">
      <Chips label="무엇을 남길까요" options={[["audio", "소리"], ["video", "영상과 소리"]]} value={kind} onChange={setKind} />
      <Booth key={kind} video={kind === "video"} title={pick?.title ?? ""} piece={piece || null} onSaved={saved} />
      <label className="grid gap-1 text-sm">어느 곡인가요?<select className="field" value={piece} onChange={(e) => setPiece(e.target.value)}><option value="">곡 없이</option>{recent.length > 0 && <optgroup label="최근 연습">{recent.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</optgroup>}<optgroup label="모든 곡">{pieces.data?.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</optgroup></select></label>
      {pick?.state.last ? <Link className="btn" to={lastUrl(pick)}>반주를 들으며 녹음하기</Link> : <p className="text-sm text-muted">반주나 메트로놈에 맞춰 녹음하려면 악보를 열고 녹음 단추를 누르세요. 반주와 내 소리를 따로 저장해 나중에 크기를 바꿀 수 있습니다.</p>}
    </div>
  );
  const shelf = <>
    {left.length > 0 && <section className="mb-5 rounded-lg border border-loop p-3"><h2 className="text-base">아직 올리지 못한 녹음 {left.length}개</h2><p className="text-sm text-muted">이 기기에만 있습니다.</p>{err && <Failed message={err} />}<ul>{left.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-2 border-t border-line py-2"><span className="min-w-40 flex-1">{p.info.title || "녹음"} <span className="text-sm text-muted">{when(p.info.created_at)}</span></span><button className="btn btn-small btn-primary" disabled={busy === p.id} onClick={() => void again(p)}>{busy === p.id ? "올리는 중" : "올리기"}</button><button className="btn btn-small" onClick={() => downloadBlob(p.blob, `${p.info.title || "녹음"}.${p.blob.type.includes("mp4") ? "mp4" : "webm"}`)}>파일로 받기</button><button className="btn btn-small" onClick={() => setDrop(p.id)}>지우기</button></li>)}</ul></section>}
    {names.length > 1 && <Chips strip label="곡으로 거르기" options={[["", "모두"], ...names.map(([k, n]) => [k, n] as const)]} value={only} onChange={setOnly} />}
    {list.error ? <Failed message={list.error} retry={list.reload} /> : !list.data ? <Loading /> : !shown.length ? <p className="py-10 text-center text-muted">저장한 녹음이 없습니다.</p> : [...days].map(([d, l]) => <section key={d} className="mt-4"><h2 className="mb-1 text-sm text-muted">{d}</h2><ul className="border-t border-line">{l.map((r) => <li key={r.id}><Link className="flex min-h-14 items-center gap-3 border-b border-line py-2 hover:bg-tint" to={`/recordings/${r.id}`}><span className="grid size-9 flex-none place-items-center rounded-full bg-tint text-blue-dark"><Icon name={r.mime.startsWith("video/") ? "video" : "play"} size={18} /></span><span className="min-w-0 flex-1"><b className="block truncate">{r.piece_title ?? r.title}</b><span className="block truncate text-sm text-muted">{[r.range.label, r.bpm && `${Math.round(r.bpm)}BPM`, Object.keys(r.edit ?? {}).length > 0 && "다듬음"].filter(Boolean).join(", ") || r.title}</span></span><span className="text-sm tabular-nums">{clock(r.duration_ms)}</span></Link></li>)}</ul></section>)}
    {drop && <Confirm text="이 기기에 있는 녹음을 지울까요? 서버에 올리지 않아 되살릴 수 없습니다." yes="지우기" onYes={() => void dropPending(drop).then(load)} onClose={() => setDrop("")} />}
  </>;
  if (phone) return <Page title="녹음">{booth}<div className="mt-7">{shelf}</div></Page>;
  return <main className="desk"><header className="desk-bar"><h1>녹음</h1></header><div className="desk-panes" style={{ "--left": "380px" } as React.CSSProperties}><aside className="pane pane-left p-5">{booth}</aside><section className="pane pane-main p-5">{shelf}</section></div></main>;
}

/** 악보와 함께 울릴 때 어디를 켰는지. 연결한 PC 의 재생 위치를 녹화 시각과 짝지은 것이다 */
export interface Guide { score_id: string | null; range: { from?: number; to?: number; label?: string }; bpm: number; marks: () => Mark[]; begin: () => void }
export function Booth({ video, title, piece, guide, onSaved }: { video: boolean; title: string; piece: string | null; guide?: Guide; onSaved: () => void }) {
  const [face, setFace] = useState<"user" | "environment">("user");
  const mic = useMic(), rec = useRef(new TakeRecorder()), cam = useRef<{ stream: MediaStream; rec: MediaRecorder; parts: Blob[]; at: number } | null>(null), view = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"idle" | "on" | "saving">("idle"), [ms, setMs] = useState(0), [err, setErr] = useState(""), [done, setDone] = useState<Recording | null>(null), start = useRef(0);
  useWakeLock(state === "on");
  useEffect(() => { if (state !== "on") return; const t = setInterval(() => setMs(performance.now() - start.current), 200); return () => clearInterval(t); }, [state]);
  const save = async (blob: Blob, dur: number) => { setState("saving"); try { setDone(await saveTake(uuid(), blob, { piece_id: piece, score_id: guide?.score_id ?? null, title: title || (video ? "연주 영상" : "연주 녹음"), range: guide ? { ...guide.range, marks: guide.marks() } : {}, bpm: guide?.bpm || null, duration_ms: Math.round(dur), offset_ms: Math.round((guide?.marks()[0]?.[0] ?? 0) * 1000), created_at: Date.now() - Math.round(dur) })); } catch (e) { setErr(`${(e as Error).message} 녹음은 이 기기에 남아 있습니다.`); } onSaved(); setState("idle"); };
  const stop = useCallback(async () => {
    const c = cam.current;
    if (c) { cam.current = null; const end = new Promise((ok) => { c.rec.onstop = ok; }); if (c.rec.state !== "inactive") { c.rec.stop(); await end; } c.stream.getTracks().forEach((t) => t.stop()); if (view.current) view.current.srcObject = null; await save(new Blob(c.parts, { type: c.rec.mimeType.split(";")[0] }), performance.now() - c.at); return; }
    const t = await rec.current.stop(); mic.off(); if (t) await save(t.blob, t.ms); else setState("idle");
  }, [title, piece, guide]);
  const last = useRef(stop); last.current = stop;
  useEffect(() => () => { if (cam.current || rec.current.active) void last.current(); }, []);
  const go = async () => {
    setErr(""); setDone(null); setMs(0);
    if (!video) { if (!(await mic.on())) return; if (!rec.current.start()) return setErr("이 브라우저에서는 녹음할 수 없습니다."); start.current = performance.now(); setState("on"); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: face, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const type = ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find((k) => MediaRecorder.isTypeSupported(k));
      if (!type) { stream.getTracks().forEach((t) => t.stop()); return setErr("이 브라우저에서는 영상을 녹화할 수 없습니다."); }
      const r = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1_800_000, audioBitsPerSecond: 128_000 }), parts: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      if (view.current) view.current.srcObject = stream;
      r.start(1000); start.current = performance.now(); guide?.begin(); cam.current = { stream, rec: r, parts, at: start.current }; setState("on");
    } catch (e) { setErr((e as Error).name === "NotAllowedError" ? "카메라와 마이크 사용이 막혀 있습니다. 주소창 왼쪽의 사이트 설정에서 허용해 주세요." : "카메라를 찾지 못했습니다."); }
  };
  return (
    <div className="grid gap-3">
      {video && <video ref={view} autoPlay muted playsInline className={`aspect-video w-full rounded-lg bg-black object-cover ${face === "user" ? "-scale-x-100" : ""}`} aria-label="카메라 미리보기" />}
      {video && state === "idle" && <Chips label="카메라" options={[["user", "앞 카메라"], ["environment", "뒤 카메라"]]} value={face} onChange={setFace} />}
      <button className={`flex min-h-24 items-center justify-center gap-4 rounded-lg text-xl font-bold text-white ${state === "on" ? "bg-solid" : "bg-[#b5391f]"} disabled:opacity-60`} disabled={state === "saving"} onClick={() => void (state === "on" ? stop() : go())}>
        <Icon name={state === "on" ? "stop" : "rec"} size={30} fill />{state === "saving" ? "저장하는 중" : state === "on" ? <span>멈추고 저장 <span className="tabular-nums">{clock(ms)}</span></span> : video ? "녹화 시작" : "녹음 시작"}
      </button>
      {micText[mic.state] && <p className="text-sm text-loop" role="alert">{micText[mic.state]}</p>}{err && <p className="text-sm text-loop" role="alert">{err}</p>}
      {done && <p className="flex items-center justify-between rounded-lg bg-good-soft px-3 py-2 text-good" role="status">저장했습니다.<Link className="font-semibold underline" to={`/recordings/${done.id}`}>들어 보기</Link></p>}
    </div>
  );
}
