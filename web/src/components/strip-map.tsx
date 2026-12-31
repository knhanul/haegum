import { useMemo, useRef } from "react";
import type { Score } from "../music/model";

export type Tone = "mine" | "new" | "ask" | "";
/**
 * 악보 띠. 곡 전체의 가락을 한 줄로 줄여 보인다. 어디쯤인지, 어디를 되풀이하는지, 어느 음의 운지를 아직 정하지 않았는지 한눈에 읽는다.
 * 눌러서 옮겨 가고, 끌어서 구간을 고른다.
 */
export function StripMap({ score, range, now, onPick, onRange, tone, weak, label = "곡 전체 가락", className = "", part = 0 }: { score: Score; range?: { from: number; to: number } | null; now?: number; onPick?: (m: number) => void; onRange?: (a: number, b: number) => void; tone?: (id: string) => Tone; weak?: number[]; label?: string; className?: string; part?: number }) {
  const box = useRef<HTMLDivElement>(null), down = useRef<{ m: number; x: number } | null>(null), n = score.measures.length;
  const lines = useMemo(() => {
    const notes = score.notes.filter((x) => x.part === part && x.midi !== null && !x.chord && !x.grace), lo = Math.min(...notes.map((x) => x.midi!)), hi = Math.max(...notes.map((x) => x.midi!), lo + 1);
    const out: Record<string, string> = {};
    for (const x of notes) { const m = score.measures[x.measure], a = x.measure + x.at / (m.len || 1), w = Math.max(0.06, x.dur / (m.len || 1) - 0.05), y = 34 - ((x.midi! - lo) / (hi - lo)) * 28, k = tone?.(x.id) ?? ""; out[k] = `${out[k] ?? ""}M${a.toFixed(3)} ${y.toFixed(1)}h${w.toFixed(3)}`; }
    return out;
  }, [score, tone, part]);
  const at = (x: number) => { const r = box.current!.getBoundingClientRect(); return Math.min(n - 1, Math.max(0, Math.floor(((x - r.left) / r.width) * n))); };
  const name = (i: number) => `${score.measures[i]?.label}마디`;
  const step = n > 120 ? 16 : n > 48 ? 8 : 4;
  return (
    <div ref={box} className={`strip-map ${className}`} role="slider" tabIndex={0} aria-label={label} aria-valuemin={1} aria-valuemax={n} aria-valuenow={(now ?? range?.from ?? 0) + 1} aria-valuetext={now !== undefined && now >= 0 ? name(now) : range ? `${name(range.from)}부터 ${name(range.to)}까지` : name(0)} data-testid="strip-map"
      onKeyDown={(e) => { const d = { ArrowLeft: -1, ArrowRight: 1, PageUp: -8, PageDown: 8 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); onPick?.(Math.min(n - 1, Math.max(0, (now ?? range?.from ?? 0) + d))); }}
      onPointerDown={(e) => { down.current = { m: at(e.clientX), x: e.clientX }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { const s = down.current; if (s && onRange && Math.abs(e.clientX - s.x) > 6) { const m = at(e.clientX); onRange(Math.min(s.m, m), Math.max(s.m, m)); } }}
      onPointerUp={(e) => { const s = down.current; down.current = null; if (s && (!onRange || Math.abs(e.clientX - s.x) <= 6)) onPick?.(s.m); }} onPointerCancel={() => { down.current = null; }}>
      <svg viewBox={`0 0 ${n} 40`} preserveAspectRatio="none" aria-hidden="true">
        {Array.from({ length: Math.floor((n - 1) / step) }, (_, i) => <line key={i} className="bar" x1={(i + 1) * step} x2={(i + 1) * step} y1="0" y2="40" vectorEffect="non-scaling-stroke" />)}
        {weak?.map((m) => <rect key={m} className="weak" x={m} width="1" y="0" height="40" />)}
        {range && <><rect className="sel" x={range.from} width={range.to - range.from + 1} y="0" height="40" /><path className="edge" d={`M${range.from} 0v40M${range.to + 1} 0v40`} strokeWidth="2" vectorEffect="non-scaling-stroke" /></>}
        {Object.entries(lines).map(([k, path]) => <path key={k} className={k ? `n-${k}` : "n"} d={path} fill="none" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />)}
        {now !== undefined && now >= 0 && <line className="now" x1={now + 0.5} x2={now + 0.5} y1="0" y2="40" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  );
}
