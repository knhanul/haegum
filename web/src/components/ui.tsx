import { useEffect, useRef, useState, type ReactNode } from "react";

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
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-[#dfe4ec]">
      <div className="h-full rounded-full bg-blue" style={{ width: `${percent}%` }} />
    </div>
  );
}

export function Star({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label="즐겨찾기" title="즐겨찾기" onClick={onClick} className="grid size-11 flex-none place-items-center rounded-xl hover:bg-tint">
      <svg viewBox="0 0 24 24" width="22" height="22" fill={on ? "#f59f00" : "none"} stroke={on ? "#f59f00" : "#8b96ab"} strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />
      </svg>
    </button>
  );
}

export function Page({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  useTitle(title);
  return (
    <main className="mx-auto w-full max-w-[1080px] px-4 pt-6 pb-20 sm:px-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[26px]">{title}</h1>
        {actions}
      </div>
      {children}
    </main>
  );
}

export function useTitle(title: string) {
  useEffect(() => { document.title = `${title} · 누니 뮤직`; }, [title]);
}

/** 브라우저 confirm 대신 쓰는 확인 창 */
export function Confirm({ text, yes, onYes, onClose }: { text: string; yes: string; onYes: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} className="m-auto w-[min(92vw,380px)] rounded-2xl p-6 backdrop:bg-ink/40">
      <p>{text}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn" onClick={() => ref.current?.close()}>그만두기</button>
        <button className="btn btn-primary" onClick={() => { onYes(); ref.current?.close(); }}>{yes}</button>
      </div>
    </dialog>
  );
}

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className={`m-auto max-h-[90dvh] overflow-auto rounded-2xl p-5 backdrop:bg-ink/40 sm:p-6 ${wide ? "w-[min(96vw,860px)]" : "w-[min(94vw,480px)]"}`}>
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
        {unit && <span className="text-sm text-muted">{unit}</span>}
        <button type="button" className="step" aria-label={`${label} 늘리기`} disabled={value >= max} onClick={() => set(value + step)}>＋</button>
      </span>
    </div>
  );
}
export function Chips<T extends string | number>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>{options.map(([k, name]) => <button key={k} type="button" className="chip chip-small" aria-pressed={k === value} onClick={() => onChange(k)}>{name}</button>)}</div>;
}
export function Check({ label, on, onChange, hint }: { label: string; on: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 flex-none accent-blue" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{label}{hint && <span className="block text-sm text-muted">{hint}</span>}</span></label>;
}
export function Level({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return <label className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-2 text-sm"><span>{label}</span><input type="range" min={0} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-10 w-full accent-blue" /><span className="text-right tabular-nums">{Math.round(value * 100)}</span></label>;
}
const paths = {
  play: "M7 4.5v15l12.5-7.5z", pause: "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z", stop: "M6 6h12v12H6z", prev: "M6 5v14M19 5.5v13L9 12z", next: "M18 5v14M5 5.5v13L15 12z",
  repeat: "M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3", rec: "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", full: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", gear: "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5a7.8 7.8 0 0 0 0-3l2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-2.6-1.5L14 2.6h-4l-.5 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.3-1-2 3.4 2 1.5a7.8 7.8 0 0 0 0 3l-2 1.5 2 3.4 2.3-1a7.6 7.6 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3 1 2-3.4z",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21", tools: "M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4M14 4v4M6 10v4M12 16v4", undo: "M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2", redo: "M15 7l5 5-5 5M20 12H9a5 5 0 0 0 0 10h2",
} as const;
export function Icon({ name, size = 22, fill }: { name: keyof typeof paths; size?: number; fill?: boolean }) {
  const solid = fill ?? ["play", "pause", "stop"].includes(name);
  return <svg viewBox="0 0 24 24" width={size} height={size} fill={solid ? "currentColor" : "none"} stroke="currentColor" strokeWidth={solid ? 1 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
