import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { hanName, tokId, type Jeonggan, type Tok } from "../music/jeonggan";
import { solfege, yulMidi, yulName } from "../music/names";
import type { SheetHandle } from "./sheet";

interface Props {
  doc: Jeonggan; zoom: number; hangul: boolean; range?: { from: number; to: number } | null; hide?: boolean; follow: boolean; selected?: { c: number; k: number } | null; sol?: boolean; strokes?: Map<number, string>;
  onCell?: (c: number, k: number, e: React.MouseEvent) => void; ref?: Ref<SheetHandle>;
}
const mark: Record<string, string> = { pull: "⊓", push: "∨" };

/** 오른쪽 열에서 왼쪽으로, 위에서 아래로 읽는다 */
export function JeongganView({ doc, zoom, hangul, range, hide, follow, selected, sol, strokes, onCell, ref }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef(-1);
  useEffect(() => { if (selected) box.current?.querySelector(`[data-col="${selected.c}"]`)?.scrollIntoView({ inline: "nearest", block: "nearest" }); }, [selected?.c]);
  useImperativeHandle(ref, () => ({
    light: (ids, m) => {
      const el = box.current;
      if (!el) return;
      el.querySelectorAll(".lit").forEach((x) => x.classList.remove("lit"));
      for (const id of ids) el.querySelector(`[data-tok="${id}"]`)?.classList.add("lit");
      if (m !== last.current && m >= 0 && follow) { last.current = m; el.querySelector(`[data-col="${m}"]`)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }); }
    },
    reveal: (m) => { const c = box.current?.querySelector(`[data-col="${m}"]`); c?.classList.remove("hidden-col"); setTimeout(() => c?.classList.add("hidden-col"), 2500); },
  }));
  const groupEnd = new Set<number>();
  doc.groups.reduce((a, g) => { groupEnd.add(a + g - 1); return a + g; }, 0);
  const token = (t: Tok) => {
    if (t.k === "hold") return <span className="text-muted">—</span>;
    if (t.k === "rest") return <span className="text-muted">△</span>;
    const h = hanName(t);
    return <>{hangul ? yulName(t.i!, t.o!) : <>{h.mark && <span className="oct">{h.mark}</span>}{h.han}</>}{t.orn && <sup className="ml-0.5 font-sans text-[0.6em] text-loop">{t.orn}</sup>}</>;
  };
  return (
    <div ref={box} className="h-full overflow-auto bg-white" data-testid="jeonggan" tabIndex={0} aria-label="정간보">
      <div className="jg" style={{ "--jg": `${76 * zoom}px`, "--jgh": `${62 * zoom}px`, fontSize: `${(hangul ? 17 : 21) * zoom}px` } as React.CSSProperties}>
        {doc.columns.map((c, ci) => (
          <div key={ci} className="flex flex-col items-center gap-1">
            <span className="text-sm font-semibold text-muted">{ci + 1}각</span>
            <div className={`jg-col ${hide ? "hidden-col" : ""}`} data-col={ci}>
              {c.cells.map((cell, k) => (
                <div key={k} data-cell={`${ci}-${k}`} role={onCell ? "button" : undefined} aria-label={`${ci + 1}각 ${k + 1}정간 ${cell.flat().map((t) => (t.k === "note" ? yulName(t.i!, t.o!) : t.k === "rest" ? "쉼" : "이어짐")).join(" ")}`}
                  className={`jg-cell ${groupEnd.has(k) ? "group" : ""} ${range && ci >= range.from && ci <= range.to ? "in" : ""} ${selected?.c === ci && selected.k === k ? "sel" : ""}`} onClick={(e) => onCell?.(ci, k, e)}>
                  {cell.map((row, r) => (
                    <div key={r} className="jg-row" style={cell.length > 2 || row.length > 2 ? { fontSize: `${Math.min(cell.length > 2 ? 2.2 / cell.length : 1, row.length > 2 ? 2.4 / row.length : 1)}em` } : undefined}>{row.map((t, i) => (
                      <span key={i} className="jg-tok" data-tok={tokId(ci, k, r, i)}>
                        {token(t)}
                        {t.k === "note" && (t.fin || t.bow || sol) && <sub className="ml-0.5 font-sans text-[0.5em] text-blue-dark">{t.bow ? mark[t.bow] : ""}{t.fin}{sol ? solfege(yulMidi(t.i!, t.o!, doc.hwang), -2) : ""}</sub>}
                      </span>))}</div>
                  ))}
                  {strokes?.get(k) && <span className="pointer-events-none absolute right-0.5 bottom-0 font-sans text-[0.5em] font-semibold text-loop">{strokes.get(k)}</span>}
                </div>
              ))}
            </div>
            {c.words && <span className="max-w-24 text-center text-sm">{c.words}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
