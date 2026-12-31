import { useState } from "react";
import { clock } from "../lib/format";
import type { Player } from "../lib/use-player";
import { Icon } from "./ui";

const rates = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.25, 1.5, 1.75, 2];

function Seek({ p }: { p: Player }) {
  const [drag, setDrag] = useState<number | null>(null);
  const len = p.length || 1, t = drag ?? p.time;
  const pct = (v: number) => `${Math.min(100, Math.max(0, (v / len) * 100))}%`;
  const commit = () => { if (drag !== null) { p.seek(drag); setDrag(null); } };
  const { a, b, on } = p.loop;
  return (
    <div className="seek">
      <div className="rail">
        <div className="fill" style={{ width: pct(t) }} />
        {a !== null && b !== null && <div className="loop" style={{ left: pct(a), width: `${((b - a) / len) * 100}%`, opacity: on ? 0.85 : 0.35 }} />}
      </div>
      {a !== null && <div className="mark" style={{ left: pct(a) }} />}
      {b !== null && <div className="mark" style={{ left: pct(b) }} />}
      <div className="thumb" style={{ left: pct(t) }} />
      <input type="range" min={0} max={len} step={1} value={t} aria-label="재생 위치" aria-valuetext={`${clock(t * 1000)} / ${clock(len * 1000)}`}
        onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
    </div>
  );
}

export function Controls({ p, onNote }: { p: Player; onNote: () => void }) {
  const { a, b, on } = p.loop;
  const jump = (d: number) => <button className="btn px-2 text-sm sm:px-3 sm:text-base" aria-label={`${Math.abs(d)}초 ${d < 0 ? "뒤로" : "앞으로"}`} onClick={() => p.seek(p.now() / 1000 + d)}>{d < 0 ? "−" : "＋"}{Math.abs(d)}초</button>;
  return (
    <div className="controls flex flex-none flex-col gap-2 px-3 pt-1 pb-3">
      <div className="flex items-center gap-3">
        <span className="w-12 flex-none text-sm tabular-nums" data-testid="time">{clock(p.time * 1000)}</span>
        <div className="min-w-0 flex-1"><Seek p={p} /></div>
        <span className="w-12 flex-none text-right text-sm text-muted tabular-nums">{p.length ? clock(p.length * 1000) : "--:--"}</span>
      </div>
      <div className="flex items-center justify-center gap-1.5 sm:gap-2">
        <span className="roomy contents">{jump(-10)}</span>
        {jump(-5)}
        <button className="btn btn-primary min-w-[88px] text-lg sm:min-w-[104px] sm:min-h-[52px]" onClick={p.toggle}>{p.playing ? "일시정지" : "재생"}</button>
        {jump(5)}
        <span className="roomy contents">{jump(10)}</span>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button className="btn min-w-[84px] border-loop text-loop tabular-nums" onClick={p.markA}>A {a === null ? "지정" : clock(a * 1000)}</button>
        <button className="btn min-w-[84px] border-loop text-loop tabular-nums" onClick={p.markB}>B {b === null ? "지정" : clock(b * 1000)}</button>
        {b !== null && !on && <button className="btn border-loop bg-loop-soft text-loop" onClick={p.restartLoop}>다시 반복</button>}
        <button className="btn" disabled={a === null} onClick={p.clearLoop}>반복 해제</button>
        <select className="btn appearance-auto px-2" aria-label="재생 속도" value={p.rate} onChange={(e) => p.setRate(Number(e.target.value))}>
          {(rates.includes(p.rate) ? rates : [...rates, p.rate].sort((x, y) => x - y)).map((r) => <option key={r} value={r}>{r}배속</option>)}
        </select>
        <button className="btn" onClick={onNote}>메모</button>
        <button className="btn roomy" onClick={p.fullscreen}>영상 크게</button>
      </div>
      {(p.notice || on) && <p className="text-center text-sm text-loop" role="status">{p.notice || `${clock(a! * 1000)}부터 ${clock(b! * 1000)}까지 반복 중`}</p>}
    </div>
  );
}

/** 휴대전화 재생 줄. 자주 누르는 재생을 가운데 크게 두고, 구간 반복은 눌렀을 때만 펼친다 */
export function PhoneControls({ p, onMore, onNote }: { p: Player; onMore: () => void; onNote: () => void }) {
  const { a, b, on } = p.loop, [open, setOpen] = useState(a !== null);
  const jump = (d: number) => <button className="grid h-12 w-13 place-items-center rounded-xl font-bold tabular-nums active:bg-tint" aria-label={`${Math.abs(d)}초 ${d < 0 ? "뒤로" : "앞으로"}`} onClick={() => p.seek(p.now() / 1000 + d)}>{d < 0 ? "−" : "＋"}{Math.abs(d)}</button>;
  return (
    <div className="controls flex-none px-3 pb-1.5">
      <div className="flex items-center gap-2.5 text-[13px] tabular-nums">
        <span className="min-w-9" data-testid="time">{clock(p.time * 1000)}</span>
        <div className="min-w-0 flex-1"><Seek p={p} /></div>
        <span className="min-w-9 text-right text-muted">{p.length ? clock(p.length * 1000) : "--:--"}</span>
      </div>
      <div className="flex items-center justify-between">
        <button className="iconbtn w-13" aria-label="구간 반복" aria-expanded={open} aria-pressed={open || on} onClick={() => setOpen(!open)}><Icon name="repeat" /></button>
        {jump(-5)}
        <button className="grid size-14 place-items-center rounded-full bg-blue text-white active:bg-blue-dark" aria-label={p.playing ? "일시정지" : "재생"} onClick={p.toggle}><Icon name={p.playing ? "pause" : "play"} size={28} /></button>
        {jump(5)}
        <select className="h-11 w-13 appearance-none rounded-xl bg-transparent text-center text-[15px] font-bold" aria-label="재생 속도" value={p.rate} onChange={(e) => p.setRate(Number(e.target.value))}>
          {(rates.includes(p.rate) ? rates : [...rates, p.rate].sort((x, y) => x - y)).map((r) => <option key={r} value={r}>{r}배</option>)}
        </select>
        <button className="iconbtn hidden landscape:grid" aria-label="메모" onClick={onNote}><Icon name="note" /></button>
        <button className="iconbtn hidden landscape:grid" aria-label="강의 화면 설정" onClick={onMore}><Icon name="more" /></button>
      </div>
      {open && <div className="mt-1 grid grid-cols-3 gap-2 pb-1">
        <button className="btn btn-small border-loop px-1 text-loop tabular-nums" onClick={p.markA}>A {a === null ? "지정" : clock(a * 1000)}</button>
        <button className="btn btn-small border-loop px-1 text-loop tabular-nums" onClick={p.markB}>B {b === null ? "지정" : clock(b * 1000)}</button>
        {b !== null && !on ? <button className="btn btn-small bg-loop-soft px-1 text-loop" onClick={p.restartLoop}>다시 반복</button> : <button className="btn btn-small px-1" disabled={a === null} onClick={p.clearLoop}>반복 해제</button>}
      </div>}
      {p.notice && <p className="pb-1 text-center text-sm text-loop" role="status">{p.notice}</p>}
    </div>
  );
}
