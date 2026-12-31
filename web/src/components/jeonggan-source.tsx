import { useEffect, useMemo, useRef, useState } from "react";
import { useGet } from "../lib/api";
import { usePrefs } from "../lib/prefs";
import type { PieceDetail, Score as ScoreRow } from "../lib/types";
import type { Grid } from "../music/jeonggan";
import { readScore, pulseOf, type Score } from "../music/model";
import { buildTimeline } from "../music/timeline";
import { versionXml } from "../pages/piece";
import { editionName, ImagePage } from "./page-sheet";
import { closePdf, PdfView } from "./pdf-view";
import { Sheet, type SheetHandle } from "./sheet";
import { Failed, Loading, Stepper } from "./ui";

interface Props { pieceId: string; scoreId: string | null; per: number; at: number; playing: number | null; grids: Grid[]; onGrids: (g: Grid[]) => void; onCell: (index: number) => void; onClose: () => void }

/** 정간보의 원본. PDF 나 사진이면 칸 자리를 표시해 같은 칸을 오가고, 연주용 오선보면 같은 때의 마디를 보여 준다 */
export function JeongganSource({ pieceId, scoreId, per, at, playing, grids, onGrids, onCell, onClose }: Props) {
  const piece = useGet<PieceDetail>(`/pieces/${pieceId}`), list = useMemo(() => (piece.data?.scores ?? []).filter((s) => s.version_id || s.format === "pdf" || s.format === "textbook" || s.format === "image"), [piece.data]);
  const [id, setId] = useState<string | null>(null);
  const row = list.find((s) => s.id === (id ?? grids[0]?.score ?? scoreId)) ?? list.find((s) => s.notation === "jeonggan") ?? list[0];
  useEffect(() => closePdf, []);
  if (piece.error) return <div className="p-4"><Failed message={piece.error} /></div>;
  if (!piece.data) return <div className="p-4"><Loading /></div>;
  if (!row) return <p className="p-4 text-muted">이 곡에 등록한 악보가 없습니다. 곡 화면에서 정간보 PDF 나 사진을 먼저 등록해 주세요.</p>;
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-none items-center gap-2 border-b border-line p-1.5"><select className="field field-small min-w-0 flex-1" aria-label="원본 악보" value={row.id} onChange={(e) => setId(e.target.value)}>{list.map((s) => <option key={s.id} value={s.id}>{s.title || editionName(s.edition)} ({s.version_id && s.notation === "staff" ? "오선보" : s.format === "image" ? "사진" : "PDF"})</option>)}</select><button className="btn btn-small" onClick={onClose}>닫기</button></div>
      <div className="min-h-0 flex-1">{row.version_id && row.notation === "staff" ? <Staff key={row.id} row={row} at={playing ?? at} onCell={onCell} /> : <Pages key={row.id} row={row} per={per} at={playing ?? at} grids={grids} onGrids={onGrids} onCell={onCell} />}</div>
    </div>
  );
}

function Staff({ row, at, onCell }: { row: ScoreRow; at: number; onCell: (i: number) => void }) {
  const pf = usePrefs(), [xml, setXml] = useState<string | null>(null), [err, setErr] = useState(""), view = useRef<SheetHandle>(null);
  useEffect(() => { versionXml(row.version_id!).then(setXml, (e: Error) => setErr(e.message)); }, [row.version_id]);
  const s: Score | null = useMemo(() => (xml ? readScore(xml) : null), [xml]), line = useMemo(() => (s ? buildTimeline(s) : null), [s]);
  const first = s?.measures[0], unit = first ? pulseOf(first) : 1, lead = first?.implicit ? Math.round((first.nominal - first.len) / unit) : 0;
  const m = line?.visits.findLast((v) => v.start <= (at - lead) * unit + 1e-6)?.measure ?? 0;
  const ids = line?.notes.filter((n) => n.start >= (at - lead) * unit - 1e-6 && n.start < (at - lead + 1) * unit - 1e-6).flatMap((n) => n.ids) ?? [];
  useEffect(() => { const t = setTimeout(() => view.current?.light(ids, m), 60); return () => clearTimeout(t); }, [at, s, m]);
  if (err) return <div className="p-4"><Failed message={err} /></div>;
  if (!xml || !s || !line) return <div className="p-4"><Loading what="오선보를 여는 중입니다" /></div>;
  return <div className="relative h-full"><Sheet ref={view} xml={xml} score={s} zoom={0.8} show={[]} marks={[]} hwang={pf.hwang} follow range={{ from: m, to: m }} onMeasure={(k) => { const v = line.visits.find((x) => x.measure === k); if (v) onCell(Math.max(0, Math.round(v.start / unit) + lead)); }} /></div>;
}

