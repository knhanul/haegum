import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { downloadBlob } from "../audio/recorder";
import { JeongganSource } from "../components/jeonggan-source";
import { JeongganView } from "../components/jeonggan-view";
import type { SheetHandle } from "../components/sheet";
import { Check, Chips, Failed, Icon, Loading, Modal, Stepper, useTitle } from "../components/ui";
import { api, ApiError, useGet } from "../lib/api";
import { when } from "../lib/format";
import { typing } from "../lib/keys";
import type { Doc } from "../lib/types";
import { jangdans, sobak } from "../music/jangdan";
import { emptyCell, formatCell, jeongganTimeline, parseCell, toStaff, type Cell, type Grid, type Jeonggan } from "../music/jeonggan";
import { YUL, YUL_HAN, noteName, yulMidi } from "../music/names";
import { useTransport } from "../practice/use-transport";
import { defaultPlan, planPhases } from "../practice/phase";

export default function JeongganEditPage() {
  const { id = "" } = useParams(), d = useGet<Doc<Jeonggan>>(`/docs/${id}`);
  if (d.error) return <main className="p-6"><Failed message={d.error} retry={d.reload} /></main>;
  return d.data ? <Bench key={d.data.id} doc={d.data} /> : <main className="p-6"><Loading /></main>;
}

/** 장단의 큰박을 정간에 맞춘다. 정간 수와 맞지 않으면 묶지 않는다 */
const groupsFor = (id: string, per: number) => { const j = jangdans.find((x) => x.id === id); if (!j) return []; if (sobak(j) === per) return j.groups; if (j.groups.length === per) return per % 3 === 0 ? Array.from({ length: per / 3 }, () => 3) : []; return []; };
export const strokesFor = (id: string | undefined, per: number) => { const j = jangdans.find((x) => x.id === id), m = new Map<number, string>(); if (j) for (const s of j.strokes) { const k = Math.floor((s.at / sobak(j)) * per + 1e-6); m.set(k, (m.get(k) ?? "") + s.say); } return m; };

