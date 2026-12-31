import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.min.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { api, errorOf } from "../lib/api";
import { Failed } from "./ui";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** 교재는 문서 id 를, 개인 파일은 file:id 를 쓴다 */
export const pdfUrl = (id: string) => (id.startsWith("file:") ? `/api/v1/files/${id.slice(5)}/content` : `/api/v1/documents/${id}/content`);
export const pdfOptions = { rangeChunkSize: 1 << 18, disableStream: true, disableAutoFetch: true, wasmUrl: "/pdfjs/wasm/", cMapUrl: "/pdfjs/cmaps/", standardFontDataUrl: "/pdfjs/standard_fonts/", iccUrl: "/pdfjs/iccs/" }; // 보는 쪽만 받는다
export { pdfjs };

// 같은 교재를 쓰는 강의로 옮길 때 다시 받지 않도록 마지막 교재를 열어 둔다
// 악보와 운지 설명을 나란히 볼 때는 둘까지 열어 둔다
let opened: { id: string; task: ReturnType<typeof pdfjs.getDocument> }[] = [];
function open(id: string) {
  let o = opened.find((x) => x.id === id);
  if (!o) { o = { id, task: pdfjs.getDocument({ url: pdfUrl(id), ...pdfOptions }) }; opened.push(o); while (opened.length > 2) void opened.shift()!.task.destroy(); }
  return o.task.promise;
}
export function closePdf() {
  for (const o of opened) void o.task.destroy();
  opened = [];
}

/** 고해상도 화면에서도 휴대전화 브라우저의 캔버스 한도를 넘지 않게 한다 */
const MAX_PIXELS = 12_000_000;
type Fit = "width" | "page" | number;

interface Props {
  documentId: string; page: number; onPage: (n: number) => void; pageCount: number | null;
  start?: number; score?: number | null; expanded?: boolean; onExpand?: () => void;
  overlay?: ReactNode; onPoint?: (x: number, y: number) => void; // 쪽 안의 자리는 0~1 로 준다
}

