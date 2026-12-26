import { useEffect, useRef, type ReactNode } from "react";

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
