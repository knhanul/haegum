import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import type { Note, Score } from "../music/model";
import { pulseOf } from "../music/model";
import { solfege, yulName, yulOf } from "../music/names";
import type { Show } from "../lib/prefs";
import type { Annotation } from "../lib/types";
import { Failed, Loading } from "./ui";

export interface SheetHandle { light: (ids: string[], measure: number) => void; reveal: (measure: number) => void; turn?: (d: 1 | -1) => void }
interface Props {
  xml: string; score: Score; zoom: number; show: Show[]; marks: Annotation[]; hwang: number; follow: boolean;
  range?: { from: number; to: number } | null; hide?: { from: number; to: number } | null; selected?: string[]; flagged?: number[]; preserve?: boolean; over?: Map<string, Over>; flow?: boolean; onHold?: (id: string) => void; // flow: 줄을 바꾸지 않고 옆으로 잇는다
  onNote?: (id: string, e: React.MouseEvent) => void; onMeasure?: (m: number, e: React.MouseEvent) => void; ref?: Ref<SheetHandle>;
}
/** 음 위에 겹쳐 적는 운지. mine 은 확정한 것, new 는 근거가 충분한 추천, ask 는 고를 것이 있는 추천, held 는 보류 */
export interface Over { text: string; tone: "mine" | "new" | "ask" | "held"; lock?: boolean; note?: string }
interface Box { x: number; y: number; w: number; h: number }
interface Placed { notes: Map<string, { x: number; top: number; bottom: number; low: number }>; measures: Map<string, Box>; h: number; w: number }

/** Verovio 를 화면마다 하나씩 띄운다. 크기가 커서 악보를 열 때만 받는다 */
export function useVerovio() {
  const ref = useRef<{ call: (m: Record<string, unknown>) => Promise<any>; end: () => void } | null>(null);
  if (!ref.current) {
    let w: Worker | null = null, n = 0;
    const wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
    ref.current = {
      call: (m) => new Promise((ok, no) => {
        if (!w) {
          w = new Worker(new URL("./verovio.worker.ts", import.meta.url), { type: "module" });
          w.onmessage = (e) => { const r = wait.get(e.data.id); wait.delete(e.data.id); if (e.data.error) r?.no(new Error(e.data.error)); else r?.ok(e.data); };
          w.onerror = () => { wait.forEach((r) => r.no(new Error("악보를 그리는 프로그램을 받지 못했습니다."))); wait.clear(); w = null; };
        }
        wait.set(++n, { ok, no });
        w.postMessage({ ...m, id: n });
      }),
      end: () => { w?.terminate(); w = null; wait.clear(); },
    };
  }
  useEffect(() => () => ref.current!.end(), []);
  return ref.current;
}