export function PdfView({ documentId, page, onPage, pageCount, start, score, expanded, onExpand, overlay, onPoint }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scale = useRef(1);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [fit, setFit] = useState<Fit>("width");
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [attempt, setAttempt] = useState(0);
  const [typed, setTyped] = useState<string | null>(null);
  const total = doc?.numPages ?? pageCount ?? 0;

  useEffect(() => {
    let live = true;
    setDoc(null); setError(""); setBusy(true);
    open(documentId).then((d) => {
      if (!live) return;
      setDoc(d);
      if (pageCount === null && !documentId.startsWith("file:")) api("PUT", `/documents/${documentId}/page-count`, { page_count: d.numPages }).catch(() => {});
    }, async (e: Error & { status?: number }) => {
      closePdf();
      // PDF.js 는 상태 번호만 알려 주므로 이유를 한 번 물어본다
      let msg = "교재를 열지 못했습니다. PDF 파일을 확인해 주세요.";
      if (e.name !== "InvalidPDFException" && e.name !== "PasswordException") {
        const res = await fetch(pdfUrl(documentId), { headers: { range: "bytes=0-0" } }).catch(() => null);
        if (!res) msg = "서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.";
        else if (!res.ok) msg = (await errorOf(res)).message;
      }
      if (live) { setError(msg); setBusy(false); }
    });
    return () => { live = false; };
    // pageCount 는 처음 한 번 알려 줄지 판단할 때만 쓴다
  }, [documentId, attempt]);

  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!doc || !size.w || page < 1 || page > doc.numPages) return;
    let live = true;
    let task: { cancel: () => void; promise: Promise<void> } | undefined;
    setBusy(true);
    void (async () => {
      try {
        const p = await doc.getPage(page);
        if (!live) return;
        const base = p.getViewport({ scale: 1 });
        const wide = size.w / base.width;
        const s = fit === "width" ? wide : fit === "page" ? Math.min(wide, size.h / base.height) : fit;
        scale.current = s;
        const css = p.getViewport({ scale: s });
        const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (css.width * css.height)));
        // 다 그린 뒤에 바꿔 끼워 깜빡임을 막는다
        const next = document.createElement("canvas");
        next.width = Math.floor(css.width * dpr);
        next.height = Math.floor(css.height * dpr);
        task = p.render({ canvas: next, viewport: css, transform: [dpr, 0, 0, dpr, 0, 0] });
        await task.promise;
        const c = canvas.current;
        if (!live || !c) return;
        c.width = next.width; c.height = next.height;
        c.style.width = `${css.width}px`; c.style.height = `${css.height}px`; c.style.transform = "";
        c.getContext("2d")!.drawImage(next, 0, 0);
        c.dataset.page = String(page);
        next.width = 0;
        p.cleanup();
        setError(""); setBusy(false);
      } catch (e) {
        if (live && (e as Error).name !== "RenderingCancelledException") { setError("이 쪽을 그리지 못했습니다."); setBusy(false); }
      }
    })();
    return () => { live = false; task?.cancel(); };
  }, [doc, page, fit, size.w, fit === "page" ? size.h : 0, attempt]); // 너비에 맞춘 동안은 높이만 바뀌어도 다시 그리지 않는다

  useEffect(() => { box.current?.scrollTo(0, 0); }, [page, documentId]);

  const zoom = useCallback((k: number) => setFit(Math.min(6, Math.max(0.2, scale.current * k))), []);

  // 두 손가락 확대: 움직이는 동안은 그림만 늘리고, 손을 떼면 그 크기로 다시 그린다
  useEffect(() => {
    const el = box.current!;
    let from = 0, ratio = 1;
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const start = (e: TouchEvent) => { if (e.touches.length === 2) { from = dist(e); ratio = 1; } };
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !from) return;
      e.preventDefault();
      ratio = dist(e) / from;
      canvas.current!.style.transform = `scale(${ratio})`;
    };
    const end = (e: TouchEvent) => {
      if (!from || e.touches.length > 1) return;
      from = 0;
      if (Math.abs(ratio - 1) > 0.03) zoom(ratio); else canvas.current!.style.transform = "";
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => { el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", end); el.removeEventListener("touchcancel", end); };
  }, [zoom]);

  const go = (n: number) => { if (n >= 1 && (!total || n <= total)) onPage(n); };
  const commit = () => { const n = Number(typed); if (typed && Number.isInteger(n)) go(n); setTyped(null); };
  const ib = "grid size-10 flex-none @max-md:w-8 place-items-center rounded-lg font-bold hover:bg-tint disabled:opacity-40";
  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={(e) => {
      if (e.target instanceof HTMLInputElement || (e.key !== "PageDown" && e.key !== "PageUp")) return;
      e.preventDefault();
      go(page + (e.key === "PageDown" ? 1 : -1));
    }}>
      <div className="@container flex-none border-b border-line"><div className="flex flex-wrap items-center gap-x-1 px-1.5 py-1">
        <button className={ib} aria-label="이전 쪽" disabled={page <= 1} onClick={() => go(page - 1)}>‹</button>
        <label className="flex items-center gap-1 text-sm whitespace-nowrap">
          <input className="h-9 w-12 rounded-lg border border-line text-center" inputMode="numeric" aria-label="쪽 번호" value={typed ?? page} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
          / {total || "?"}
        </label>
        <button className={ib} aria-label="다음 쪽" disabled={!!total && page >= total} onClick={() => go(page + 1)}>›</button>
        {start !== undefined && start !== score && <button className="btn btn-small @max-md:px-2" aria-pressed={page === start} onClick={() => go(start)}>이론</button>}
        {score && <button className="btn btn-small @max-md:px-2" aria-pressed={page === score} onClick={() => go(score)}>악보</button>}
        <span className="ml-auto flex items-center">
          {/* 좁은 자리에서는 두 손가락 확대를 쓴다 */}
          <span className="contents @max-md:hidden">
            <button className={ib} aria-label="축소" onClick={() => zoom(1 / 1.2)}>−</button>
            <button className={ib} aria-label="확대" onClick={() => zoom(1.2)}>＋</button>
          </span>
          <button className="btn btn-small @max-md:px-2" aria-label={fit === "width" ? "한 쪽 보기" : "너비 맞춤"} onClick={() => setFit(fit === "width" ? "page" : "width")}>{fit === "width" ? "한 쪽" : "너비"}</button>
          {onExpand && <button className={`${ib} ml-1`} aria-label={expanded ? "전체화면 끝내기" : "악보 전체화면"} title={expanded ? "전체화면 끝내기" : "악보 전체화면"} onClick={onExpand}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d={expanded ? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"} />
            </svg>
          </button>}
        </span>
      </div></div>
      {error && <div className="p-3"><Failed message={error} retry={() => setAttempt((n) => n + 1)} /></div>}
      <div ref={box} className="sheet relative min-h-0 flex-1" tabIndex={0} aria-label={`교재 ${page}쪽`} aria-busy={busy}>
        <div className="relative mx-auto w-fit" onClick={(e) => { const r = canvas.current!.getBoundingClientRect(); onPoint?.((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}><canvas ref={canvas} hidden={!!error} />{!busy && overlay}</div>
        {busy && !error && <p className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-panel px-4 py-1 text-sm text-muted" role="status">교재를 여는 중입니다</p>}
      </div>
    </div>
  );
}
