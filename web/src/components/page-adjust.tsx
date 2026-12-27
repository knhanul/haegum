import { useEffect, useRef, useState } from "react";
import { applyView, estimateTilt, fullCorners, rotated } from "../lib/image";
import type { FileView } from "../lib/types";
import { Loading } from "./ui";

export interface Source { draw: CanvasImageSource; w: number; h: number }
/** 사진이나 쪽의 방향, 네 꼭짓점, 기울기, 대비를 손으로 맞춘다. 원본은 바꾸지 않고 설정만 남긴다 */
export function PageAdjust({ load, view, onChange }: { load: () => Promise<Source>; view: FileView; onChange: (v: FileView) => void }) {
  const holder = useRef<HTMLDivElement>(null), out = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<Source | null>(null), [error, setError] = useState(""), [show, setShow] = useState(false), [box, setBox] = useState({ w: 1, h: 1 });
  useEffect(() => { let live = true; load().then((s) => { if (live) setSrc(s); }, () => { if (live) setError("이 쪽을 열지 못했습니다."); }); return () => { live = false; }; }, []);
  const corners = view.corners ?? fullCorners;
  useEffect(() => {
    if (!src) return;
    const c = applyView(src.draw, src.w, src.h, { rotate: view.rotate, tilt: view.tilt }, 1000);
    c.className = "block h-auto max-h-[62dvh] max-w-full";
    holder.current?.replaceChildren(c);
    const m = () => setBox({ w: c.clientWidth, h: c.clientHeight });
    m();
    const ro = new ResizeObserver(m); ro.observe(c);
    return () => ro.disconnect();
  }, [src, view.rotate, view.tilt]);
  useEffect(() => {
    if (!src || !show) return;
    const t = setTimeout(() => { const c = applyView(src.draw, src.w, src.h, view, 1100, true); c.className = "block h-auto max-h-[62dvh] max-w-full border border-line"; out.current?.replaceChildren(c); }, 150);
    return () => clearTimeout(t);
  }, [src, view, show]);
  const drag = (i: number) => (e: React.PointerEvent) => {
    const el = e.currentTarget, r = holder.current!.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    let now = corners;
    const move = (m: Event) => { const p = m as PointerEvent, x = Math.min(1, Math.max(0, (p.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (p.clientY - r.top) / r.height)); now = now.map((c, k) => (k === i ? [x, y] : c)) as [number, number][]; onChange({ ...view, corners: now }); };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => el.removeEventListener("pointermove", move), { once: true });
  };
  const nudge = (i: number) => (e: React.KeyboardEvent) => { const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key]; if (!d) return; e.preventDefault(); onChange({ ...view, corners: corners.map((c, k) => (k === i ? [Math.min(1, Math.max(0, c[0] + d[0] * 0.005)), Math.min(1, Math.max(0, c[1] + d[1] * 0.005))] : c)) as [number, number][] }); };
  const auto = () => { if (!src) return; const c = applyView(src.draw, src.w, src.h, { rotate: view.rotate }, 1000); onChange({ ...view, tilt: Math.round((-estimateTilt(c, c.width, c.height) + Number.EPSILON) * 100) / 100 || 0 }); };
  if (error) return <p className="notice" role="alert">{error}</p>;
  return (
    <div className="grid gap-3">
      {!src && <Loading />}
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="relative mx-auto h-fit w-fit touch-none select-none">
          <div ref={holder} />
          {src && <svg className="pointer-events-none absolute inset-0" width={box.w} height={box.h} aria-hidden="true"><polygon points={corners.map(([x, y]) => `${x * box.w},${y * box.h}`).join(" ")} fill="rgb(2 110 248 / 8%)" stroke="#026ef8" strokeWidth="2" /></svg>}
          {src && corners.map(([x, y], i) => <button key={i} type="button" aria-label={["왼쪽 위", "오른쪽 위", "오른쪽 아래", "왼쪽 아래"][i] + " 꼭짓점"} className="absolute size-11 -translate-1/2 cursor-grab touch-none" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} onPointerDown={drag(i)} onKeyDown={nudge(i)}><i className="mx-auto block size-5 rounded-full border-2 border-white bg-blue shadow" /></button>)}
        </div>
        {show && <div className="mx-auto w-fit"><div ref={out} /><p className="mt-1 text-center text-sm text-muted">보정한 모습</p></div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-small" onClick={() => onChange({ ...view, rotate: (rotated(view) + 90) % 360, corners: undefined })}>오른쪽으로 돌리기</button>
        <button type="button" className="btn btn-small" onClick={auto}>기울기 자동 맞춤</button>
        <label className="flex items-center gap-2 text-sm">기울기<input type="range" min={-8} max={8} step={0.1} value={view.tilt ?? 0} onChange={(e) => onChange({ ...view, tilt: Number(e.target.value) })} className="h-10 w-28 accent-blue" /><span className="w-12 tabular-nums">{(view.tilt ?? 0).toFixed(1)}도</span></label>
        <label className="flex items-center gap-2 text-sm">대비<input type="range" min={0} max={1} step={0.1} value={view.contrast ?? 0} onChange={(e) => onChange({ ...view, contrast: Number(e.target.value) })} className="h-10 w-24 accent-blue" /></label>
        <button type="button" className="btn btn-small" onClick={() => onChange({})}>처음대로</button>
        <button type="button" className="btn btn-small" aria-pressed={show} onClick={() => setShow(!show)}>{show ? "보정한 모습 닫기" : "보정한 모습 보기"}</button>
      </div>
    </div>
  );
}
export async function imageSource(url: string): Promise<Source> { const img = new Image(); img.src = url; await img.decode(); return { draw: img, w: img.naturalWidth, h: img.naturalHeight }; }
