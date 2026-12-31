import { useEffect, useMemo, useRef } from "react";
import type { Song } from "../audio/song";

const FINE = 200; // 1초에 담는 봉우리 수
export const peaksOf = (s: Song) => { const w = Math.max(1, Math.round(s.rate / FINE)), x = s.ch[0], out = new Float32Array(Math.ceil(x.length / w)); let top = 0.05; for (let i = 0; i < out.length; i++) { let m = 0; for (let k = i * w; k < (i + 1) * w && k < x.length; k += 2) m = Math.max(m, Math.abs(x[k])); out[i] = m; if (m > top) top = m; } for (let i = 0; i < out.length; i++) out[i] /= top; return { p: out, per: s.rate / w }; };

export interface Bar { visit: number; ms: number; name: string; set: boolean } // set: 직접 맞춘 마디
interface Props { song: Song; bars: Bar[]; sel: number; at: () => number; onSeek: (ms: number) => void; onMove: (visit: number, ms: number) => void; onPick: (visit: number) => void }
/**
 * 음원의 물결 위에 마디줄을 세운 그림. 위의 큰 칸은 지금 자리의 몇 초를, 아래 띠는 곡 전체를 보인다.
 * 굵은 마디줄은 직접 맞춘 곳이고 가는 줄은 그 사이를 나눈 곳이다. 줄을 끌면 그 자리에 맞춘다.
 */
export function SongWave({ song, bars, sel, at, onSeek, onMove, onPick }: Props) {
  const big = useRef<HTMLCanvasElement>(null), all = useRef<HTMLCanvasElement>(null), wave = useMemo(() => peaksOf(song), [song]), view = useRef({ from: 0, span: 8000 }), drag = useRef<{ visit: number; x: number; moved: boolean; ms: number } | null>(null);
  const live = useRef({ bars, sel, at }); live.current = { bars, sel, at };
  const end = song.sec * 1000;
  useEffect(() => {
    let raf = 0;
    const css = (k: string) => getComputedStyle(document.documentElement).getPropertyValue(k).trim(), fit = (c: HTMLCanvasElement) => { const r = Math.min(3, devicePixelRatio), w = c.clientWidth, h = c.clientHeight; if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); } const g = c.getContext("2d")!; g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h }; };
    const body = (g: CanvasRenderingContext2D, w: number, mid: number, tall: number, a: number, b: number) => { g.beginPath(); for (let x = 0; x < w; x++) { const i = Math.floor(((a + ((b - a) * x) / w) / 1000) * wave.per), j = Math.max(i + 1, Math.floor(((a + ((b - a) * (x + 1)) / w) / 1000) * wave.per)); let m = 0; for (let k = Math.max(0, i); k < j && k < wave.p.length; k++) m = Math.max(m, wave.p[k]); if (m > 0) g.rect(x, mid - Math.max(0.5, m * tall), 1, Math.max(1, m * tall * 2)); } g.fill(); };
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!big.current || !all.current) return;
      const { bars, sel, at } = live.current, t = at(), v = view.current, ink = css("--c-ink"), blue = css("--c-blue"), muted = css("--c-muted"), loop = css("--c-loop"), edge = css("--c-edge"), dim = css("--c-silk");
      v.span = Math.max(4000, big.current.clientWidth * 9);
      if (!drag.current) v.from = Math.min(Math.max(-500, t - v.span * 0.35), Math.max(-500, end + 500 - v.span));
      { const { g, w, h } = fit(big.current), x = (ms: number) => ((ms - v.from) / v.span) * w;
        g.fillStyle = dim; body(g, w, 24 + (h - 24) / 2, (h - 30) / 2, v.from, v.from + v.span);
        g.font = `600 12px ${getComputedStyle(document.body).fontFamily}`; g.textBaseline = "middle";
        let last = -99;
        for (const b of bars) { const ms = drag.current?.visit === b.visit ? drag.current.ms : b.ms, p = x(ms); if (p < -40 || p > w + 40) continue; const on = b.visit === sel, hard = b.set || drag.current?.visit === b.visit; g.fillStyle = on ? blue : hard ? ink : edge; g.fillRect(p - (hard ? 1 : 0.5), 22, hard ? 2 : 1, h - 22); if (p - last > 26 || on) { const tw = g.measureText(b.name).width; if (hard || on) { g.beginPath(); g.roundRect(p - tw / 2 - 6, 2, tw + 12, 19, 4); g.fill(); g.fillStyle = css("--c-panel"); } else g.fillStyle = muted; g.fillText(b.name, p - tw / 2, 12); last = p; } }
        g.fillStyle = loop; g.fillRect(x(t) - 1, 22, 2, h - 22); }
      { const { g, w, h } = fit(all.current), x = (ms: number) => (ms / end) * w;
        g.fillStyle = css("--c-blue-soft"); g.fillRect(x(v.from), 0, x(v.span), h);
        g.fillStyle = muted; body(g, w, h / 2, h / 2 - 3, 0, end);
        g.fillStyle = blue; for (const b of bars) if (b.set) g.fillRect(x(b.ms) - 0.5, h - 6, 1.5, 6);
        g.fillStyle = loop; g.fillRect(x(t) - 1, 0, 2, h); }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [wave, end]);
  const msAt = (e: React.PointerEvent) => { const r = big.current!.getBoundingClientRect(); return view.current.from + ((e.clientX - r.left) / r.width) * view.current.span; };
  return <div className="song-wave">
    <canvas ref={big} className="song-wave-big" data-testid="song-wave" aria-label="음원 물결과 마디줄. 마디줄을 끌어 맞춥니다" role="img"
      onPointerDown={(e) => { const ms = msAt(e), near = (view.current.span / big.current!.clientWidth) * (e.pointerType === "touch" ? 16 : 7), b = bars.reduce<Bar | null>((a, x) => (Math.abs(x.ms - ms) < Math.abs((a?.ms ?? Infinity) - ms) ? x : a), null); e.currentTarget.setPointerCapture(e.pointerId); drag.current = b && Math.abs(b.ms - ms) < near ? { visit: b.visit, x: e.clientX, moved: false, ms: b.ms } : null; if (!drag.current) onSeek(Math.min(end, Math.max(0, ms))); }}
      onPointerMove={(e) => { const d = drag.current; if (d && (d.moved || Math.abs(e.clientX - d.x) > 3)) { d.moved = true; d.ms = Math.min(end, Math.max(0, msAt(e))); } }}
      onPointerUp={() => { const d = drag.current; drag.current = null; if (!d) return; if (d.moved) onMove(d.visit, d.ms); else onPick(d.visit); }} onPointerCancel={() => { drag.current = null; }} />
    <canvas ref={all} className="song-wave-all" aria-label="음원 전체" role="slider" aria-valuemin={0} aria-valuemax={Math.round(song.sec)} aria-valuenow={Math.round(at() / 1000)} tabIndex={0}
      onKeyDown={(e) => { const d = { ArrowLeft: -1000, ArrowRight: 1000, PageUp: -10000, PageDown: 10000 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); onSeek(Math.min(end, Math.max(0, at() + d))); }}
      onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); onSeek(((e.clientX - r.left) / r.width) * end); }} />
  </div>;
}
