import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { micText, useMic } from "../audio/mic";
import { saveTake, TakeRecorder } from "../audio/recorder";
import { uuid } from "../lib/api";
import { applyView } from "../lib/image";
import { useKeys, useWakeLock } from "../lib/keys";
import { usePrefs } from "../lib/prefs";
import type { PieceDetail, Score, ScoreFile } from "../lib/types";
import { jangdanPhases, jangdans } from "../music/jangdan";
import { noteName } from "../music/names";
import { accentsFor, defaultMetronome, metronomePhases, type Metronome } from "../practice/basics";
import { useLog } from "../practice/log";
import { useMarks } from "../practice/use-marks";
import { useTransport } from "../practice/use-transport";
import { Fingerboard } from "./fingerboard";
import { closePdf, PdfView } from "./pdf-view";
import { PitchMeter } from "./pitch-meter";
import { BenchPanel, Pill } from "./tool";
import { usePhone } from "../lib/phone";
import { Chips, Failed, Icon, Loading, Stepper, useTitle } from "./ui";
import { clock } from "../lib/format";

const editions: Record<string, string> = { fingered: "운지 있음", plain: "기본 악보", guide: "설명", original: "원본", performance: "연주용" };
export const editionName = (e: string) => editions[e] ?? e;

/** 사진 악보 한 장. 저장해 둔 회전과 자르기를 적용해 보여 준다 */
export function ImagePage({ file, zoom, overlay, onPoint }: { file: ScoreFile; zoom: number; overlay?: ReactNode; onPoint?: (x: number, y: number) => void }) {
  const holder = useRef<HTMLDivElement>(null), [error, setError] = useState(""), [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    const img = new Image();
    img.onload = () => { if (!live) return; const c = applyView(img, img.naturalWidth, img.naturalHeight, file.view, 2400); c.style.width = "100%"; c.style.height = "auto"; holder.current?.replaceChildren(c); setBusy(false); };
    img.onerror = () => { if (live) { setError(file.state === "missing" ? "원본 파일을 찾을 수 없습니다. 악보실에서 파일을 다시 이어 주세요." : "사진을 열지 못했습니다."); setBusy(false); } };
    img.src = `/api/v1/files/${file.file_id}/content`;
    return () => { live = false; img.src = ""; };
  }, [file]);
  return <div className="h-full overflow-auto bg-desk">{busy && <div className="p-4"><Loading what="악보를 여는 중입니다" /></div>}{error && <div className="p-4"><Failed message={error} /></div>}<div className="relative mx-auto" style={{ width: `${zoom * 100}%` }} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onPoint?.((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}><div ref={holder} />{!busy && !error && overlay}</div></div>;
}

