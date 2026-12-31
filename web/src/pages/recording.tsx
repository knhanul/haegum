import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { leaveStage, now, out, takeStage, wake } from "../audio/engine";
import { TakeEditor } from "../components/take-edit";
import { Chips, Failed, Icon, Loading, Page, Stepper } from "../components/ui";
import { api, getBlob, useGet } from "../lib/api";
import { clock, when } from "../lib/format";
import { usePrefs } from "../lib/prefs";
import type { Lesson, Link as LessonLink, PieceDetail, Recording } from "../lib/types";
import { noteName } from "../music/names";
import { median, smooth, vibrato } from "../pitch/analyze";
import type { Frame } from "../pitch/yin";
import { laps, samePlace, type Lap, type Mark } from "../practice/align";
import { useLog } from "../practice/log";

/** 받은 녹음을 풀어 둔다. 원본은 서버에 그대로 있다 */
async function decode(r: Recording): Promise<AudioBuffer> {
  const blob = await getBlob(`/files/${r.file_id}/content`).catch(() => { throw new Error("녹음을 불러오지 못했습니다. 개인 파일 저장소 연결을 확인해 주세요."); });
  const bytes = await blob.arrayBuffer(), c = new OfflineAudioContext(1, 1, 44100);
  return c.decodeAudioData(bytes).catch(() => { throw new Error("이 브라우저에서 열 수 없는 녹음 형식입니다. 파일로 받아 들어 주세요."); });
}
/** 고른 구간의 음정만 따로 도는 작업자에서 잰다 */
function pitchOf(x: Float32Array, rate: number, from: number): Promise<Frame[]> {
  return new Promise((ok) => {
    const w = new Worker(new URL("../pitch/worker.ts", import.meta.url), { type: "module" }), t = setTimeout(() => { w.terminate(); ok([]); }, 60_000);
    w.onmessage = (e: MessageEvent<Frame[]>) => { clearTimeout(t); w.terminate(); ok(smooth(e.data)); };
    w.postMessage({ rate }); w.postMessage({ t: from, x });
  });
}
const cut = (b: AudioBuffer, from: number, len: number) => b.getChannelData(0).slice(Math.max(0, Math.floor(from * b.sampleRate)), Math.floor((from + len) * b.sampleRate));

export default function RecordingPage() {
  const { id = "" } = useParams(), r = useGet<Recording>(`/recordings/${id}`);
  if (r.error) return <Page title="녹음"><Failed message={r.error} retry={r.reload} /></Page>;
  return r.data ? <Compare key={r.data.id} rec={r.data} set={r.set} /> : <Page title="녹음"><Loading /></Page>;
}

