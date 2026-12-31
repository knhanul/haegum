import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { usePhone } from "../lib/phone";
import { Glyph } from "./glyph";

export const Loading = ({ what = "불러오는 중입니다" }: { what?: string }) => <p className="notice" role="status">{what}</p>;

export function Failed({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="notice flex flex-wrap items-center justify-between gap-3" role="alert">
      <span>{message}</span>
      {retry && <button className="btn btn-small" onClick={retry}>다시 시도</button>}
    </div>
  );
}

export function Bar({ percent, label }: { percent: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-rail">
      <div className="h-full rounded-full bg-blue" style={{ width: `${percent}%` }} />
    </div>
  );
}

export function Star({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label="즐겨찾기" title="즐겨찾기" onClick={onClick} className="grid size-11 flex-none place-items-center rounded-xl hover:bg-tint">
      <svg viewBox="0 0 24 24" width="22" height="22" fill={on ? "var(--color-star)" : "none"} stroke={on ? "var(--color-star)" : "var(--color-muted)"} strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />
      </svg>
    </button>
  );
}

const roots = ["/", "/scores", "/record", "/instrument", "/more"];
const parents: [RegExp, string][] = [[/^\/(pieces|scores|convert)\//, "/scores"], [/^\/recordings\//, "/record"], [/^\/videos/, "/lessons"], [/^\/arrange\//, "/arrange"], [/^\/(import|arrange|compare|setlists)/, "/scores"], [/^\/drills/, "/basics"], [/^\/(lessons|basics|jangdan|dictionary)/, "/instrument"], [/^\/(my|journal|settings|tune|link|remote|offline)/, "/more"]];

/** back 을 주면 첫 화면이 아니라는 뜻이다. 주소를 바로 열어 돌아갈 곳이 없을 때 그곳으로 간다 */
export function Page({ title, children, actions, back }: { title: string; children: ReactNode; actions?: ReactNode; back?: string }) {
  useTitle(title);
  const phone = usePhone(), { pathname } = useLocation(), nav = useNavigate();
  if (phone) {
    const root = !back && roots.includes(pathname), up = back ?? parents.find(([r]) => r.test(pathname))?.[1] ?? "/";
    return (
      <main className="phone-page">
        <header className={`appbar ${pathname === "/" ? "cover" : ""}`}>
          {pathname === "/" && <><i className="staff" aria-hidden="true"><b /><b /><b /><b /><b /></i><Glyph name="clef" size={46} /></>}
          {!root && <button className="iconbtn -ml-2" aria-label="뒤로" onClick={() => void (((history.state as { idx?: number } | null)?.idx ?? 0) > 0 ? nav(-1) : nav(up))}><Icon name="back" /></button>}
          <h1 className={root ? "text-[23px]" : "text-lg"}>{title}</h1>
          {actions}
        </header>
        <div className="px-4 pt-3">{children}</div>
      </main>
    );
  }
  return (
    <main className="desk">
      <header className="desk-bar"><h1>{title}</h1><span className="flex-1" />{actions}</header>
      <div className="desk-body"><div className="desk-page">{children}</div></div>
    </main>
  );
}

/** PC 의 작업 화면. 가운데 작업 영역과 양옆 칸이 따로 움직인다 */
export function Desk({ title, tools, left, right, foot, children, sub }: { title: ReactNode; sub?: ReactNode; tools?: ReactNode; left?: ReactNode; right?: ReactNode; foot?: ReactNode; children: ReactNode }) {
  return (
    <main className="desk">
      <header className="desk-bar"><h1>{title}</h1>{sub && <span className="truncate text-sm text-muted">{sub}</span>}<span className="flex-1" />{tools}</header>
      <div className="desk-panes">{left && <aside className="pane pane-left">{left}</aside>}<section className="pane pane-main">{children}</section>{right && <aside className="pane pane-right">{right}</aside>}</div>
      {foot && <footer className="desk-foot">{foot}</footer>}
    </main>
  );
}

export function useTitle(title: string) {
  useEffect(() => { document.title = `${title} · 누니 뮤직`; }, [title]);
}

/** 손잡이를 아래로 끌면 닫고, 위로 끌면 넓힌다. 끄는 동안 창이 손을 따라온다 */
export function useDrag(box: { readonly current: HTMLElement | null }, down: () => void, up?: () => void) {
  return (e: PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest("button:not(.grab), a, input, select")) return;
    const el = e.currentTarget, y = e.clientY, b = box.current;
    let d = 0;
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => { d = m.clientY - y; if (b) b.style.translate = `0 ${Math.max(0, d)}px`; };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => { el.removeEventListener("pointermove", move); if (b) b.style.translate = ""; if (d > 70) down(); else if (d < -40) up?.(); }, { once: true });
  };
}