type Tab = "play" | "pitch" | "finger" | "lesson" | "memo";
/** 아직 연주용으로 바꾸지 않은 악보. 시간 정보가 없으므로 소리와 악보를 맞추지 않는다 */
export function PageSheet({ row, piece }: { row: Score; piece: PieceDetail }) {
  const phone = usePhone(), pf = usePrefs(), nav = useNavigate(), [params] = useSearchParams(), at = Number(params.get("page"));
  const first = row.start_page ?? 1, fileList = row.files, isPdf = row.format === "pdf" || row.format === "textbook", images = row.format === "image";
  const [page, setPage] = useState(at > 0 ? at : images ? 1 : first), [zoom, setZoom] = useState(1);
  const [tab, setTab] = useState<Tab>("play"), [panel, setPanel] = useState(() => innerWidth >= 900);
  const [m, setM] = useState<Metronome>(() => ({ ...defaultMetronome, bpm: piece.state.last?.score_id === row.id ? piece.state.last.bpm ?? 72 : 72 }));
  const [drum, setDrum] = useState(""), live = useRef(m);
  live.current = m;
  const st = useTransport(), [beat, setBeat] = useState(-1);
  const [recording, setRecording] = useState(false), [msg, setMsg] = useState(""), rec = useRef(new TakeRecorder()), [hz, setHz] = useState(0);
  const mic = useMic((f) => setHz(f.at(-1)?.hz ?? 0));
  const marks = useMarks(row.id, null), [memo, setMemo] = useState(""), [pin, setPin] = useState<{ x: number; y: number } | null>(null);
  const log = useLog({ activity: "piece", piece_id: piece.id, score_id: row.id, mode: "manual", range: { label: `${page}쪽` } }, st.state === "playing" || recording);
  useWakeLock(st.state === "playing" || recording);
  useTitle(`${piece.title} 연습`);
  useEffect(() => closePdf, []);
  useEffect(() => {
    if (st.state !== "playing") { setBeat(-1); return; }
    let id = requestAnimationFrame(function f() { const p = st.t.position(); if (p) setBeat(Math.floor((p.t / p.phase.dur) * ((p.phase.data as { beats?: number })?.beats ?? 4) + 1e-6)); id = requestAnimationFrame(f); });
    return () => cancelAnimationFrame(id);
  }, [st.state, st.t]);
  const j = jangdans.find((x) => x.id === drum);
  const play = () => { if (st.state === "playing") st.pause(); else if (st.state === "paused") void st.resume(); else void st.start(j ? jangdanPhases(j, () => ({ bpm: live.current.bpm, mute: "none", every: 0, random: 0, click: false, bars: 0, seed: 1 })) : metronomePhases(() => live.current)); };
  const total = images ? fileList.length : row.page_count ?? 9999;
  const go = (d: number) => setPage((p) => Math.min(total, Math.max(1, p + d)));
  const setBpm = (v: number) => setM((x) => ({ ...x, bpm: Math.min(300, Math.max(20, v)) }));
  const stopRec = async () => {
    const t = await rec.current.stop();
    setRecording(false);
    if (!t || t.ms < 700) return;
    try { await saveTake(uuid(), t.blob, { piece_id: piece.id, score_id: row.id, title: `${piece.title} ${page}쪽`, range: { label: `${page}쪽` }, bpm: m.bpm, duration_ms: t.ms, offset_ms: 0, created_at: Date.now() - t.ms }); setMsg("녹음을 저장했습니다. 연습일지에서 들을 수 있습니다."); }
    catch (e) { setMsg(`${(e as Error).message} 녹음은 이 기기에 남아 있습니다.`); }
  };
  const record = async () => { if (rec.current.active) return stopRec(); if (!mic.active && !(await mic.on())) return; if (rec.current.start()) { setRecording(true); setMsg(""); } else setMsg("이 브라우저에서는 녹음할 수 없습니다."); };
  useEffect(() => () => { if (rec.current.active) void stopRec(); }, []);
  useKeys(pf.keys, { play, stop: st.stop, prev: () => go(-1), next: () => go(1), slower: () => setBpm(m.bpm - 2), faster: () => setBpm(m.bpm + 2), record: () => void record() });
  const here = `/practice/${row.id}`, pins = marks.marks.filter((a) => a.kind === "memo" && a.anchor.page === page);
  const overlay = useMemo(() => <>{pins.filter((a) => a.anchor.x !== undefined).map((a) => <span key={a.id} className="absolute max-w-48 -translate-x-2 rounded bg-warn-soft px-2 py-0.5 text-sm font-semibold text-warn shadow" style={{ left: `${a.anchor.x! * 100}%`, top: `${a.anchor.y! * 100}%` }}>{a.data.v}</span>)}{pin && <span className="absolute size-4 -translate-1/2 rounded-full border-2 border-white bg-loop shadow" style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }} />}</>, [pins, pin]);
  const docId = row.document_id ?? (fileList[0] ? `file:${fileList[0].file_id}` : "");
  return (
    <div className="bench" data-panel={panel ? "open" : "closed"} data-playing={phone && st.state === "playing" ? "yes" : undefined}>
      <header className="bench-top">
        <button className="iconbtn text-xl" aria-label="돌아가기" onClick={() => nav(`/pieces/${piece.id}`)}>{phone ? <Icon name="back" /> : "←"}</button>
        <h1 className="min-w-0 flex-1 truncate text-base sm:text-lg">{piece.title} <span className="text-sm font-medium text-muted">{editionName(row.edition)}</span></h1>
        {row.notation === "jeonggan" ? <Link className="btn btn-small" to={`/arrange?piece=${piece.id}#jeonggan`}>정간보로 옮기기</Link> : row.format !== "midi" && <Link className="btn btn-small btn-primary" to={`/convert/${row.id}`}>연주용으로 변환</Link>}
        {!phone && <button className="iconbtn" aria-label="연습 도구" aria-pressed={panel} onClick={() => setPanel(!panel)}><Icon name="tools" /></button>}
      </header>
      {phone && <nav className="bench-chips strip" aria-label="연습 설정">
        <Pill name="빠르기" onClick={() => { setTab("play"); setPanel(true); }}>{String(m.bpm)}</Pill>
        <Pill name="소리" onClick={() => { setTab("play"); setPanel(true); }}>{j?.name ?? `메트로놈 ${m.beats}/${m.unit}`}</Pill>
        <button className="pill" onClick={() => { log.round(m.bpm); setMsg("한 번 끝까지 켠 것으로 적었습니다."); }}>한 번 마침</button>
      </nav>}
      <section className="bench-sheet" aria-label="악보">
        {isPdf && docId ? <PdfView documentId={docId} pageCount={row.document_id ? row.page_count : null} page={page} onPage={setPage} score={first} expanded={false} onExpand={() => setPanel(!panel)} overlay={overlay} onPoint={tab === "memo" && panel ? (x, y) => setPin({ x, y }) : undefined} />
          : images && fileList[page - 1] ? <div className="flex h-full flex-col"><div className="flex flex-none items-center justify-center gap-2 border-b border-line py-1"><button className="iconbtn" aria-label="이전 쪽" disabled={page <= 1} onClick={() => go(-1)}>‹</button><span className="tabular-nums">{page} / {fileList.length}</span><button className="iconbtn" aria-label="다음 쪽" disabled={page >= fileList.length} onClick={() => go(1)}>›</button><button className="iconbtn" aria-label="축소" onClick={() => setZoom(Math.max(0.4, zoom - 0.2))}>−</button><button className="iconbtn" aria-label="확대" onClick={() => setZoom(Math.min(4, zoom + 0.2))}>＋</button></div><div className="min-h-0 flex-1"><ImagePage key={fileList[page - 1].file_id} file={fileList[page - 1]} zoom={zoom} /></div></div>
            : <div className="p-4"><Failed message="열 수 있는 원본이 없습니다." /></div>}
        {(st.notice || msg) && <p className="absolute inset-x-3 bottom-3 z-10 mx-auto w-fit rounded-xl bg-warn-soft px-4 py-2 text-sm font-semibold text-warn" role="status">{st.notice || msg}</p>}
      </section>
      {panel && (
        <BenchPanel onClose={() => setPanel(false)}>
          <div className="flex flex-none border-b border-line px-1" role="tablist">{(([["play", "연주"], ["pitch", "음정"], ["finger", "운지"], ["lesson", "강의"], ["memo", "메모"]] as [Tab, string][]).filter(([k]) => k !== "finger" || !row.instrument || row.instrument === "haegum")).map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className="tab flex-1 px-1.5 text-sm" onClick={() => setTab(k)}>{n}</button>)}</div>
          <div className="bench-panel-body grid content-start gap-4" role="tabpanel">
            {tab === "play" && <>
              <p className="rounded-xl bg-tint px-3 py-2 text-sm">이 악보는 아직 음과 박의 정보가 없습니다. 메트로놈이나 장단에 맞춰 직접 보고 켭니다.</p>
              <Chips label="박자" options={[[4, "4/4"], [3, "3/4"], [2, "2/4"], [6, "6/8"]]} value={m.beats} onChange={(b) => setM({ ...m, beats: b, unit: b === 6 ? 8 : 4, accents: accentsFor(b, b === 6 ? 8 : 4) })} />
              <Stepper label="빠르기" value={m.bpm} min={20} max={300} unit="BPM" onChange={setBpm} />
              <Stepper label="예비 박" value={m.countIn} min={0} max={12} unit="박" onChange={(countIn) => setM({ ...m, countIn })} />
              <Chips label="장단" options={[["", "메트로놈"], ...jangdans.map((x) => [x.id, x.name] as const)]} value={drum} onChange={(v) => { st.stop(); setDrum(v); const x = jangdans.find((y) => y.id === v); if (x) setBpm(x.bpm); }} />
            </>}
            {tab === "pitch" && <><button className="btn" onClick={() => (mic.active ? mic.off() : void mic.on())}><Icon name="mic" size={18} />{mic.active ? "마이크 끄기" : "마이크 켜기"}</button>{micText[mic.state] && <p className="text-sm text-loop" role="alert">{micText[mic.state]}</p>}{mic.active && (() => { const midi = hz ? 69 + 12 * Math.log2(hz / pf.a4) : null, near = midi === null ? null : Math.round(midi); return <PitchMeter hz={hz} midi={near} cents={midi === null ? null : (midi - near!) * 100} tolerance={pf.tolerance} label={near === null ? "" : noteName(near)} />; })()}<p className="text-sm text-muted">변환하지 않은 악보에서는 가장 가까운 음과의 차이만 보여 줍니다.</p></>}
            {tab === "finger" && <Fingerboard setup={pf.setup} position={pf.setup.positions[0].id} style="yul" hwang={pf.hwang} />}
            {tab === "lesson" && <ul className="grid gap-2">{piece.links.map((l) => <li key={l.id}><Link className="block rounded-xl border border-line p-3 hover:border-blue" to={`/learn/${l.lesson_id}?${l.start_ms !== null ? `t=${l.start_ms}&` : ""}practice=${encodeURIComponent(here)}`}><b className="block">{l.label || l.lesson_title}</b><span className="text-sm text-muted">{l.course_title}{l.lesson_no ? ` ${l.lesson_no}강` : ""}{l.start_ms !== null && ` · ${clock(l.start_ms)}`}</span></Link></li>)}</ul>}
            {tab === "memo" && <>
              <p className="text-sm text-muted">{isPdf ? "악보에서 자리를 누르고 메모를 적으세요." : "이 쪽에 남길 메모를 적으세요."}</p>
              <textarea className="field" rows={2} aria-label="메모" value={memo} onChange={(e) => setMemo(e.target.value)} />
              <button className="btn btn-small" disabled={!memo.trim()} onClick={() => { marks.add("memo", { page, ...(pin ?? {}) }, memo.trim()); setMemo(""); setPin(null); }}>메모 남기기</button>
              <ul>{marks.marks.filter((a) => a.anchor.page).map((a) => <li key={a.id} className="flex items-center gap-2 border-b border-line py-1.5 text-sm"><button className="min-w-0 flex-1 text-left" onClick={() => setPage(a.anchor.page!)}>{a.anchor.page}쪽 {a.data.v}</button><button className="iconbtn text-muted" aria-label="메모 지우기" onClick={() => marks.remove(a.id)}>×</button></li>)}</ul>
            </>}
          </div>
        </BenchPanel>
      )}
      {phone ? <footer className="bench-bar phone-bar">
        {st.state === "idle" ? <button className="barbtn" onClick={() => go(-1)}><Icon name="prev" />앞 쪽</button> : <button className="barbtn" onClick={st.stop}><Icon name="stop" />멈춤</button>}
        <button className="barbtn rec" aria-pressed={recording} onClick={() => void record()}><Icon name="rec" fill={recording} />{recording ? "녹음 중" : "녹음"}</button>
        <button className="playbtn" aria-label={st.state === "playing" ? "일시정지" : "연습 시작"} onClick={play}><Icon name={st.state === "playing" ? "pause" : "play"} size={32} /></button>
        <button className="barbtn" onClick={() => go(1)}><Icon name="next" />다음 쪽</button>
        <button className="barbtn" aria-label="연습 도구" aria-pressed={panel} onClick={() => setPanel(!panel)}><Icon name="tools" />도구</button>
      </footer> : <footer className="bench-bar">
        <button className="barbtn" onClick={() => go(-1)}><Icon name="prev" />앞 쪽</button>
        <button className="playbtn" aria-label={st.state === "playing" ? "일시정지" : "연습 시작"} onClick={play}><Icon name={st.state === "playing" ? "pause" : "play"} size={30} /></button>
        <button className="barbtn" onClick={() => go(1)}><Icon name="next" />다음 쪽</button>
        <span className="flex items-center gap-1 rounded-xl bg-tint px-1" role="group" aria-label="연습 속도"><button className="step border-0 bg-transparent" aria-label="느리게" onClick={() => setBpm(m.bpm - 2)}>−</button><span className="w-10 text-center font-bold tabular-nums">{m.bpm}</span><button className="step border-0 bg-transparent" aria-label="빠르게" onClick={() => setBpm(m.bpm + 2)}>＋</button></span>
        <button className="barbtn rec" aria-pressed={recording} onClick={() => void record()}><Icon name="rec" fill={recording} />{recording ? "녹음 중" : "녹음"}</button>
        <button className="barbtn" onClick={() => { log.round(m.bpm); setMsg("한 번 끝까지 켠 것으로 적었습니다."); }}>한 번<br />마침</button>
        {!drum && st.state === "playing" && <span className="hidden gap-1.5 sm:flex" aria-hidden="true">{Array.from({ length: m.beats }, (_, i) => <i key={i} className={`size-3 rounded-full ${i === beat ? (i ? "bg-blue" : "bg-loop") : "bg-line"}`} />)}</span>}
      </footer>}
    </div>
  );
}
