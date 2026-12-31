import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { ImagePage } from "../components/page-sheet";
import { closePdf, PdfView } from "../components/pdf-view";
import { Sheet, type SheetHandle } from "../components/sheet";
import { Chips, Confirm, Failed, Icon, Loading, Modal, Stepper, useTitle } from "../components/ui";
import { api, useGet } from "../lib/api";
import { typing } from "../lib/keys";
import { usePrefs } from "../lib/prefs";
import type { Score as ScoreRow, Version } from "../lib/types";
import { Editor, TYPES, typeNames, type NoteType } from "../music/edit";
import { noteName } from "../music/names";
import { buildTimeline } from "../music/timeline";
import { useTransport } from "../practice/use-transport";
import { defaultPlan, planPhases } from "../practice/phase";
import { carryMarks, versionXml } from "./piece";

export default function EditPage() {
  const { id = "" } = useParams(), row = useGet<ScoreRow>(`/scores/${id}`);
  const [xml, setXml] = useState<string | null>(null), [err, setErr] = useState("");
  useEffect(() => { if (row.data?.version_id && xml === null) versionXml(row.data.version_id).then(setXml, (e: Error) => setErr(e.message)); }, [row.data, xml]);
  useEffect(() => closePdf, []);
  if (row.error || err) return <main className="p-6"><Failed message={row.error || err} retry={row.reload} /></main>;
  if (row.data && !row.data.version_id) return <main className="p-6"><p>아직 변환한 악보가 없습니다.</p><Link className="btn mt-4" to={`/convert/${id}`}>변환하기</Link></main>;
  if (!row.data || xml === null) return <main className="p-6"><Loading what="교정 화면을 여는 중입니다" /></main>;
  return <EditBench row={row.data} xml={xml} />;
}

