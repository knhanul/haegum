import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { pdfjs, pdfOptions, pdfUrl } from "../components/pdf-view";
import { useVerovio } from "../components/sheet";
import { Failed, Icon, Loading, Page, useTitle } from "../components/ui";
import { api, get, getText, useGet } from "../lib/api";
import { applyView } from "../lib/image";
import { useWakeLock } from "../lib/keys";
import { useRemote, useStand } from "../lib/link";
import type { Analysis, Setlist } from "../lib/shop";
import type { Score } from "../lib/types";
import { melodyFirst, partOnly } from "../music/arrange";
import { readScore } from "../music/model";

interface Stroke { p: number[]; c: string; w: number }
interface Ink { layer: string; page: number; strokes: Stroke[]; version: number }
interface Book { layer: string; pages: number; draw: (page: number, el: HTMLElement) => Promise<void> }
const inks = [["#1f3f8f", "파랑"], ["#b5391f", "빨강"], ["#222222", "검정"], ["#e0b400", "형광"]] as const;
const sizes = { s: 2150, m: 1700, l: 1350 } as const; // 종이 폭. 작을수록 음표가 크다
const isLow = () => innerWidth > innerHeight && innerHeight < 500; // 눕힌 휴대폰
type Size = keyof typeof sizes;
const sizeNames: Record<Size, string> = { s: "작게", m: "보통으로", l: "크게" };