type Side = "a" | "b";
function Compare({ rec, set }: { rec: Recording; set: (r: Recording) => void }) {
  const go = useNavigate(), pf = usePrefs(), others = useGet<Recording[]>(rec.piece_id ? `/recordings?piece_id=${rec.piece_id}` : "/recordings"), piece = useGet<PieceDetail>(rec.piece_id ? `/pieces/${rec.piece_id}` : null);
  const [buf, setBuf] = useState<AudioBuffer | null>(null), [err, setErr] = useState(""), [against, setAgainst] = useState<"none" | "take" | "lesson">("none"), [otherId, setOtherId] = useState(""), [other, setOther] = useState<AudioBuffer | null>(null);
  const la = useMemo(() => laps(rec.range.marks as Mark[], buf?.duration ?? rec.duration_ms / 1000), [rec, buf]);
  const [startA, setStartA] = useState(() => Math.max(0, (rec.range.marks?.[0]?.[0] ?? 0))), [len, setLen] = useState(() => Math.min(12, Math.max(1, rec.duration_ms / 1000))), [startB, setStartB] = useState(0), [ratio, setRatio] = useState(1), [zoomY, setZoomY] = useState(1);
  const [fa, setFa] = useState<Frame[]>([]), [fb, setFb] = useState<Frame[]>([]), [playing, setPlaying] = useState<Side | null>(null), [loop, setLoop] = useState<"one" | "swap" | "off">("off"), [pos, setPos] = useState(0), [name, setName] = useState(rec.title), [note, setNote] = useState(rec.note);
  const [lesson, setLesson] = useState<{ id: string; video: string; title: string } | null>(null), video = useRef<HTMLVideoElement>(null), vnode = useRef<MediaElementAudioSourceNode | null>(null), stopNow = useRef<(() => void) | null>(null), key = useRef({});
  const take = others.data?.find((x) => x.id === otherId), lb = useMemo(() => (take ? laps(take.range.marks as Mark[], other?.duration ?? take.duration_ms / 1000) : []), [take, other]);
  const log = useLog({ activity: "recording", piece_id: rec.piece_id }, playing !== null);
  void log;
  useEffect(() => { decode(rec).then(setBuf, (e: Error) => setErr(e.message)); }, [rec.file_id]);
  useEffect(() => { setOther(null); setFb([]); if (take) decode(take).then(setOther, (e: Error) => setErr(e.message)); }, [take?.file_id]);
  useEffect(() => { if (!buf) return; let live = true; const t = setTimeout(() => void pitchOf(cut(buf, startA, len), buf.sampleRate, 0).then((f) => { if (live) setFa(f); }), 250); return () => { live = false; clearTimeout(t); }; }, [buf, startA, len]);
  const lenB = len / ratio;
  useEffect(() => { if (against !== "take" || !other) return; let live = true; const t = setTimeout(() => void pitchOf(cut(other, startB, lenB), other.sampleRate, 0).then((f) => { if (live) setFb(f); }), 250); return () => { live = false; clearTimeout(t); }; }, [against, other, startB, lenB]);
  // 같은 악보 자리로 맞춘다
  const snap = useCallback((from: number, list: Lap[]) => { const a = la.findLast((l) => l.rec <= from + 0.05) ?? la[0]; const x = a && samePlace(a, Math.max(from, a.rec), list, la.indexOf(a)); if (a && x !== null && x !== undefined) { setStartB(Math.max(0, x)); setRatio((list.findLast((l) => l.rec <= x + 0.05) ?? list[0]).rate / a.rate); return true; } setRatio(1); return false; }, [la]);
  const [matched, setMatched] = useState(false);
  useEffect(() => { if (against === "take" && lb.length) setMatched(snap(startA, lb)); }, [against, lb]);

  const stop = useCallback(() => { stopNow.current?.(); stopNow.current = null; setPlaying(null); leaveStage(key.current); }, []);
  useEffect(() => stop, [stop]);
  const state = useRef({ loop, startA, startB, len, ratio, against, buf, other, lesson }); state.current = { loop, startA, startB, len, ratio, against, buf, other, lesson };
  /** at 은 구간 안의 위치(내 녹음 기준 초) */
  const play = useCallback(async (side: Side, at = 0): Promise<void> => {
    try { await wake(); } catch (e) { setErr((e as Error).message); return; }
    stopNow.current?.(); stopNow.current = null; takeStage(key.current, stop);
    const s = state.current, dur = (side === "a" ? s.len : s.len / s.ratio), k = side === "a" ? 1 : s.ratio;
    let raf = 0, over = false;
    const ended = () => { if (over) return; over = true; cancelAnimationFrame(raf); stopNow.current?.(); stopNow.current = null; const l = state.current.loop; if (l === "off") return stop(); setTimeout(() => void play(l === "swap" && state.current.against !== "none" ? (side === "a" ? "b" : "a") : side), 250); };
    if (side === "b" && s.against === "lesson") {
      const v = video.current; if (!v) return;
      if (!vnode.current) { const c = await wake(); vnode.current = c.createMediaElementSource(v); vnode.current.connect(out("rec")); await c.audioWorklet.addModule("/worklets/capture.js"); }
      const c = await wake(), cap = new AudioWorkletNode(c, "capture", { numberOfOutputs: 0 }), w = new Worker(new URL("../pitch/worker.ts", import.meta.url), { type: "module" }), got: Frame[] = [];
      w.postMessage({ rate: c.sampleRate });
      // 강의 소리는 파일로 남기지 않고 음정 값만 뽑는다
      cap.port.onmessage = (e: MessageEvent<{ t: number; x: Float32Array }>) => w.postMessage(e.data, [e.data.x.buffer]);
      w.onmessage = (e: MessageEvent<Frame[]>) => got.push(...e.data.map((f) => ({ ...f, t: f.t - zero })));
      v.currentTime = s.startB + at / k; v.playbackRate = 1;
      let zero = 0;
      try { await new Promise<void>((ok, no) => { if (v.readyState >= 3 && !v.seeking) return ok(); v.oncanplay = () => ok(); v.onerror = () => no(new Error("강의 영상을 불러오지 못했습니다.")); }); await v.play(); } catch (e) { cap.port.close(); w.terminate(); setErr((e as Error).message); return stop(); }
      zero = now() - (v.currentTime - s.startB);
      vnode.current.connect(cap);
      stopNow.current = () => { over = true; cancelAnimationFrame(raf); v.pause(); try { vnode.current?.disconnect(cap); } catch { /* 이미 끊김 */ } cap.port.close(); setTimeout(() => { w.terminate(); if (got.length > 50 && at === 0) setFb(smooth(got.filter((f) => f.t >= 0 && f.t <= dur))); }, 150); };
      setPlaying("b");
      const f = () => { const t = v.currentTime - state.current.startB; setPos(t * k); if (t >= dur || v.ended) { over = false; return ended(); } raf = requestAnimationFrame(f); };
      raf = requestAnimationFrame(f);
      return;
    }
    const b = side === "a" ? s.buf : s.other; if (!b) return;
    const src = new AudioBufferSourceNode(await wake(), { buffer: b }), from = (side === "a" ? s.startA : s.startB) + at / k, t0 = now() + 0.03;
    src.connect(out("rec")); src.start(t0, Math.min(from, b.duration), Math.max(0.05, dur - at / k));
    src.onended = ended;
    stopNow.current = () => { over = true; cancelAnimationFrame(raf); src.onended = null; try { src.stop(); } catch { /* 시작 전 */ } src.disconnect(); };
    setPlaying(side);
    const f = () => { setPos(Math.max(0, at + (now() - t0) * k)); raf = requestAnimationFrame(f); };
    raf = requestAnimationFrame(f);
  }, [stop]);
  const patch = async (p: Partial<Recording>) => { try { set(await api<Recording>("PATCH", `/recordings/${rec.id}`, p)); } catch (e) { setErr((e as Error).message); } };
  const dur = buf?.duration ?? rec.duration_ms / 1000, ready = against === "take" ? !!other : against === "lesson" && !!lesson, bName = against === "lesson" ? "강사" : "다른 녹음";
  return (
    <Page title={rec.title || rec.piece_title || "녹음"} actions={<span className="flex gap-2">{rec.score_id && <Link className="btn" to={`/practice/${rec.score_id}${rec.range.from !== undefined ? `?from=${rec.range.from}&to=${rec.range.to}` : ""}`}>이 구간 연습</Link>}<a className="btn" href={`/api/v1/files/${rec.file_id}/content`} download={`${rec.title || "녹음"}.${rec.mime === "video/mp4" ? "mp4" : rec.mime.includes("mp4") ? "m4a" : rec.mime.includes("ogg") ? "ogg" : "webm"}`}>파일로 받기</a></span>}>
      <p className="text-muted">{[when(rec.created_at), clock(rec.duration_ms), rec.range.label, rec.bpm && `${Math.round(rec.bpm)}BPM`].filter(Boolean).join(" · ")}</p>
      {err && <div className="mt-3"><Failed message={err} /></div>}
      {rec.mime.startsWith("video/") && <video className="mt-4 max-h-[56dvh] w-full rounded-lg bg-black" controls playsInline src={`/api/v1/files/${rec.file_id}/content`} aria-label="녹화한 영상" />}
      {buf && <div className="mt-4"><TakeEditor rec={rec} buf={buf} set={set} /></div>}
      <section className="card mt-4 grid gap-4">
        <Chips label="견줄 소리" options={[["none", "내 녹음만"], ["take", "다른 녹음과 비교"], ["lesson", "강사 영상과 비교"]]} value={against} onChange={(v) => { stop(); setAgainst(v); setFb([]); setMatched(false); setRatio(1); }} />
        {against === "take" && <label className="grid gap-1 text-sm">다른 녹음<select className="field text-base" value={otherId} onChange={(e) => { stop(); setOtherId(e.target.value); setStartB(0); }}><option value="">고르세요</option>{others.data?.filter((x) => x.id !== rec.id).map((x) => <option key={x.id} value={x.id}>{when(x.created_at)} {x.range.label ?? ""} {x.bpm ? `${Math.round(x.bpm)}BPM` : ""} {x.title}</option>)}</select></label>}
        {against === "take" && take && <p className="text-sm text-muted" role="status">{matched ? "악보의 같은 자리에 맞췄습니다." : "두 녹음에 같은 악보 자리가 없어 아래에서 직접 맞춰야 합니다."}</p>}
        {against === "lesson" && <PickLesson links={piece.data?.links ?? []} onPick={(l, a, z) => { stop(); setFb([]); setLesson(l); setStartB(a); if (z > a) setLen(Math.min(60, z - a)); setRatio(1); }} />}
        {against === "lesson" && lesson && <><video ref={video} key={lesson.video} src={`/api/v1/videos/${lesson.video}/stream#t=${startB}`} preload="metadata" playsInline className="aspect-video w-full max-w-md rounded-xl bg-solid" aria-label={lesson.title} /><p className="text-sm text-muted">강사 음정은 이 구간을 한 번 들으면 아래에 나타납니다. 영상은 복사하거나 저장하지 않습니다.</p></>}
        <Curves a={fa} b={fb} len={len} ratio={ratio} pos={playing ? pos : null} zoom={zoomY} a4={pf.a4} bName={bName} onSeek={(t) => void play(playing ?? "a", t)} />
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-primary min-h-[52px]" disabled={!buf} onClick={() => (playing === "a" ? stop() : void play("a"))}><Icon name={playing === "a" ? "stop" : "play"} />내 녹음</button>
          {against !== "none" && <button className="btn min-h-[52px]" disabled={!ready} onClick={() => (playing === "b" ? stop() : void play("b"))}><Icon name={playing === "b" ? "stop" : "play"} />{bName}</button>}
          {against !== "none" && playing && ready && <button className="btn min-h-[52px]" onClick={() => void play(playing === "a" ? "b" : "a", pos)}>같은 자리에서 바꿔 듣기</button>}
          <Chips label="되풀이" options={[["off", "한 번"], ["one", "되풀이"], ...(against !== "none" ? [["swap", "번갈아"] as const] : [])] as [typeof loop, string][]} value={loop} onChange={setLoop} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">듣는 구간 시작<input type="range" min={0} max={Math.max(0, dur - 0.5)} step={0.1} value={startA} className="h-10 accent-blue" onChange={(e) => { const v = Number(e.target.value); setStartA(v); if (against === "take" && lb.length) setMatched(snap(v, lb)); }} aria-valuetext={clock(startA * 1000)} /></label>
          <Stepper label="구간 길이" value={Math.round(len * 10) / 10} min={1} max={60} unit="초" onChange={setLen} />
          {against !== "none" && <Stepper label={`${bName} 시작 맞추기`} value={Math.round(startB * 100) / 100} min={0} max={20000} step={0.05} unit="초" onChange={(v) => { setStartB(v); setMatched(false); }} />}
          <Stepper label="높이 확대" value={zoomY} min={1} max={8} unit="배" onChange={setZoomY} />
        </div>
        {la.length > 1 && <div><p className="mb-1 text-sm">회차</p><Chips label="회차" options={la.map((_, i) => [i, `${i + 1}`] as const)} value={la.findLastIndex((l) => l.rec <= startA + 0.05)} onChange={(i) => { setStartA(la[i].rec); setLen(Math.min(60, la[i].end - la[i].rec)); if (against === "take" && lb.length) setMatched(snap(la[i].rec, lb)); }} /></div>}
        <Facts a={fa} b={against === "none" ? [] : fb} a4={pf.a4} bName={bName} />
      </section>
      <section className="mt-6 grid max-w-xl gap-3">
        <label className="grid gap-1 text-sm">이름<input className="field text-base" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name !== rec.title) void patch({ title: name }); }} /></label>
        <label className="grid gap-1 text-sm">메모<textarea className="field text-base" rows={2} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => { if (note !== rec.note) void patch({ note }); }} /></label>
        <button className="btn justify-self-start text-loop" onClick={() => void api("DELETE", `/recordings/${rec.id}`).then(() => go("/journal?tab=recordings"), (e: Error) => setErr(e.message))}>휴지통으로</button>
      </section>
    </Page>
  );
}