/** 브라우저 confirm 대신 쓰는 확인 창 */
export function Confirm({ text, yes, onYes, onClose }: { text: string; yes: string; onYes: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), phone = usePhone();
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} className={phone ? "bottom-sheet" : "m-auto w-[min(92vw,380px)] rounded-2xl p-6 backdrop:bg-black/50"}>
      <div className={phone ? "p-5" : "contents"}>
        <p>{text}</p>
        <div className={phone ? "mt-5 grid grid-cols-2 gap-2" : "mt-5 flex justify-end gap-2"}>
          <button className="btn" onClick={() => ref.current?.close()}>그만두기</button>
          <button className="btn btn-primary" onClick={() => { onYes(); ref.current?.close(); }}>{yes}</button>
        </div>
      </div>
    </dialog>
  );
}

/** PC 에서는 가운데 창, 휴대전화에서는 아래에서 올라오는 창 */
export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), phone = usePhone(), drag = useDrag(ref, () => ref.current?.close());
  useEffect(() => { ref.current?.showModal(); }, []);
  if (phone) return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="bottom-sheet" onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <div className="sheet-head" onPointerDown={drag}><i className="grabber" /><h2 className="text-lg">{title}</h2><button className="iconbtn -mr-2 text-muted" aria-label="닫기" onClick={() => ref.current?.close()}><Icon name="close" /></button></div>
      <div className="sheet-body">{children}</div>
    </dialog>
  );
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className={`m-auto max-h-[90dvh] overflow-auto rounded-2xl p-5 backdrop:bg-black/50 sm:p-6 ${wide ? "w-[min(96vw,860px)]" : "w-[min(94vw,480px)]"}`}>
      <div className="mb-4 flex items-center justify-between gap-3"><h2 className="text-xl">{title}</h2><button className="btn btn-small" onClick={() => ref.current?.close()}>닫기</button></div>
      {children}
    </dialog>
  );
}
/** 숫자를 단추로 바꾸고, 직접 적을 수도 있다 */
export function Stepper({ label, value, onChange, min, max, step = 1, unit = "", hideLabel }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string; hideLabel?: boolean }) {
  const [typed, setTyped] = useState<string | null>(null);
  const set = (v: number) => onChange(Math.min(max, Math.max(min, Math.round(v * 100) / 100)));
  const commit = () => { if (typed !== null && typed.trim() !== "" && Number.isFinite(Number(typed))) set(Number(typed)); setTyped(null); };
  return (
    <div className="flex items-center justify-between gap-2" role="group" aria-label={label}>
      {!hideLabel && <span className="font-medium">{label}</span>}
      <span className="flex items-center gap-1">
        <button type="button" className="step" aria-label={`${label} 줄이기`} disabled={value <= min} onClick={() => set(value - step)}>−</button>
        <input className="h-10 w-14 rounded-lg border border-line text-center font-semibold tabular-nums" inputMode="decimal" aria-label={label} value={typed ?? value} onChange={(e) => setTyped(e.target.value.replace(/[^\d.-]/g, ""))} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
        {unit && <span className="text-sm whitespace-nowrap text-muted">{unit}</span>}
        <button type="button" className="step" aria-label={`${label} 늘리기`} disabled={value >= max} onClick={() => set(value + step)}>＋</button>
      </span>
    </div>
  );
}
/** strip 을 주면 휴대전화에서는 한 줄로 옆으로 민다. 고른 것이 보이는 자리에서 시작한다 */
export function Chips<T extends string | number>({ label, options, value, onChange, strip }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void; strip?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const e = box.current, a = strip && e?.querySelector<HTMLElement>("[aria-pressed=true]"); if (e && a) e.scrollLeft = a.offsetLeft - e.offsetLeft - 60; }, [strip]);
  return <div ref={box} className={`flex gap-1.5 ${strip ? "flex-wrap strip phone:-mx-4 phone:flex-nowrap phone:overflow-x-auto phone:px-4" : "flex-wrap"}`} role="group" aria-label={label}>{options.map(([k, name]) => <button key={k} type="button" className="chip chip-small phone:flex-none" aria-pressed={k === value} onClick={() => onChange(k)}>{name}</button>)}</div>;
}
export function Check({ label, on, onChange, hint }: { label: string; on: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return <label className="check flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 flex-none accent-blue" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{label}{hint && <span className="block text-sm text-muted">{hint}</span>}</span></label>;
}
export function Level({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return <label className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-2 text-sm"><span>{label}</span><input type="range" min={0} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-10 w-full accent-blue" /><span className="text-right tabular-nums">{Math.round(value * 100)}</span></label>;
}
const paths = {
  tune: "M8 3v8a4 4 0 0 0 8 0V3M12 15v6M4 6v3M20 6v3", back: "M15 5l-7 7 7 7", close: "M6 6l12 12M18 6L6 18", plus: "M12 5v14M5 12h14", more: "M5 12h.01M12 12h.01M19 12h.01", right: "M9 5l7 7-7 7", filter: "M4 7h16M7 12h10M10 17h4", search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.5 16.5L20 20",
  home: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z", basics: "M9 3v7a3 3 0 0 0 6 0V3M12 13v8", score: "M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z", lesson: "M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM10 9v6l5-3z", journal: "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4M8 14.5l2.5 2.5 5-4.5",
  bow: "M4 19L19 4M4 19c6 1 14-7 15-15M4 19l-1 2", scale: "M4 20v-4h4v-4h4V8h4V4h4", ear: "M7 10a5 5 0 0 1 10 0c0 4-4 4.5-4 8a3 3 0 0 1-5 2M10 10a2 2 0 0 1 4 0c0 1.5-1.5 2-1.5 3.5", metronome: "M9 3h6l4 18H5zM12 15l6-9M7 15h10", piano: "M4 5h16v14H4zM9.3 5v14M14.7 5v14M8 5v7h2.6V5M13.4 5v7H16V5", jangdan: "M4 6c3 2 5 4 8 4s5-2 8-4v12c-3-2-5-4-8-4s-5 2-8 4zM4 6v12M20 6v12",
  view: "M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z", list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01", note: "M5 4h14v10l-5 6H5zM19 14h-5v6M8 8h8M8 12h5", check: "M5 12.5l4.5 4.5L19 7.5",
  dict: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6", list2: "M4 6h10M4 12h10M4 18h7M18 9v9M15 15l3 3 3-3", link: "M9 7H6a4 4 0 0 0 0 10h3M15 7h3a4 4 0 0 1 0 10h-3M8 12h8", camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 10.5a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z", drill: "M5 4h14v16H5zM9 9l1.5 1.5L14 7M9 15h6", import: "M12 4v11M8 11l4 4 4-4M5 19h14", lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z", swap: "M4 8h13M14 5l3 3-3 3M20 16H7M10 13l-3 3 3 3", down: "M12 4v12M7 11l5 5 5-5M5 20h14", side: "M4 5h16v14H4zM10 5v14", pen: "M4 20l1-5L16 4l4 4L9 19zM14 6l4 4", video: "M4 7h11v10H4zM15 11l5-3v8l-5-3z", cloud: "M7 18a4 4 0 0 1-.5-8 6 6 0 0 1 11.3 1.5A3.3 3.3 0 0 1 17.5 18z", bulb: "M9 17h6M10 20h4M12 4a5.5 5.5 0 0 0-3 10c.6.4 1 1 1 2h4c0-1 .4-1.6 1-2a5.5 5.5 0 0 0-3-10z", eraser: "M4 15l9-9 6 6-7 7H8zM9 10l6 6",
  play: "M7 4.5v15l12.5-7.5z", pause: "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z", stop: "M6 6h12v12H6z", prev: "M6 5v14M19 5.5v13L9 12z", next: "M18 5v14M5 5.5v13L15 12z",
  repeat: "M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3", rec: "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", full: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", gear: "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5a7.8 7.8 0 0 0 0-3l2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-2.6-1.5L14 2.6h-4l-.5 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.3-1-2 3.4 2 1.5a7.8 7.8 0 0 0 0 3l-2 1.5 2 3.4 2.3-1a7.6 7.6 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3 1 2-3.4z",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21", tools: "M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4M14 4v4M6 10v4M12 16v4", undo: "M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2", redo: "M15 7l5 5-5 5M20 12H9a5 5 0 0 0 0 10h2",
} as const;
export function Icon({ name, size = 22, fill }: { name: keyof typeof paths; size?: number; fill?: boolean }) {
  const solid = fill ?? ["play", "pause", "stop"].includes(name);
  return <svg viewBox="0 0 24 24" width={size} height={size} fill={solid ? "currentColor" : "none"} stroke="currentColor" strokeWidth={name === "more" ? 3.2 : solid ? 1 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