/** 연주할 때 쓰는 악보. 종이처럼 쪽이 고정되어 있어 펜으로 적은 것이 늘 같은 자리에 있다 */
export default function StandPage() {
  const { id = "" } = useParams(), [params] = useSearchParams(), nav = useNavigate(), setId = params.get("set"), at = Number(params.get("at") ?? 0);
  const { data: s, error } = useGet<Score>(`/scores/${id}`), lists = useGet<Setlist[]>(setId ? "/setlists" : null), list = lists.data?.find((x) => x.id === setId);
  const song = list?.items[at], next = list?.items[at + 1], prev = at > 0 ? list?.items[at - 1] : undefined, vrv = useVerovio();
  const [book, setBook] = useState<Book | null>(null), [err, setErr] = useState(""), [page, setPage] = useState(1), [bare, setBare] = useState(false), [pen, setPen] = useState(false), [finger, setFinger] = useState(false), [color, setColor] = useState<string>(inks[0][0]), [erase, setErase] = useState(false);
  const [size, setSize] = useState<Size>(() => { const v = localStorage.getItem("haegum.stand"); return v === "s" || v === "l" ? v : "m"; }), [solo, setSolo] = useState(true), [wide, setWide] = useState(() => innerWidth > innerHeight), [low, setLow] = useState(isLow), [two, setTwo] = useState<boolean | null>(null);
  const spread = !low && (two ?? wide), step = spread ? 2 : 1, root = useRef<HTMLElement>(null), box = useRef<HTMLDivElement>(null), full = !!document.fullscreenElement, [, tick] = useState(0);
  useTitle(song?.title ?? s?.piece_title ?? "보면대"); useWakeLock(true);
  useEffect(() => { const f = () => { setWide(innerWidth > innerHeight); setLow(isLow()); }, g = () => tick((n) => n + 1); addEventListener("resize", f); document.addEventListener("fullscreenchange", g); return () => { removeEventListener("resize", f); document.removeEventListener("fullscreenchange", g); }; }, []);

  useEffect(() => {
    if (!s) return;
    let live = true, end = () => {};
    setBook(null); setErr("");
    void (async () => {
      if (s.version_id) {
        const [raw, info] = await Promise.all([getText(`/versions/${s.version_id}/xml`), get<{ analysis: Analysis }>(`/versions/${s.version_id}/info`).catch(() => null)]);
        let xml = melodyFirst(raw, info?.analysis.melody ?? 0);
        if (solo) xml = partOnly(xml, 0);
        const k = sizes[size], r = await vrv.call({ op: "load", xml, width: k, height: Math.round((k * 297) / 210), scale: 40, measures: readScore(xml).measures.map((m) => m.id).filter(Boolean), paper: true });
        if (live) setBook({ layer: `${s.version_id}:${size}${solo ? "" : ":all"}`, pages: r.pages, draw: async (p, el) => { const x = await vrv.call({ op: "page", page: p }); const doc = new DOMParser().parseFromString(x.svg, "image/svg+xml"); doc.querySelectorAll("style, script, foreignObject").forEach((q) => q.remove()); const node = document.importNode(doc.documentElement, true); node.setAttribute("width", "100%"); node.setAttribute("height", "100%"); el.replaceChildren(node); } });
      } else if (s.format === "image") {
        const files = s.files;
        if (live) setBook({ layer: "page", pages: files.length, draw: (p, el) => new Promise((ok, no) => { const img = new Image(), f = files[p - 1]; img.onload = () => { const c = applyView(img, img.naturalWidth, img.naturalHeight, f.view, 2400); c.style.cssText = "width:100%;height:100%;object-fit:contain"; el.replaceChildren(c); ok(); }; img.onerror = () => no(new Error("사진을 열지 못했습니다.")); img.src = `/api/v1/files/${f.file_id}/content`; }) });
      } else {
        const task = pdfjs.getDocument({ url: pdfUrl(s.document_id ?? `file:${s.files[0]?.file_id}`), ...pdfOptions }); end = () => void task.destroy();
        const d = await task.promise, first = s.start_page ?? 1, last = Math.min(d.numPages, s.end_page ?? d.numPages);
        if (live) setBook({ layer: "page", pages: last - first + 1, draw: async (p, el) => { const pg = await d.getPage(first + p - 1), v = pg.getViewport({ scale: 1 }), box = el.getBoundingClientRect(), vp = pg.getViewport({ scale: Math.min(box.width / v.width, box.height / v.height) * Math.min(2.5, devicePixelRatio || 1) }), c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height; c.style.cssText = "width:100%;height:100%;object-fit:contain"; await pg.render({ canvas: c, viewport: vp }).promise; el.replaceChildren(c); } });
      }
    })().catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; end(); };
  }, [s, size, solo, vrv]);
  useEffect(() => { setPage(1); }, [id, at]);
  useEffect(() => { box.current?.scrollTo(0, 0); }, [page, book]);
  useEffect(() => { if (book && page > book.pages) setPage(book.pages); }, [book, page]);

  const open = (k: number) => { const x = list?.items[k]; if (x) nav(`/stand/${x.score_id}?set=${setId}&at=${k}`, { replace: true }); };
  const turn = (d: number) => {
    if (!book) return;
    // 눕힌 휴대폰에서는 폭에 맞춰 크게 보이고, 한 쪽을 다 내려간 다음에 넘긴다
    const b = box.current; if (low && b && (d > 0 ? b.scrollTop + b.clientHeight < b.scrollHeight - 8 : b.scrollTop > 8)) { b.scrollBy({ top: d * b.clientHeight * 0.8, behavior: "smooth" }); return; } const p = page + d * step; if (p > book.pages) { if (next) open(at + 1); } else if (p < 1) { if (page > 1) setPage(1); else if (prev) open(at - 1); } else setPage(p);
  };
  const go = useRef(turn); go.current = turn;
  const far = useRemote(), name = song?.title ?? s?.piece_title ?? "";
  useStand(far.room?.host && book ? { page: "stand", title: name, piece_id: s?.piece_id ?? null, score_id: id, version_id: null, label: `${book.pages}쪽 가운데 ${page}쪽`, from: page, to: page, last: book.pages, bpm: 0, base: 0, playing: "idle", mode: "보면대", rounds: 0, round: 0, measure: -1, click: false, recording: false, sec: 0, rate: 0 } : null, 0, (c) => { if (c.do === "page" || c.do === "next" || c.do === "prev") turn(c.do === "prev" || Number(c.v) < 0 ? -1 : 1); });
  useEffect(() => { const f = (e: KeyboardEvent) => { const d = ["PageDown", "ArrowRight", "ArrowDown", "Space", "Enter"].includes(e.code) ? 1 : ["PageUp", "ArrowLeft", "ArrowUp"].includes(e.code) ? -1 : 0; if (!d || ((e.code === "Space" || e.code === "Enter") && (e.target as HTMLElement).closest?.("button, a"))) return; e.preventDefault(); go.current(d); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);

  const ink = useInk(id, book?.layer), down = useRef<{ x: number; y: number; t: number; id: number } | null>(null);
  const pages = book ? [page, ...(spread && page < book.pages ? [page + 1] : [])] : [];
  if (error || err) return <Page title="보면대" back={s ? `/pieces/${s.piece_id}` : "/scores"}><Failed message={error || err} /></Page>;
  return (
    <main ref={root} className="stand" data-bare={bare ? "yes" : "no"} data-low={low ? "yes" : "no"} data-pen={pen ? "yes" : "no"}>
      <header className="stand-bar">
        <button className="iconbtn" aria-label="보면대 닫기" onClick={() => nav(setId ? `/setlists?id=${setId}` : s ? `/pieces/${s.piece_id}` : "/scores")}><Icon name="back" /></button>
        <h1 className="song min-w-0 flex-1 truncate text-lg">{song?.title ?? s?.piece_title}{list && <span className="ml-2 font-sans text-sm font-normal text-muted">{list.name} {at + 1}/{list.items.length}</span>}</h1>
        {s?.version_id && <select className="field field-small w-auto" aria-label="악보 크기" value={size} onChange={(e) => { localStorage.setItem("haegum.stand", e.target.value); setSize(e.target.value as Size); }}><option value="s">작게</option><option value="m">보통</option><option value="l">크게</option></select>}
        {s?.version_id && <button className="btn btn-small phone:hidden" aria-pressed={!solo} onClick={() => setSolo(!solo)}>반주 함께</button>}
        <button className="btn btn-small phone:hidden" hidden={low} aria-pressed={spread} onClick={() => setTwo(!spread)}>두 쪽</button>
        <button className="btn btn-small" aria-pressed={pen} onClick={() => { setPen(!pen); setErase(false); }}><Icon name="pen" size={18} />필기</button>
        <button className="iconbtn" aria-label={full ? "전체화면 끝내기" : "전체화면"} onClick={() => void (full ? document.exitFullscreen() : root.current?.requestFullscreen?.())?.catch(() => {})}><Icon name="full" /></button>
      </header>
      <div ref={box} className="stand-pages" data-testid="stand-pages"
        onPointerDown={(e) => { if (e.pointerType === "pen" || (pen && finger)) return; down.current = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId }; }}
        onPointerUp={(e) => { const d = down.current; down.current = null; if (!d || d.id !== e.pointerId) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) return turn(dx < 0 ? 1 : -1); if (Math.hypot(dx, dy) > 14 || Date.now() - d.t > 600) return; const r = e.currentTarget.getBoundingClientRect(), k = (e.clientX - r.left) / r.width; if (k > 0.68) turn(1); else if (k < 0.32) turn(-1); else setBare(!bare); }}>
        {!book && <div className="m-auto"><Loading what="악보를 펴는 중입니다" /></div>}
        {book && pages.map((p) => <Leaf key={`${book.layer}${p}`} book={book} page={p} strokes={ink.of(p)} live={pen} finger={pen && finger} color={color} erase={erase} onDraw={(st) => ink.put(p, st)} />)}
      </div>
      <footer className="stand-bar stand-foot">
        {pen ? <>
          <div className="flex gap-1" role="group" aria-label="펜 색">{inks.map(([c, n]) => <button key={c} className="iconbtn" aria-label={n} aria-pressed={color === c && !erase} onClick={() => { setColor(c); setErase(false); }}><span className="size-6 rounded-full" style={{ background: c, outline: color === c && !erase ? "2px solid var(--c-blue)" : "none", outlineOffset: 3 }} /></button>)}</div>
          <button className="btn btn-small" aria-pressed={erase} onClick={() => setErase(!erase)}><Icon name="eraser" size={18} />지우개</button>
          <button className="btn btn-small" disabled={!pages.some((p) => ink.of(p).length)} onClick={() => ink.undo(pages)}><Icon name="undo" size={18} />되돌리기</button>
          <button className="btn btn-small" aria-pressed={finger} onClick={() => setFinger(!finger)}>손가락으로 쓰기</button>
        </> : <>
          <button className="btn btn-small" disabled={!low && page <= 1 && !prev} onClick={() => turn(-1)}>{page <= 1 && prev ? `앞 곡: ${prev.title}` : "이전 쪽"}</button>
          <span className="min-w-24 text-center tabular-nums" role="status">{book ? `${page}${pages.length > 1 ? `, ${page + 1}` : ""} / ${book.pages}쪽` : ""}</span>
          <button className="btn btn-small" disabled={!book || (!low && page + step > book.pages && !next)} onClick={() => turn(1)}>{book && page + step > book.pages && next ? `다음 곡: ${next.title}` : "다음 쪽"}</button>
        </>}
        {!pen && !ink.msg && ink.others.length > 0 && !pages.some((p) => ink.of(p).length) && (() => { const [, z, all] = ink.others[0].split(":") as [string, Size, string?]; return <button className="btn btn-small" onClick={() => { localStorage.setItem("haegum.stand", z); setSize(z); setSolo(!all); }}>{sizeNames[z]} 볼 때 적은 필기 보기</button>; })()}
        {ink.msg && <span className="text-sm text-warn" role="status">{ink.msg}</span>}
      </footer>
      {song?.note && !bare && <p className="absolute right-3 bottom-16 max-w-xs rounded-lg bg-warn-soft px-3 py-2 text-sm">{song.note}</p>}
    </main>
  );
}