export function Sheet(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const v = useVerovio();
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<{ xml: string; pages: number; where: number[]; key: number; ratio: number; flow: boolean } | null>(null);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const [peek, setPeek] = useState<number | null>(null);
  const lit = useRef<{ ids: string[]; m: number }>({ ids: [], m: -1 });
  const rows = p.show.length;

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setWidth((w) => (Math.abs(w - el.clientWidth) > 4 ? el.clientWidth : w)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = Math.round((width < 600 ? 38 : 48) * p.zoom);
  const roomy = p.show.some((s) => s === "solfege" || s === "yul" || s === "beat") ? 1 : 0;
  useEffect(() => {
    if (!width) return;
    let live = true;
    const w = Math.round((width * 100) / scale), flow = !!p.flow, h = Math.round(w * 0.7) + 600 + roomy * 300;
    const t = setTimeout(() => {
      v.call({ op: "load", xml: p.xml, width: w, height: h, scale, measures: p.score.measures.map((m) => m.id), flow }).then((r) => {
        if (live) { setError(""); setView((o) => ({ xml: p.xml, pages: r.pages, where: r.where, key: (o?.key ?? 0) + 1, ratio: h / w, flow })); }
      }, (e: Error) => { if (live) setError(e.message); });
    }, 30);
    return () => { live = false; clearTimeout(t); };
  }, [v, p.xml, width, scale, roomy, tries, p.flow]);

  const find = (id: string) => box.current?.querySelector(`.sheet-page [id="${CSS.escape(id)}"]`);
  const paint = () => {
    box.current?.querySelectorAll(".lit").forEach((e) => e.classList.remove("lit"));
    for (const id of lit.current.ids) find(id)?.classList.add("lit");
  };
  const scrollTo = (m: number) => {
    const el = box.current, page = view?.where[m];
    if (!el || !page) return;
    const target = find(p.score.measures[m].id) ?? el.querySelector(`[data-page="${page}"]`);
    if (!target) return;
    const r = target.getBoundingClientRect(), b = el.getBoundingClientRect(), top = r.top - b.top;
    if (view?.flow) { const left = r.left - b.left; if (left < 40 || left + Math.min(r.width, 200) > b.width * 0.6) el.scrollTo({ left: el.scrollLeft + left - Math.min(90, b.width * 0.12), behavior: "smooth" }); return; }
    if (top < 8 || r.bottom - b.top > b.height * 0.72) el.scrollTo({ top: el.scrollTop + top - Math.min(60, b.height * 0.12), behavior: "smooth" });
  };
  // 구간을 정해 연 악보는 그 마디부터 보인다. 쪽을 그린 뒤에야 자리를 알 수 있어 잠깐 기다린다
  const start = p.range?.from ?? 0, first = useRef(false);
  useEffect(() => {
    if (!view || first.current || start <= 0) return;
    first.current = true;
    const t = [60, 400, 1000].map((ms) => setTimeout(() => { if (lit.current.m < 0) scrollTo(start); }, ms));
    return () => t.forEach(clearTimeout);
  }, [view]);
  useImperativeHandle(p.ref, () => ({
    light: (ids, m) => { const moved = m !== lit.current.m; lit.current = { ids, m }; paint(); if (moved && m >= 0 && p.follow) scrollTo(m); },
    turn: (d) => { const e = box.current; if (e) e.scrollBy(view?.flow ? { left: d * e.clientWidth * 0.8, behavior: "smooth" } : { top: d * e.clientHeight * 0.85, behavior: "smooth" }); },
    reveal: (m) => { setPeek(m); setTimeout(() => setPeek(null), 2500); },
  }));

  const byNote = useMemo(() => { const m = new Map<string, Annotation[]>(); for (const a of p.marks) if (a.anchor.note) m.set(a.anchor.note, [...(m.get(a.anchor.note) ?? []), a]); return m; }, [p.marks]);
  if (error) return <div className="p-4"><Failed message={error} retry={() => { setError(""); setTries((n) => n + 1); }} /></div>;
  // 세로 스크롤바 자리는 늘 비워 둔다. 생겼다 없어지면 폭이 바뀌어 악보를 끝없이 다시 그린다
  return (
    <div ref={box} className={`score-scroll relative h-full overflow-x-auto overflow-y-scroll bg-panel ${p.over?.size ? "pt-6" : ""}`} data-testid="sheet" tabIndex={0} aria-label="악보" style={{ "--rows": rows } as React.CSSProperties}>
      {!view && <div className="p-4"><Loading what="악보를 그리는 중입니다" /></div>}
      {view && Array.from({ length: view.pages }, (_, i) => (
        <SheetPage key={`${view.key}-${i}`} n={i + 1} ratio={view.ratio} flow={view.flow ? scale / 100 : 0} root={box} load={() => v.call({ op: "page", page: i + 1 })} onReady={paint} p={p} peek={peek} byNote={byNote}
          measures={p.score.measures.filter((m) => view.where[m.index] === i + 1).map((m) => m.index)} />
      ))}
    </div>
  );
}

function SheetPage({ n, ratio, flow, root, load, onReady, p, measures, byNote, peek }: { n: number; ratio: number; flow: number; root: React.RefObject<HTMLDivElement | null>; load: () => Promise<{ svg: string }>; onReady: () => void; p: Props; measures: number[]; byNote: Map<string, Annotation[]>; peek: number | null }) {
  const el = useRef<HTMLDivElement>(null), holder = useRef<HTMLDivElement>(null), held = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [near, setNear] = useState(n <= 2);
  useEffect(() => {
    // 화면 가까이 온 쪽만 그린다. 긴 악보에서도 처음이 빠르다
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setNear(true); }, { root: root.current, rootMargin: "120% 0px" });
    io.observe(el.current!);
    return () => io.disconnect();
  }, [root]);
  useEffect(() => {
    if (!near) return;
    let live = true;
    void load().then(({ svg }) => {
      if (!live || !holder.current) return;
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
      doc.querySelectorAll("style, script, foreignObject").forEach((x) => x.remove());
      const node = document.importNode(doc.documentElement, true);
      if (flow) { const v = node.getAttribute("viewBox")?.split(/\s+/).map(Number) ?? []; if (v[2]) { const w = parseFloat(node.getAttribute("width") ?? "0") || v[2] * flow, room = root.current?.clientHeight ?? 0, tall = (w * v[3]) / v[2], k = room && tall ? Math.min(2.2, Math.max(1, (room * 0.92) / tall)) : 1; el.current!.style.width = `${Math.round(w * k)}px`; } } else el.current!.style.width = "";
      node.removeAttribute("width"); node.removeAttribute("height");
      holder.current.replaceChildren(node);
      const b = holder.current.getBoundingClientRect(), notes: Placed["notes"] = new Map(), ms: Placed["measures"] = new Map();
      const px = (v: number) => (v / b.width) * 100, py = (v: number) => (v / b.height) * 100;
      for (const mi of measures) {
        const m = node.querySelector(`[id="${CSS.escape(p.score.measures[mi].id)}"]`);
        if (!m) continue;
        const staff = Array.from(m.querySelectorAll("g.staff"));
        const first = staff[0]?.querySelector("path")?.getBoundingClientRect(), last = Array.from(staff.at(-1)?.querySelectorAll(":scope > path") ?? []).at(-1)?.getBoundingClientRect();
        const r = first ?? m.getBoundingClientRect(), bottom = last?.bottom ?? r.bottom;
        ms.set(p.score.measures[mi].id, { x: px(r.left - b.left), y: py(r.top - b.top), w: px(r.width), h: py(bottom - r.top) });
        for (const s of staff) {
          const lines = Array.from(s.querySelectorAll(":scope > path")).map((x) => x.getBoundingClientRect()), t = lines[0]?.top ?? r.top, l = lines.at(-1)?.bottom ?? r.bottom;
          for (const g of Array.from(s.querySelectorAll("g.note"))) {
            const head = (g.querySelector(".notehead") ?? g).getBoundingClientRect(), all = g.closest("g.chord, g.beam")?.getBoundingClientRect() ?? g.getBoundingClientRect();
            const own = g.getBoundingClientRect();
            notes.set(g.id, { x: px((head.left + head.right) / 2 - b.left), top: py(Math.min(t, own.top, g.closest("g.beam") ? all.top : own.top) - b.top), bottom: py(Math.max(l, own.bottom, g.closest("g.beam") ? all.bottom : own.bottom) - b.top), low: py(l - b.top) });
          }
        }
      }
      setPlaced({ notes, measures: ms, w: b.width, h: b.height });
      onReady();
    }, () => {});
    return () => { live = false; };
  }, [near]);
  const click = (e: React.MouseEvent) => {
    const t = e.target as Element, note = t.closest("g.note, g.rest, g.mRest"), m = t.closest("g.measure");
    if (note && p.onNote) return p.onNote(note.id, e);
    if (p.onNote) { // 음표 머리는 작으므로 손끝이 조금 빗나가도 가장 가까운 음을 고른다
      let best = 22, id = "";
      for (const h of Array.from(holder.current!.querySelectorAll("g.note .notehead"))) { const r = h.getBoundingClientRect(), d = Math.hypot((r.left + r.right) / 2 - e.clientX, (r.top + r.bottom) / 2 - e.clientY); if (d < best) { best = d; id = h.closest("g.note")!.id; } }
      if (id) return p.onNote(id, e);
    }
    if (m) return p.onMeasure?.(p.score.measures.findIndex((x) => x.id === m.id), e);
    // 줄 사이 빈 곳을 눌러도 가까운 마디로 본다
    const b = holder.current!.getBoundingClientRect(), x = ((e.clientX - b.left) / b.width) * 100, y = ((e.clientY - b.top) / b.height) * 100;
    for (const [id, r] of placed?.measures ?? []) if (x >= r.x && x <= r.x + r.w && y > r.y - r.h && y < r.y + r.h * 2) return p.onMeasure?.(p.score.measures.findIndex((q) => q.id === id), e);
  };
  return (
    <div ref={el} data-page={n} className="sheet-page relative" style={placed ? undefined : { aspectRatio: `1 / ${ratio}` }} onClick={(e) => { if (held.current) { held.current = false; return; } click(e); }}
      onPointerDown={(e) => { if (!p.onHold || e.pointerType === "mouse") return; const t = e.target as Element, x = e.clientX, y = e.clientY; held.current = false; clearTimeout(timer.current); timer.current = setTimeout(() => { let best = 30, id = t.closest("g.note")?.id ?? ""; if (!id) for (const h of Array.from(holder.current!.querySelectorAll("g.note .notehead"))) { const r = h.getBoundingClientRect(), d = Math.hypot((r.left + r.right) / 2 - x, (r.top + r.bottom) / 2 - y); if (d < best) { best = d; id = h.closest("g.note")!.id; } } if (id) { held.current = true; p.onHold!(id); } }, 480); }}
      onPointerMove={(e) => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 4) clearTimeout(timer.current); }} onPointerUp={() => clearTimeout(timer.current)} onPointerCancel={() => clearTimeout(timer.current)} onContextMenu={(e) => { if (p.onHold && held.current) e.preventDefault(); }}>
      {placed && measures.map((i) => {
        const r = placed.measures.get(p.score.measures[i].id);
        if (!r) return null;
        const inside = p.range && i >= p.range.from && i <= p.range.to, flag = p.flagged?.includes(i), weak = p.show.includes("weak") && p.marks.some((a) => a.kind === "weak" && a.anchor.m !== undefined && i >= a.anchor.m && i <= (a.anchor.to ?? a.anchor.m));
        return (inside || flag || weak) && <i key={i} aria-hidden="true" className={`pointer-events-none absolute ${flag ? "bg-warn-soft" : weak ? "bg-bad-soft" : "bg-blue-soft/70"}`} style={{ left: `${r.x}%`, width: `${r.w}%`, top: `calc(${r.y}% - 10px)`, height: `calc(${r.h}% + 20px)` }} />;
      })}
      <div ref={holder} className="sheet-svg relative" />
      {placed && <Labels p={p} placed={placed} measures={measures} byNote={byNote} />}
      {placed && p.hide && measures.filter((i) => i >= p.hide!.from && i <= p.hide!.to && i !== peek).map((i) => {
        const r = placed.measures.get(p.score.measures[i].id);
        return r && <button key={i} type="button" aria-label={`가린 ${p.score.measures[i].label}마디`} className="veil absolute rounded-lg border border-line bg-tint text-sm font-semibold text-muted" style={{ left: `${r.x}%`, width: `${r.w}%`, top: `calc(${r.y}% - 34px)`, height: `calc(${r.h}% + 68px)` }} onClick={(e) => { e.stopPropagation(); p.onMeasure?.(i, e); }}>{p.score.measures[i].label}</button>;
      })}
      {p.selected?.map((id) => { const q = placed?.notes.get(id); return q && <i key={id} aria-hidden="true" className="pointer-events-none absolute w-6 -translate-x-1/2 rounded-md border-2 border-blue" style={{ left: `${q.x}%`, top: `calc(${q.top}% - 6px)`, height: `calc(${q.bottom - q.top}% + 12px)` }} />; })}
    </div>
  );
}