function PickLesson({ links, onPick }: { links: LessonLink[]; onPick: (l: { id: string; video: string; title: string }, a: number, z: number) => void }) {
  const lessons = useGet<Lesson[]>("/progress"), [id, setId] = useState(links[0]?.lesson_id ?? ""), [a, setA] = useState(""), [z, setZ] = useState(""), [err, setErr] = useState("");
  const sec = (s: string) => (s.trim() ? s.split(":").reduce((n, x) => n * 60 + Number(x), 0) : 0), l = lessons.data?.find((x) => x.id === id);
  const use = (l: Lesson | undefined, x: number, y: number) => { if (!l?.video) return setErr("영상이 있는 강의를 골라 주세요."); if (Number.isNaN(x) || Number.isNaN(y)) return setErr("시각은 12:34 처럼 적어 주세요."); setErr(""); onPick({ id: l.id, video: l.video.id, title: l.title }, x, y); };
  const timed = links.filter((k) => k.start_ms !== null);
  return (
    <div className="grid gap-2 rounded-xl bg-tint p-3">
      {timed.length > 0 && <div className="flex flex-wrap gap-1.5">{timed.map((k) => <button key={k.id} className="chip chip-small bg-panel" onClick={() => { setId(k.lesson_id); setA(clock(k.start_ms!)); setZ(k.end_ms ? clock(k.end_ms) : ""); use(lessons.data?.find((x) => x.id === k.lesson_id), k.start_ms! / 1000, (k.end_ms ?? 0) / 1000); }}>{k.label || k.lesson_title} {clock(k.start_ms!)}</button>)}</div>}
      <div className="grid gap-2 sm:grid-cols-[1fr_6rem_6rem_auto]"><select className="field" aria-label="강의" value={id} onChange={(e) => setId(e.target.value)}><option value="">강의 고르기</option>{lessons.data?.map((x) => <option key={x.id} value={x.id}>{x.course_title} {x.lesson_no ? `${x.lesson_no}강 ` : ""}{x.title}</option>)}</select><input className="field" aria-label="강사 시작 시각" placeholder="12:34" value={a} onChange={(e) => setA(e.target.value)} /><input className="field" aria-label="강사 끝 시각" placeholder="12:50" value={z} onChange={(e) => setZ(e.target.value)} /><button className="btn" onClick={() => use(l, sec(a), sec(z))}>이 구간</button></div>
      {err && <p className="text-sm text-loop" role="alert">{err}</p>}
    </div>
  );
}