function Leaf({ book, page, strokes, live, finger, color, erase, onDraw }: { book: Book; page: number; strokes: Stroke[]; live: boolean; finger: boolean; color: string; erase: boolean; onDraw: (s: Stroke[]) => void }) {
  const el = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), cur = useRef<number[] | null>(null), [err, setErr] = useState(""), now = useRef(strokes);
  now.current = strokes;
  const paint = useCallback(() => {
    const c = cv.current; if (!c) return;
    const r = c.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1); c.width = r.width * k; c.height = r.height * k;
    const x = c.getContext("2d")!; x.lineCap = x.lineJoin = "round";
    for (const s of [...now.current, ...(cur.current && !erase ? [{ p: cur.current, c: color, w: color === "#e0b400" ? 0.022 : 0.0032 }] : [])]) { x.globalAlpha = s.w > 0.01 ? 0.35 : 1; x.strokeStyle = s.c; x.lineWidth = s.w * c.width; x.beginPath(); for (let i = 0; i < s.p.length; i += 2) x[i ? "lineTo" : "moveTo"](s.p[i] * c.width, s.p[i + 1] * c.height); if (s.p.length === 2) x.lineTo(s.p[0] * c.width + 0.5, s.p[1] * c.height); x.stroke(); }
  }, [color, erase]);
  useEffect(() => { let on = true; book.draw(page, el.current!).catch((e: Error) => { if (on) setErr(e.message); }); return () => { on = false; }; }, [book, page]);
  useEffect(paint, [paint, strokes]);
  useEffect(() => { const o = new ResizeObserver(paint); o.observe(cv.current!); return () => o.disconnect(); }, [paint]);
  const spot = (e: React.PointerEvent): [number, number] => { const r = cv.current!.getBoundingClientRect(); return [Math.round(((e.clientX - r.left) / r.width) * 1e4) / 1e4, Math.round(((e.clientY - r.top) / r.height) * 1e4) / 1e4]; };
  const mine = (e: React.PointerEvent) => e.pointerType === "pen" || (live && (finger || e.pointerType === "mouse"));
  const rub = (x: number, y: number) => { const left = now.current.filter((s) => { for (let i = 0; i < s.p.length; i += 2) if (Math.hypot(s.p[i] - x, (s.p[i + 1] - y) * 1.41) < 0.016) return false; return true; }); if (left.length !== now.current.length) { now.current = left; onDraw(left); } };
  return (
    <div className="stand-page" style={{ aspectRatio: "210 / 297" }} data-page={page}>
      <div ref={el} className="sheet-svg engrave h-full w-full text-ink" />
      {err && <div className="p-4"><Failed message={err} /></div>}
      <canvas ref={cv} className="ink" aria-hidden="true"
        onPointerDown={(e) => { if (!mine(e)) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); const [x, y] = spot(e); cur.current = [x, y]; if (erase) rub(x, y); else paint(); }}
        onPointerMove={(e) => { if (!cur.current || !mine(e)) return; const [x, y] = spot(e), p = cur.current; if (erase) return rub(x, y); if (Math.hypot(p[p.length - 2] - x, p[p.length - 1] - y) < 0.0015 || p.length > 3000) return; p.push(x, y); paint(); }}
        onPointerUp={(e) => { const p = cur.current; if (!p) return; e.stopPropagation(); cur.current = null; if (!erase) onDraw([...now.current, { p, c: color, w: color === "#e0b400" ? 0.022 : 0.0032 }]); }}
        onPointerCancel={() => { cur.current = null; paint(); }} />
    </div>
  );
}