function Bench({ doc }: { doc: Doc<Jeonggan> }) {
  const [j, setJ] = useState(doc.data), [name, setName] = useState(doc.name), [sel, setSel] = useState({ c: 0, k: 0 }), [text, setText] = useState(() => formatCell(doc.data.columns[0].cells[0])), [oct, setOct] = useState(0);
  const [err, setErr] = useState(""), [state, setState] = useState<"saved" | "saving" | "dirty" | "failed">("saved"), [hangul, setHangul] = useState(false), [zoom, setZoom] = useState(1), [setup, setSetup] = useState(false), [history, setHistory] = useState(false);
  const past = useRef<Jeonggan[]>([]), future = useRef<Jeonggan[]>([]), version = useRef(doc.version), latest = useRef({ j, name }), timer = useRef<ReturnType<typeof setTimeout>>(undefined), view = useRef<SheetHandle>(null), input = useRef<HTMLInputElement>(null);
  latest.current = { j, name };
  const [src, setSrc] = useState(!!doc.data.grids?.length && innerWidth >= 900), [now, setNow] = useState<number | null>(null);
  const st = useTransport();
  useTitle(`${name} 정간보`);
  const save = useCallback(async () => {
    clearTimeout(timer.current); setState("saving");
    const sent = latest.current, put = () => api<Doc>("PUT", `/docs/${doc.id}`, { kind: "jeonggan", name: sent.name, data: sent.j, base_version: version.current });
    try { let r: Doc; try { r = await put(); } catch (e) { if (!(e instanceof ApiError) || e.code !== "version_conflict") throw e; version.current = (e.body as { current: Doc }).current.version; r = await put(); setErr("다른 화면에서 고친 내용이 있었습니다. 앞의 내용은 저장 기록에서 볼 수 있습니다."); } version.current = r.version; setState(latest.current === sent || (latest.current.j === sent.j && latest.current.name === sent.name) ? "saved" : "dirty"); }
    catch (e) { setState("failed"); setErr((e as Error).message); }
  }, [doc.id]);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } setState("dirty"); clearTimeout(timer.current); timer.current = setTimeout(() => void save(), 1500); }, [j, name, save]);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  useEffect(() => { const f = () => { if (state !== "saved") void save(); }; addEventListener("pagehide", f); return () => removeEventListener("pagehide", f); }, [state, save]);
  const change = (n: Jeonggan) => { past.current.push(j); if (past.current.length > 200) past.current.shift(); future.current = []; setJ(n); };
  const go = (c: number, k: number, doc = j) => { const cc = Math.min(doc.columns.length - 1, Math.max(0, c)), kk = Math.min(doc.per - 1, Math.max(0, k)); setSel({ c: cc, k: kk }); setText(formatCell(doc.columns[cc].cells[kk])); setErr(""); };
  const undo = (from: Jeonggan[], to: Jeonggan[]) => { const x = from.pop(); if (x) { to.push(j); setJ(x); go(sel.c, sel.k, x); } };
  const put = (cell: Cell, next = false) => { const n = { ...j, columns: j.columns.map((c, i) => (i === sel.c ? { ...c, cells: c.cells.map((x, k) => (k === sel.k ? cell : x)) } : c)) }; change(n); if (next) { if (sel.k + 1 < j.per) go(sel.c, sel.k + 1, n); else if (sel.c + 1 < j.columns.length) go(sel.c + 1, 0, n); else setText(formatCell(cell)); } else setText(formatCell(cell)); };
  const commit = (next: boolean) => { const r = parseCell(text); if (typeof r === "string") return setErr(r); setErr(""); put(r, next); };
  const add = (t: string, join: " " | "/" = " ") => { const s = text.trim(); setText(s ? `${s}${join}${t}` : t); const r = parseCell(s ? `${s}${join}${t}` : t); if (typeof r !== "string") put(r); };
  const yul = (i: number) => add(`${oct < 0 ? (oct === -2 ? "배탁" : "탁") : oct > 0 ? (oct === 2 ? "중청" : "청") : ""}${YUL[i]}`, text.trim() && !text.endsWith("/") ? " " : " ");
  const listen = () => { if (st.state === "playing") return st.stop(); const l = jeongganTimeline(j, sel.c, j.columns.length - 1); void st.start(planPhases(l, { ...defaultPlan, mode: "listen", bpm: j.bpm }), l.notes.map((n) => n.midi)); };
  useEffect(() => {
    if (st.state !== "playing") { view.current?.light([], -1); setNow(null); return; }
    let id = requestAnimationFrame(function f() { const p = st.t.position(), l = p?.phase.line; if (p && l) setNow(l.visits[0].measure * j.per + Math.floor(l.toBeat(p.t) + 1e-6));
      if (p && l) view.current?.light(l.notes.filter((n) => n.sec <= p.t && n.sec + n.durSec > p.t).flatMap((n) => n.ids), l.visits.findLast((v) => v.sec <= p.t)?.measure ?? 0); id = requestAnimationFrame(f); });
    return () => cancelAnimationFrame(id);
  }, [st.state, st.t]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ" && (e.target as HTMLElement).tagName !== "INPUT") { e.preventDefault(); if (e.shiftKey) undo(future.current, past.current); else undo(past.current, future.current); return; }
      if (typing(e)) return;
      const m = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [1, 0], ArrowRight: [-1, 0] } as Record<string, number[]>)[e.code];
      if (m) { e.preventDefault(); go(sel.c + m[0], sel.k + m[1]); }
      if (e.code === "Delete" || e.code === "Backspace") { e.preventDefault(); put(emptyCell()); }
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  });
  const cell = j.columns[sel.c].cells[sel.k], tok = cell.flat().find((t) => t.k === "note");
  const setTok = (p: Partial<NonNullable<typeof tok>>) => { let hit = false; put(cell.map((r) => r.map((t) => (!hit && t.k === "note" ? ((hit = true), { ...t, ...p }) : t)))); };
  const col = (fn: (c: Jeonggan["columns"]) => Jeonggan["columns"]) => { const n = { ...j, columns: fn([...j.columns]) }; change(n); go(Math.min(sel.c, n.columns.length - 1), sel.k, n); };
  const grids = (g: Grid[]) => { // 표시한 칸이 정간보보다 많으면 빈 각을 더한다
    const need = Math.ceil(Math.max(0, ...g.map((x) => x.start + x.cols * x.rows)) / j.per), more = Math.max(0, need - j.columns.length);
    change({ ...j, grids: g, columns: more ? [...j.columns, ...Array.from({ length: more }, () => ({ cells: Array.from({ length: j.per }, emptyCell) }))] : j.columns });
  };
  const wide = innerWidth >= 700;
  return (
    <div className="bench" data-panel="open">
      <header className="bench-top">
        <Link className="iconbtn text-xl" aria-label="돌아가기" to={doc.piece_id ? `/arrange?piece=${doc.piece_id}#jeonggan` : "/scores"}>←</Link>
        <input className="min-w-0 flex-1 rounded-lg px-2 py-1 text-lg font-bold hover:bg-tint" aria-label="정간보 이름" value={name} onChange={(e) => setName(e.target.value)} />
        <span className="text-sm text-muted max-sm:sr-only" role="status">{{ saved: "저장됨", saving: "저장 중", dirty: "", failed: "저장 못함" }[state]}</span>{state === "failed" && <button className="btn btn-small" onClick={() => void save()}>다시 저장</button>}
        <button className="iconbtn" aria-label="되돌리기" disabled={!past.current.length} onClick={() => undo(past.current, future.current)}><Icon name="undo" /></button>
        <button className="iconbtn" aria-label="다시 하기" disabled={!future.current.length} onClick={() => undo(future.current, past.current)}><Icon name="redo" /></button>
        {doc.piece_id && <button className="btn btn-small" aria-pressed={src} onClick={() => setSrc(!src)}>원본</button>}
        <button className="btn btn-small" onClick={() => setSetup(true)}>설정</button>
        <Link className="btn btn-small btn-primary" to={`/jeonggan/${doc.id}/practice`} onClick={() => { if (state !== "saved") void save(); }}>연습</Link>
      </header>
      <section className="bench-sheet grid" style={{ gridTemplateColumns: src && wide ? "1fr 1fr" : "1fr", gridTemplateRows: "minmax(0,1fr)" }}>
        {src && doc.piece_id && <div className="@container min-h-0 min-w-0 border-r border-line"><JeongganSource pieceId={doc.piece_id} scoreId={doc.score_id} per={j.per} at={sel.c * j.per + sel.k} playing={now} grids={j.grids ?? []} onGrids={grids} onCell={(i) => go(Math.floor(i / j.per), i % j.per)} onClose={() => setSrc(false)} /></div>}
        {(!src || wide) && <div className="relative min-h-0 min-w-0"><JeongganView ref={view} doc={j} zoom={zoom} hangul={hangul} follow selected={sel} strokes={strokesFor(j.jangdan, j.per)} onCell={(c, k) => { go(c, k); if (innerWidth >= 900) input.current?.focus(); }} /></div>}</section>
      <aside className="bench-panel" aria-label="정간보 편집">
        <div className="bench-panel-body grid content-start gap-4">
          <p className="text-lg font-bold">{sel.c + 1}각 {sel.k + 1}정간 {tok && <span className="text-sm font-medium text-muted">{noteName(yulMidi(tok.i!, tok.o!, j.hwang))}</span>}</p>
          {err && <p className="text-sm text-loop" role="alert">{err}</p>}
          <label className="grid gap-1 text-sm">정간 내용<input ref={input} className="field text-lg" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== formatCell(cell)) commit(false); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); commit(true); } }} placeholder="예: 황 태/중" /></label>
          <p className="text-sm text-muted">빈칸으로 나누면 왼쪽부터, / 로 나누면 위에서 아래로 놓입니다. - 는 앞 음을 잇고 쉼은 △ 입니다. Enter 를 누르면 다음 정간으로 갑니다.</p>
          <Chips label="옥타브" options={[[-2, "배탁"], [-1, "탁"], [0, "가운데"], [1, "청"], [2, "중청"]]} value={oct} onChange={setOct} />
          <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="율명">{YUL.map((y, i) => <button key={y} className="grid h-14 place-items-center rounded-xl border border-line leading-tight hover:border-blue" onClick={() => yul(i)}><b className="text-lg">{YUL_HAN[i]}</b><span className="text-xs text-muted">{y}</span></button>)}</div>
          <div className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={() => add("-")}>이어짐</button><button className="btn btn-small" onClick={() => add("△")}>쉼</button><button className="btn btn-small" onClick={() => { const s = `${text.trim() || "-"}/-`; const r = parseCell(s); if (typeof r !== "string") put(r); }}>아래 줄 더하기</button><button className="btn btn-small" onClick={() => put(emptyCell())}>비우기</button><button className="btn btn-small btn-primary" onClick={() => commit(true)}>다음 정간</button></div>
          {tok && <section className="grid gap-2"><h2 className="text-base">첫 음 표시</h2><Chips label="시김새" options={["", "~", "^", "`", "v"].map((v) => [v, v || "없음"] as const)} value={tok.orn ?? ""} onChange={(orn) => setTok({ orn: orn || undefined })} /><Chips label="활" options={[["", "없음"], ["pull", "⊓ 당기기"], ["push", "∨ 밀기"]]} value={tok.bow ?? ""} onChange={(bow) => setTok({ bow })} /><Chips label="손가락" options={["", "0", "1", "2", "3", "4"].map((v) => [v, v || "없음"] as const)} value={tok.fin ?? ""} onChange={(fin) => setTok({ fin })} /></section>}
          <section className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={() => col((c) => { c.splice(sel.c + 1, 0, { cells: Array.from({ length: j.per }, emptyCell) }); return c; })}>뒤에 각 넣기</button><button className="btn btn-small" onClick={() => col((c) => { c.splice(sel.c + 1, 0, structuredClone(c[sel.c])); return c; })}>이 각 복사</button><button className="btn btn-small text-loop" disabled={j.columns.length < 2} onClick={() => col((c) => c.filter((_, i) => i !== sel.c))}>이 각 지우기</button></section>
          <label className="grid gap-1 text-sm">이 각 아래에 적을 글<input className="field" value={j.columns[sel.c].words ?? ""} onChange={(e) => setJ({ ...j, columns: j.columns.map((c, i) => (i === sel.c ? { ...c, words: e.target.value } : c)) })} /></label>
          <div className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={listen}>{st.state === "playing" ? "멈춤" : "여기부터 듣기"}</button><button className="btn btn-small" onClick={() => setZoom(Math.max(0.5, zoom - 0.1))}>작게</button><button className="btn btn-small" onClick={() => setZoom(Math.min(2, zoom + 0.1))}>크게</button><button className="btn btn-small" aria-pressed={hangul} onClick={() => setHangul(!hangul)}>{hangul ? "한자로" : "한글로"}</button></div>
        </div>
      </aside>
      {setup && <Modal title="정간보 설정" onClose={() => setSetup(false)}><div className="grid gap-4">
        <div><p className="mb-1">한 각의 정간 수</p><Chips label="정간 수" options={[4, 6, 8, 10, 12, 16, 20].map((n) => [n, String(n)] as const)} value={j.per} onChange={(per) => { change({ ...j, per, groups: groupsFor(j.jangdan ?? "", per), columns: refold(j, per) }); go(0, 0, { ...j, per, columns: refold(j, per) }); }} /></div>
        <label className="grid gap-1">장단<select className="field" value={j.jangdan ?? ""} onChange={(e) => change({ ...j, jangdan: e.target.value || undefined, groups: groupsFor(e.target.value, j.per) })}><option value="">정하지 않음</option>{jangdans.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <Stepper label="빠르기 (한 정간)" value={j.bpm} min={10} max={240} unit="BPM" onChange={(bpm) => change({ ...j, bpm })} />
        <label className="grid gap-1">황종의 실제 높이<select className="field" value={j.hwang} onChange={(e) => change({ ...j, hwang: Number(e.target.value) })}>{Array.from({ length: 13 }, (_, i) => 58 + i).map((m) => <option key={m} value={m}>{noteName(m)}{m === 63 ? " (해금 정악)" : m === 60 ? " (C 기준)" : ""}</option>)}</select></label>
        {j.memo && <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">{j.memo} <button className="underline" onClick={() => change({ ...j, memo: undefined })}>확인함</button></p>}
        <Check label="율명을 한글로 보기" on={hangul} onChange={setHangul} />
        <div className="flex flex-wrap gap-2"><button className="btn" onClick={() => { try { downloadBlob(new Blob([toStaff(j)], { type: "application/vnd.recordare.musicxml+xml" }), `${name}.musicxml`); } catch (e) { setErr((e as Error).message); setSetup(false); } }}>오선보(MusicXML)로 받기</button><button className="btn" onClick={() => { setSetup(false); setHistory(true); }}>저장 기록</button></div>
        <p className="text-sm text-muted">오선보로 바꾸면 음 높이와 길이는 그대로 옮기고, 시김새는 글자로만 남습니다. 활과 손가락 표시는 옮기지 않습니다.</p>
      </div></Modal>}
      {history && <History id={doc.id} onClose={() => setHistory(false)} use={(d) => { change(d); go(0, 0, d); setHistory(false); }} />}
    </div>
  );
}
/** 정간 수를 바꾸면 내용을 이어서 다시 나눈다 */
function refold(j: Jeonggan, per: number) { const all = j.columns.flatMap((c) => c.cells); while (all.length % per) all.push(emptyCell()); return Array.from({ length: all.length / per }, (_, i) => ({ cells: all.slice(i * per, (i + 1) * per) })); }
function History({ id, use, onClose }: { id: string; use: (d: Jeonggan) => void; onClose: () => void }) {
  const h = useGet<{ version: number; data: Jeonggan; saved_at: number }[]>(`/docs/${id}/history`);
  return <Modal title="저장 기록" onClose={onClose}><ul>{h.data?.map((r) => <li key={r.version} className="flex items-center justify-between border-b border-line py-2"><span>{when(r.saved_at)} · {r.data.columns.length}각</span><button className="btn btn-small" onClick={() => use(r.data)}>이때로 되돌리기</button></li>)}</ul>{h.data?.length === 0 && <p className="text-muted">이전 기록이 없습니다.</p>}</Modal>;
}