const st = (f: Frame, a4: number) => 69 + 12 * Math.log2(f.hz / a4);
function Curves({ a, b, len, ratio, pos, zoom, a4, bName, onSeek }: { a: Frame[]; b: Frame[]; len: number; ratio: number; pos: number | null; zoom: number; a4: number; bName: string; onSeek: (t: number) => void }) {
  const W = 1000, H = 300, all = [...a, ...b].filter((f) => f.hz).map((f) => st(f, a4)), mid = all.length ? median(all) : 69, span = Math.max(4, all.length ? Math.max(...all.map((v) => Math.abs(v - mid))) + 1 : 6) / zoom, y = (m: number) => H / 2 - ((m - mid) / span) * (H / 2), x = (t: number) => (t / len) * W;
  const path = (list: Frame[], k: number) => { let d = "", last = -9, lm = 0; for (const f of list) { if (!f.hz) { last = -9; continue; } const m = st(f, a4), t = f.t * k; d += `${t - last > 0.06 || Math.abs(m - lm) > 3 ? "M" : "L"}${x(t).toFixed(1)},${y(m).toFixed(1)}`; last = t; lm = m; } return d; };
  const step = span > 14 ? 12 : span > 7 ? 5 : 1, lines = Array.from({ length: 80 }, (_, i) => Math.round(mid) - 40 + i).filter((m) => m % step === 0 && y(m) > 6 && y(m) < H - 6);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-56 w-full cursor-pointer rounded-xl border border-line bg-panel sm:h-72" role="img" aria-label="음정 곡선" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onSeek(((e.clientX - r.left) / r.width) * len); }}>
        {lines.map((m) => <line key={m} x1={0} x2={W} y1={y(m)} y2={y(m)} stroke="#e3e8f0" vectorEffect="non-scaling-stroke" />)}
        <path d={path(b, ratio)} fill="none" stroke="#d9480f" strokeWidth="2.5" vectorEffect="non-scaling-stroke" data-testid="curve-b" /><path d={path(a, 1)} fill="none" stroke="#026ef8" strokeWidth="2.5" vectorEffect="non-scaling-stroke" data-testid="curve-a" />
        {pos !== null && <line x1={x(pos)} x2={x(pos)} y1={0} y2={H} stroke="#0d1b3d" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-4 text-sm text-muted"><span className="flex items-center gap-1.5"><i className="h-1 w-5 bg-blue" />내 녹음</span>{b.length > 0 && <span className="flex items-center gap-1.5"><i className="h-1 w-5 bg-loop" />{bName}</span>}<span>{lines.length > 0 && `가로줄: ${noteName(lines[0])}부터 ${noteName(lines.at(-1)!)}까지${step > 1 ? "" : " 반음 간격"}`}</span></figcaption>
    </figure>
  );
}
/** 점수를 매기지 않고 잰 값만 나란히 둔다 */
function Facts({ a, b, a4, bName }: { a: Frame[]; b: Frame[]; a4: number; bName: string }) {
  const f = (l: Frame[]) => { const v = l.filter((x) => x.hz && x.clarity > 0.8).map((x) => st(x, a4)); if (v.length < 30) return null; const s = [...v].sort((x, y) => x - y), q = (p: number) => s[Math.floor(p * (s.length - 1))], c = q(0.5), n = vibrato(l, a4); return { center: `${noteName(Math.round(c))} ${c - Math.round(c) >= 0 ? "+" : ""}${Math.round((c - Math.round(c)) * 100)}센트`, low: noteName(Math.round(q(0.03))), high: noteName(Math.round(q(0.97))), width: n ? `${n.width}센트` : "규칙적인 흔들림 없음", hz: n ? `1초에 ${n.hz}번` : "-" }; };
  const x = useMemo(() => f(a), [a, a4]), z = useMemo(() => f(b), [b, a4]);
  if (!x && !z) return <p className="text-sm text-muted">이 구간에서 또렷한 음을 찾지 못했습니다. 구간을 옮기거나 길이를 바꿔 보세요.</p>;
  return (
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr className="border-b border-line text-sm text-muted"><th className="py-2 font-medium">잰 값</th><th className="font-medium">내 녹음</th>{b.length > 0 && <th className="font-medium">{bName}</th>}</tr></thead><tbody>{([["center", "중심 음정"], ["width", "농현 폭"], ["hz", "농현 빠르기"], ["low", "가장 낮은 음"], ["high", "가장 높은 음"]] as const).map(([k, n]) => <tr key={k} className="border-b border-line"><td className="py-2 text-sm text-muted">{n}</td><td>{x?.[k] ?? "-"}</td>{b.length > 0 && <td>{z?.[k] ?? "-"}</td>}</tr>)}</tbody></table>
      <p className="mt-2 text-sm text-muted">농현 값은 한 음만 담기게 구간을 짧게 잡아야 정확합니다. 점수가 아니라 견주어 보기 위한 숫자입니다.</p></div>
  );
}