function EditBench({ row, xml }: { row: ScoreRow; xml: string }) {
  const draftKey = `haegum.draft.${row.id}`;
  const [, redraw] = useReducer((n: number) => n + 1, 0), pf = usePrefs();
  const editor = useRef<Editor>(null!);
  if (!editor.current) editor.current = new Editor(xml);
  const e = editor.current, s = e.score, cur = useMemo(() => e.xml, [s]);
  const [version, setVersion] = useState({ id: row.version_id!, no: row.version_no!, reviewed: !!row.reviewed }), saved = useRef(xml === cur ? xml : cur);
  const [sel, setSel] = useState<string[]>([]), [msg, setMsg] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false), [meta, setMeta] = useState(false), [draft, setDraft] = useState(() => { try { const d = JSON.parse(localStorage.getItem(draftKey) ?? "null"); return d?.base === row.version_id && d.xml !== cur ? (d.xml as string) : null; } catch { return null; } });
  const [left, setLeft] = useState(row.format !== "musicxml" && row.format !== "midi" && innerWidth >= 900), [page, setPage] = useState(row.start_page ?? 1), [img, setImg] = useState(0), [zoom, setZoom] = useState(0.9);
  const sheet = useRef<SheetHandle>(null), st = useTransport();
  const n = s.notes.find((x) => x.id === sel[0]), dirty = cur !== saved.current;
  useTitle(`${row.piece_title} 교정`);
  useEffect(() => { const f = (ev: BeforeUnloadEvent) => { if (dirty) ev.preventDefault(); }; addEventListener("beforeunload", f); return () => removeEventListener("beforeunload", f); }, [dirty]);
  // 저장하기 전 작업은 이 기기에 남겨 갑자기 닫혀도 되살린다
  useEffect(() => { if (!dirty || draft) return; const t = setTimeout(() => { try { localStorage.setItem(draftKey, JSON.stringify({ base: version.id, xml: cur })); } catch { /* 저장 공간 없음 */ } }, 600); return () => clearTimeout(t); }, [cur, dirty, draft]);
  const doit = useCallback((fn: () => unknown) => { setErr(""); setMsg(""); try { const r = fn(); if (typeof r === "string") setSel([r]); } catch (x) { setErr((x as Error).message); } redraw(); }, []);
  const save = async (reviewed = version.reviewed) => {
    setBusy(true); setErr("");
    try {
      const r = await api<{ version: Version; conflict: boolean }>("POST", `/scores/${row.id}/versions`, { xml: cur, parent_id: version.id, origin: "edit", label: "", reviewed });
      const lost = r.conflict ? 0 : await carryMarks(row.id, version.id, r.version.id).catch(() => 0);
      saved.current = cur; localStorage.removeItem(draftKey);
      setVersion({ id: r.version.id, no: r.version.no, reviewed: r.version.reviewed });
      setMsg(r.conflict ? `다른 화면에서 먼저 저장한 판이 있어 ${r.version.no}판으로 따로 남겼습니다. 곡 화면에서 쓸 판을 고를 수 있습니다.` : `${r.version.no}판으로 저장했습니다.${lost ? ` 자리를 확신할 수 없는 표시 ${lost}개는 검토 목록에 있습니다.` : ""}`);
    } catch (x) { setErr(`${(x as Error).message} 고친 내용은 이 기기에 남아 있습니다.`); }
    setBusy(false);
  };
  const review = async () => { if (dirty) return save(true); try { await api("PATCH", `/versions/${version.id}`, { reviewed: true }); setVersion({ ...version, reviewed: true }); setMsg("검토를 마친 악보로 표시했습니다."); } catch (x) { setErr((x as Error).message); } };
  const listen = (m: number) => { if (st.state === "playing") return st.stop(); const line = buildTimeline(s, m, Math.min(s.measures.length - 1, m)); void st.start(planPhases(line, { ...defaultPlan, mode: "listen", bpm: line.baseBpm, click: true }), line.notes.map((x) => x.midi)); };
  useEffect(() => {
    if (st.state !== "playing") { sheet.current?.light([], -1); return; }
    let id = requestAnimationFrame(function f() { const p = st.t.position(); if (p?.phase.line) sheet.current?.light(p.phase.line.notes.filter((x) => x.sec <= p.t && x.sec + x.durSec > p.t).flatMap((x) => x.ids), -1); id = requestAnimationFrame(f); });
    return () => cancelAnimationFrame(id);
  }, [st.state, st.t]);
  const line = useMemo(() => s.notes.filter((x) => x.part === (n?.part ?? 0) && !x.grace), [s, n?.part]);
  const walk = (d: number) => { const i = line.findIndex((x) => x.id === sel[0]), t = line[Math.min(line.length - 1, Math.max(0, i + d))]; if (t) { setSel([t.id]); sheet.current?.light([], t.measure); } };
  const len = (t: NoteType, dots = n?.dots ?? 0, tri = !!n?.tuplet) => n && doit(() => e.setLength(n.id, t, dots, tri));
  const addAfter = (rest: boolean) => doit(() => e.insert(n ? n.id : { measure: 0, part: 0 }, rest ? null : n?.pitch ?? { step: "B", alter: 0, octave: 4 }, (TYPES.includes(n?.type as NoteType) ? n!.type : "quarter") as NoteType));
  const del = () => { if (!n) return; const i = line.indexOf(n); doit(() => e.remove(n.id)); const next = line[i + 1] ?? line[i - 1]; setSel(next ? [next.id] : []); };
  useEffect(() => {
    const f = (k: KeyboardEvent) => {
      if ((k.ctrlKey || k.metaKey) && !typing({ ...k, target: k.target, ctrlKey: false, metaKey: false } as KeyboardEvent)) { if (k.code === "KeyZ") { k.preventDefault(); doit(() => (k.shiftKey ? e.redo() : e.undo())); } if (k.code === "KeyY") { k.preventDefault(); doit(() => e.redo()); } if (k.code === "KeyS") { k.preventDefault(); void save(); } return; }
      if (typing(k) || !n) return;
      const run: Record<string, () => void> = { ArrowLeft: () => walk(-1), ArrowRight: () => walk(1), ArrowUp: () => (k.shiftKey ? doit(() => e.octave(n.id, 1)) : doit(() => e.step(n.id, 1))), ArrowDown: () => (k.shiftKey ? doit(() => e.octave(n.id, -1)) : doit(() => e.step(n.id, -1))), Delete: del, Backspace: del, KeyT: () => doit(() => e.toggleTie(n.id)), Period: () => len(n.type as NoteType, n.dots ? 0 : 1) };
      if (!run[k.code] || (k.target as HTMLElement).closest?.("button") && k.code.startsWith("Arrow") === false && k.code !== "Delete") return;
      k.preventDefault(); run[k.code]();
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  });
  const by = s.issues;
  return (
    <div className="bench" data-panel="open">
      <header className="bench-top">
        <Link className="iconbtn text-xl" aria-label="곡으로" to={`/pieces/${row.piece_id}`}>←</Link>
        <h1 className="min-w-0 flex-1 truncate text-base sm:text-lg">{row.piece_title} 교정 <span className="text-sm font-medium text-muted">{version.no}판</span>{!version.reviewed && <span className="badge badge-warn ml-2">검토 전</span>}</h1>
        <button className="iconbtn" aria-label="되돌리기" disabled={!e.canUndo} onClick={() => doit(() => e.undo())}><Icon name="undo" /></button>
        <button className="iconbtn" aria-label="다시 하기" disabled={!e.canRedo} onClick={() => doit(() => e.redo())}><Icon name="redo" /></button>
        {row.format !== "musicxml" && row.format !== "midi" && <button className="btn btn-small" aria-pressed={left} onClick={() => setLeft(!left)}>{left ? "원본 닫기" : "원본 보기"}</button>}
        <button className="btn btn-small btn-primary" disabled={!dirty || busy} onClick={() => void save()}>{busy ? "저장 중" : dirty ? "저장" : "저장됨"}</button>
      </header>
      <section className="bench-sheet grid" style={{ gridTemplateColumns: left && innerWidth >= 700 ? "1fr 1fr" : "1fr", gridTemplateRows: "minmax(0,1fr)" }} aria-label="악보">
        {left && <div className="min-h-0 min-w-0 border-r border-line">{row.format === "image" ? <div className="flex h-full flex-col">{row.files.length > 1 && <div className="flex flex-none justify-center gap-2 p-1">{row.files.map((_, i) => <button key={i} className="chip chip-small" aria-pressed={img === i} onClick={() => setImg(i)}>{i + 1}</button>)}</div>}<div className="min-h-0 flex-1">{row.files[img] && <ImagePage key={img} file={row.files[img]} zoom={1} />}</div></div> : <PdfView documentId={row.document_id ?? `file:${row.files[0]?.file_id}`} pageCount={row.document_id ? row.page_count : null} page={page} onPage={setPage} expanded={false} onExpand={() => setLeft(false)} />}</div>}
        {(!left || innerWidth >= 700) && <div className="relative min-h-0 min-w-0"><Sheet ref={sheet} xml={cur} score={s} zoom={zoom} show={[]} marks={[]} hwang={pf.hwang} follow selected={sel} flagged={[...new Set(by.map((i) => i.measure))]} onNote={(id, ev) => { setSel((v) => (ev.shiftKey ? [...v.filter((x) => x !== id), id] : [id])); const x = s.notes.find((y) => y.id === id); if (x?.midi != null) import("../audio/sounds").then(async (a) => { const g = await import("../audio/engine"); await g.wake(); await a.loadPiano([x.midi!]); a.piano(x.midi!, g.now() + 0.02, 0.5, 0.8); }).catch(() => {}); }} onMeasure={(m) => { const f = s.notes.find((x) => x.measure === m && x.part === 0); if (f) setSel([f.id]); }} /></div>}
        {(err || msg || st.notice) && <p className={`absolute inset-x-3 bottom-3 z-10 mx-auto w-fit max-w-[90%] rounded-xl px-4 py-2 text-sm font-semibold shadow ${err ? "bg-[#fde6e6] text-[#a42525]" : "bg-[#dff5e9] text-[#0b6b40]"}`} role={err ? "alert" : "status"}>{err || msg || st.notice}</p>}
      </section>
      <aside className="bench-panel" aria-label="교정 도구">
        <div className="bench-panel-body grid content-start gap-4">
          {n ? (
            <>
              <p className="text-lg font-bold">{s.measures[n.measure].label}마디 {n.midi === null ? "쉼표" : noteName(n.midi, s.measures[n.measure].fifths <= 0)}</p>
              {n.midi !== null && <section className="grid gap-2"><h2 className="text-base">높이</h2><div className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={() => doit(() => e.step(n.id, 1))}>한 칸 위</button><button className="btn btn-small" onClick={() => doit(() => e.step(n.id, -1))}>한 칸 아래</button><button className="btn btn-small" onClick={() => doit(() => e.octave(n.id, 1))}>옥타브 위</button><button className="btn btn-small" onClick={() => doit(() => e.octave(n.id, -1))}>옥타브 아래</button></div><Chips label="임시표" options={[[-1, "♭"], [0, "♮"], [1, "♯"]]} value={n.pitch!.alter} onChange={(a) => doit(() => e.alter(n.id, a))} /></section>}
              <section className="grid gap-2"><h2 className="text-base">길이</h2><Chips label="음표 길이" options={TYPES.map((t) => [t, typeNames[t]] as const)} value={n.type as NoteType} onChange={(t) => len(t, 0, false)} /><div className="flex flex-wrap gap-1.5"><button className="chip chip-small" aria-pressed={n.dots > 0} onClick={() => len(n.type as NoteType, n.dots ? 0 : 1)}>점</button><button className="chip chip-small" aria-pressed={!!n.tuplet} onClick={() => len(n.type as NoteType, 0, !n.tuplet)}>셋잇단</button>{n.midi !== null && <button className="chip chip-small" aria-pressed={n.tieStart} onClick={() => doit(() => e.toggleTie(n.id))}>다음 음에 붙임줄</button>}{sel.length === 2 && <button className="chip chip-small" onClick={() => doit(() => e.toggleSlur(sel[0], sel[1]))}>두 음에 이음줄</button>}</div></section>
              <section className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={() => addAfter(false)}>뒤에 음 넣기</button><button className="btn btn-small" onClick={() => addAfter(true)}>뒤에 쉼표 넣기</button>{n.midi !== null ? <button className="btn btn-small" onClick={() => doit(() => e.toRest(n.id))}>쉼표로</button> : <button className="btn btn-small" onClick={() => doit(() => e.setMidi(n.id, 70))}>음으로</button>}<button className="btn btn-small text-loop" onClick={del}>지우기</button></section>
              <section className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={() => listen(n.measure)}>{st.state === "playing" ? "멈춤" : "이 마디 듣기"}</button><button className="btn btn-small" onClick={() => setMeta(true)}>마디, 박자, 조표</button></section>
            </>
          ) : <p className="text-muted">고칠 음을 악보에서 누르세요. 방향키로 옆 음과 높이를 바꿀 수 있습니다.</p>}
          <section><h2 className="mb-1 text-base">점검 {by.length ? `${by.length}곳` : ""}</h2>{by.length ? <ul className="text-sm">{by.slice(0, 100).map((i, k) => <li key={k}><button className="w-full border-b border-line py-2 text-left hover:text-blue-dark" onClick={() => { const f = s.notes.find((x) => x.measure === i.measure && x.part === 0); if (f) setSel([f.id]); sheet.current?.light([], i.measure); }}>{i.text}</button></li>)}</ul> : <p className="text-sm text-muted">박 합계와 반복 표시에서 이상한 곳을 찾지 못했습니다. 음 높이는 원본과 직접 견주어 주세요.</p>}</section>
          <div className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={() => setZoom(Math.max(0.5, zoom - 0.1))}>작게</button><button className="btn btn-small" onClick={() => setZoom(Math.min(2, zoom + 0.1))}>크게</button>{!version.reviewed && <button className="btn btn-small btn-primary" onClick={() => void review()}>검토 마침</button>}<Link className="btn btn-small" to={`/practice/${row.id}`}>연습 화면</Link></div>
        </div>
      </aside>
      {meta && n && <MeasureModal e={e} index={n.measure} doit={doit} onClose={() => setMeta(false)} />}
      {draft && <Confirm text="지난번에 저장하지 않은 교정이 이 기기에 남아 있습니다. 이어서 할까요?" yes="이어서 하기" onYes={() => { editor.current = new Editor(draft); redraw(); }} onClose={() => { setDraft(null); localStorage.removeItem(draftKey); }} />}
    </div>
  );
}