function Pages({ row, per, at, grids, onGrids, onCell }: { row: ScoreRow; per: number; at: number; grids: Grid[]; onGrids: (g: Grid[]) => void; onCell: (i: number) => void }) {
  const image = row.format === "image", first = image ? 1 : row.start_page ?? 1, own = grids.filter((g) => g.score === row.id);
  const home = own.find((g) => at >= g.start && at < g.start + g.cols * g.rows);
  const [page, setPage] = useState(home?.page ?? own[0]?.page ?? first), [from, setFrom] = useState<{ x: number; y: number } | null>(null), [drawing, setDrawing] = useState(false), [pick, setPick] = useState<number | null>(null);
  useEffect(() => { if (home) setPage(home.page); }, [home?.page]);
  const here = grids.map((g, i) => ({ g, i })).filter(({ g }) => g.score === row.id && g.page === page), cur = pick !== null ? grids[pick] : undefined;
  const point = (x: number, y: number) => {
    if (!drawing) return;
    if (!from) return setFrom({ x, y });
    const g: Grid = { score: row.id, page, x: Math.min(x, from.x), y: Math.min(y, from.y), w: Math.abs(x - from.x), h: Math.abs(y - from.y), cols: cur?.cols ?? own.at(-1)?.cols ?? 10, rows: own.at(-1)?.rows ?? Math.min(per, 4), start: own.reduce((m, k) => Math.max(m, k.start + k.cols * k.rows), 0) };
    setFrom(null); setDrawing(false);
    if (g.w < 0.02 || g.h < 0.02) return;
    onGrids([...grids, g]); setPick(grids.length);
  };
  const edit = (p: Partial<Grid>) => onGrids(grids.map((g, i) => (i === pick ? { ...g, ...p } : g)));
  const overlay = (
    <>
      {here.map(({ g, i }) => (
        <div key={i} className={`absolute grid border-2 ${i === pick ? "border-loop" : "border-blue/60"}`} style={{ left: `${g.x * 100}%`, top: `${g.y * 100}%`, width: `${g.w * 100}%`, height: `${g.h * 100}%`, gridTemplateColumns: `repeat(${g.cols}, 1fr)`, gridTemplateRows: `repeat(${g.rows}, 1fr)`, direction: "rtl", gridAutoFlow: "column", pointerEvents: drawing ? "none" : undefined }}>
          {Array.from({ length: g.cols * g.rows }, (_, k) => { const n = g.start + k; return <button key={k} type="button" className={`min-h-0 min-w-0 border border-blue/25 ${n === at ? "bg-blue/35" : "hover:bg-blue/15"}`} aria-label={`원본 ${Math.floor(n / per) + 1}각 ${(n % per) + 1}정간`} aria-current={n === at || undefined} onClick={(e) => { e.stopPropagation(); setPick(i); onCell(n); }} />; })}
        </div>))}
      {from && <span className="absolute size-4 -translate-1/2 rounded-full border-2 border-white bg-loop" style={{ left: `${from.x * 100}%`, top: `${from.y * 100}%` }} />}
    </>
  );
  const pages = row.files.length, last = image ? pages : row.end_page ?? 9999;
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        {image ? <ImagePage key={page} file={row.files[page - 1]} zoom={1} overlay={overlay} onPoint={drawing ? point : undefined} />
          : <PdfView documentId={row.document_id ?? `file:${row.files[0]?.file_id}`} pageCount={row.document_id ? row.page_count : null} page={page} onPage={(n) => { setPage(n); setFrom(null); }} score={first} expanded={false} onExpand={() => {}} overlay={overlay} onPoint={drawing ? point : undefined} />}
      </div>
      <div className="max-h-[45%] flex-none overflow-auto border-t border-line bg-panel p-2">
        <div className="flex flex-wrap items-center gap-2">
          {image && pages > 1 && <span className="flex items-center gap-1"><button className="btn btn-small" disabled={page <= 1} onClick={() => setPage(page - 1)}>앞</button><span className="text-sm">{page} / {last}</span><button className="btn btn-small" disabled={page >= last} onClick={() => setPage(page + 1)}>다음</button></span>}
          <button className="btn btn-small" aria-pressed={drawing} onClick={() => { setDrawing(!drawing); setFrom(null); }}>{drawing ? "그만두기" : "칸 자리 표시하기"}</button>
          <span className="text-sm text-muted" role="status">{drawing ? (from ? "이제 왼쪽 아래 모서리를 누르세요." : "정간이 있는 부분의 오른쪽 위 모서리를 누르세요.") : own.length ? "칸을 누르면 정간보의 같은 칸으로 갑니다." : "원본에서 정간이 모인 부분을 표시하면 같은 칸이 함께 강조됩니다."}</span>
        </div>
        {cur && cur.page === page && cur.score === row.id && <div className="mt-2 grid gap-1 @md:grid-cols-2"><Stepper label="세로줄 수" value={cur.cols} min={1} max={40} onChange={(cols) => edit({ cols })} /><Stepper label="한 줄의 칸 수" value={cur.rows} min={1} max={32} onChange={(rows) => edit({ rows })} /><Stepper label="첫 칸의 순서" value={cur.start + 1} min={1} max={4000} onChange={(v) => edit({ start: v - 1 })} /><button className="btn btn-small text-loop" onClick={() => { onGrids(grids.filter((_, i) => i !== pick)); setPick(null); }}>이 자리 지우기</button></div>}
      </div>
    </div>
  );
}