const sign: Record<string, string> = { pull: "⊓", push: "∨" };
const bowWord: Record<string, string> = { pull: "당기기", push: "밀기" };
/** 음 위와 아래에 겹쳐 적는 표시. 원본 악보 파일은 바꾸지 않는다 */
function Labels({ p, placed, measures, byNote }: { p: Props; placed: Placed; measures: number[]; byNote: Map<string, Annotation[]> }) {
  const on = (s: Show) => p.show.includes(s);
  const here = useMemo(() => { const set = new Set(measures); return p.score.notes.filter((n) => set.has(n.measure)); }, [p.score, measures.join()]);
  // 운지 표시가 옆 음과 겹치면 겹치지 않을 만큼 위로 올린다
  const rise = useMemo(() => {
    const out = new Map<string, number>(), done: { a: number; b: number; y: number }[] = [];
    for (const { n, q } of here.flatMap((n) => { const q = placed.notes.get(n.id); return p.over?.has(n.id) && q ? [{ n, q }] : []; })) {
      const x = (q.x / 100) * placed.w, half = Math.max(19, [...p.over!.get(n.id)!.text].length * 7.4 + 6) / 2 + 1, base = ((100 - q.top) / 100) * placed.h + 4; let y = base;
      for (let i = 0; i < 5; i++) { const hit = done.slice(-6).find((d) => d.a < x + half && d.b > x - half && Math.abs(d.y - y) < 20); if (!hit) break; y = hit.y + 20.5; }
      done.push({ a: x - half, b: x + half, y }); out.set(n.id, y - base);
    }
    return out;
  }, [here, placed, p.over]);
  const text = (list: Annotation[] | undefined, k: string) => list?.find((a) => a.kind === k)?.data.v;
  return (
    <>
      {here.map((n: Note) => {
        const q = placed.notes.get(n.id), list = byNote.get(n.id);
        if (!q || n.midi === null) return null;
        const finger = on("finger") ? text(list, "finger") : undefined, str = text(list, "string") ?? n.string, bow = on("bow") ? text(list, "bow") : undefined;
        const pos = on("position") ? text(list, "position") : undefined, orn = on("ornament") ? text(list, "ornament") : undefined, y = yulOf(n.midi, p.hwang);
        const under = n.part > 0 || n.chord ? [] : [on("solfege") && solfege(n.midi, p.score.measures[n.measure].fifths), on("yul") && yulName(y.i, y.oct)].filter(Boolean) as string[];
        return (
          <span key={n.id} className="contents">
            {p.over?.has(n.id) && (() => { const v = p.over!.get(n.id)!; return <span className={`fing-over fing-${v.tone}`} style={{ left: `${q.x}%`, bottom: `calc(${100 - q.top}% + ${(finger || bow || pos || orn ? 24 : 4) + (rise.get(n.id) ?? 0)}px)` }} title={v.note}>{v.text}{v.lock && <i aria-label="잠금" />}</span>; })()}
            {(finger || bow || pos || orn || (on("string") && text(list, "string"))) && (
              <span className="mark-above" style={{ left: `${q.x}%`, bottom: `calc(${100 - q.top}% + 3px)` }}>
                {pos && <b className="text-[11px] text-muted">{pos}</b>}
                {orn && <b className="text-loop">{orn}</b>}
                {bow && <b title={bowWord[bow]}>{sign[bow] ?? bow}</b>}
                {finger ? <b className={`fing ${on("string") && str === "in" ? "ring" : ""}`} title={str === "in" ? "안줄" : str === "out" ? "바깥줄" : undefined}>{finger}</b> : on("string") && str && <b className="text-[11px]">{str === "in" ? "안" : "밖"}</b>}
              </span>
            )}
            {under.length > 0 && <span className="mark-below" style={{ left: `${q.x}%`, top: `calc(${q.bottom}% + 2px)` }}>{under.map((t, i) => <span key={i}>{t}</span>)}</span>}
          </span>
        );
      })}
      {on("beat") && measures.flatMap((mi) => {
        const m = p.score.measures[mi], u = pulseOf(m), lead = m.implicit ? m.nominal - m.len : 0;
        return here.filter((n) => n.measure === mi && n.part === 0 && !n.chord && !n.grace && Math.abs((n.at + lead) / u - Math.round((n.at + lead) / u)) < 0.01).map((n) => { const q = placed.notes.get(n.id); return q && <span key={`b${n.id}`} className="mark-below text-[11px] text-muted" style={{ left: `${q.x}%`, top: `calc(${q.bottom}% + ${on("solfege") || on("yul") ? (on("solfege") && on("yul") ? 36 : 20) : 2}px)` }}>{Math.round((n.at + lead) / u) + 1}</span>; });
      })}
      {p.marks.filter((a) => a.anchor.m !== undefined && !a.anchor.note && measures.includes(a.anchor.m) && ((a.kind === "memo" && on("memo")) || (a.kind === "section" && on("section")))).map((a) => {
        const r = placed.measures.get(p.score.measures[a.anchor.m!].id);
        return r && <span key={a.id} className={`absolute max-w-48 truncate rounded px-1.5 text-xs font-semibold ${a.kind === "memo" ? "bg-warn-soft text-warn" : "bg-solid text-white"}`} style={{ left: `${r.x}%`, bottom: `calc(${100 - r.y}% + 30px)` }} title={a.data.v}>{a.data.v}</span>;
      })}
      {on("memo") && here.map((n) => { const m = text(byNote.get(n.id), "memo"), q = placed.notes.get(n.id); return m && q && <span key={`m${n.id}`} className="absolute max-w-48 truncate rounded bg-warn-soft px-1.5 text-xs font-semibold text-warn" style={{ left: `${q.x}%`, bottom: `calc(${100 - q.top}% + 34px)` }} title={m}>{m}</span>; })}
      {on("slur") && p.marks.filter((a) => a.kind === "slur").map((a) => {
        const s = placed.notes.get(a.anchor.note ?? ""), e = placed.notes.get(String(a.data.end ?? ""));
        return s && e && e.x > s.x && Math.abs(e.low - s.low) < 1 && <i key={a.id} aria-label="한 활" className="pointer-events-none absolute h-2 rounded-t-full border-2 border-b-0 border-blue" style={{ left: `${s.x}%`, width: `${e.x - s.x}%`, bottom: `calc(${100 - Math.min(s.top, e.top)}% + 22px)` }} />;
      })}
    </>
  );
}