function MeasureModal({ e, index, doit, onClose }: { e: Editor; index: number; doit: (f: () => unknown) => void; onClose: () => void }) {
  const m = e.score.measures[index], [tempo, setTempo] = useState(Math.round(m.tempo));
  const keys: [number, string][] = [[-6, "♭6"], [-5, "♭5"], [-4, "♭4"], [-3, "♭3"], [-2, "♭2"], [-1, "♭1"], [0, "없음"], [1, "♯1"], [2, "♯2"], [3, "♯3"], [4, "♯4"], [5, "♯5"], [6, "♯6"]];
  return (
    <Modal title={`${m.label}마디`} onClose={onClose}>
      <div className="grid gap-4">
        <div><p className="mb-1 font-medium">여기부터 박자</p><Chips label="박자" options={["2/4", "3/4", "4/4", "6/4", "3/8", "6/8", "9/8", "12/8", "10/8"].map((x) => [x, x] as const)} value={`${m.beats}/${m.beatType}`} onChange={(v) => { const [a, b] = v.split("/").map(Number); doit(() => e.setTime(index, a, b)); }} /></div>
        <div><p className="mb-1 font-medium">여기부터 조표</p><Chips label="조표" options={keys} value={m.fifths} onChange={(f) => doit(() => e.setKey(index, f))} /></div>
        <div className="flex items-end gap-2"><div className="flex-1"><Stepper label="여기부터 빠르기 (4분음표)" value={tempo} min={20} max={300} unit="BPM" onChange={setTempo} /></div><button className="btn btn-small" onClick={() => doit(() => e.setTempo(index, tempo))}>적용</button></div>
        <div className="flex flex-wrap gap-2"><button className="chip" aria-pressed={m.forward} onClick={() => doit(() => e.setRepeat(index, "left", !m.forward))}>반복 시작</button><button className="chip" aria-pressed={m.backward} onClick={() => doit(() => e.setRepeat(index, "right", !m.backward))}>반복 끝</button></div>
        <div className="flex flex-wrap gap-2"><button className="btn" onClick={() => doit(() => e.insertMeasure(index))}>뒤에 마디 넣기</button><button className="btn text-loop" onClick={() => { doit(() => e.removeMeasure(index)); onClose(); }}>이 마디 지우기</button></div>
      </div>
    </Modal>
  );
}