/** 필기는 적는 대로 서버에 둔다. 다른 기기에서 먼저 고쳤으면 두 필기를 합친다 */
function useInk(score: string, layer: string | undefined) {
  const [all, setAll] = useState<Ink[]>([]), [msg, setMsg] = useState(""), wait = useRef(new Map<string, ReturnType<typeof setTimeout>>()), ref = useRef(all);
  ref.current = all;
  useEffect(() => { get<Ink[]>(`/scores/${score}/ink`).then(setAll, () => {}); }, [score]);
  const find = (page: number) => ref.current.find((x) => x.layer === layer && x.page === page);
  const save = useCallback(async (layer: string, page: number, again = false): Promise<void> => {
    const k = ref.current.find((x) => x.layer === layer && x.page === page); if (!k) return;
    try { const r = await api<{ version: number }>("PUT", `/scores/${score}/ink`, k); setMsg(""); setAll((l) => l.map((x) => (x.layer === layer && x.page === page ? { ...x, version: r.version } : x))); }
    catch (e) {
      if ((e as { status?: number }).status === 409 && !again) { const other = (await get<Ink[]>(`/scores/${score}/ink`)).find((x) => x.layer === layer && x.page === page), have = new Set(k.strokes.map((s) => JSON.stringify(s))), one = { ...k, version: other?.version ?? 0, strokes: [...(other?.strokes ?? []).filter((s) => !have.has(JSON.stringify(s))), ...k.strokes] }; ref.current = ref.current.map((x) => (x === k ? one : x)); setAll(ref.current); return save(layer, page, true); }
      setMsg("필기를 아직 저장하지 못했습니다. 연결되면 다시 저장합니다."); const key = `${layer}|${page}`; clearTimeout(wait.current.get(key)); wait.current.set(key, setTimeout(() => void save(layer, page), 8000));
    }
  }, [score]);
  const put = (page: number, strokes: Stroke[]) => { if (!layer) return; const k = find(page), n = k ? { ...k, strokes } : { layer, page, strokes, version: 0 }, l = [...ref.current.filter((x) => x !== k), n]; ref.current = l; setAll(l); const key = `${layer}|${page}`; clearTimeout(wait.current.get(key)); wait.current.set(key, setTimeout(() => void save(layer, page), 700)); };
  const map = useMemo(() => new Map(all.filter((x) => x.layer === layer).map((x) => [x.page, x.strokes])), [all, layer]);
  const others = [...new Set(all.filter((x) => x.layer !== layer && x.strokes.length && layer?.includes(":") && x.layer.split(":")[0] === layer.split(":")[0]).map((x) => x.layer))];
  return { of: (p: number) => map.get(p) ?? none, others, put, msg, undo: (pages: number[]) => { const p = [...pages].reverse().find((x) => (map.get(x) ?? []).length); if (p) put(p, map.get(p)!.slice(0, -1)); } };
}
const none: Stroke[] = [];
