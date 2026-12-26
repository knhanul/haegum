import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { clock } from "../lib/format";
import type { Note } from "../lib/types";
import { Confirm, Failed } from "./ui";

export function NoteItem({ note, where, onJump, onChange, onDelete }: { note: Note; where?: ReactNode; onJump: ReactNode; onChange: (n: Note) => void; onDelete: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const run = (fn: () => Promise<void>) => { setError(""); fn().catch((e: Error) => setError(e.message)); };
  const patch = (body: { content?: string; pinned?: boolean }) => run(async () => { onChange(await api<Note>("PATCH", `/notes/${note.id}`, body)); setDraft(null); });
  const small = "px-1.5 py-1 text-sm font-semibold text-muted hover:text-blue-dark";
  return (
    <li className="border-b border-line py-3">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted">{onJump}{note.page_no && <span>{note.page_no}쪽</span>}{where}{note.pinned && <span className="badge">고정</span>}</div>
      {draft === null ? <p className="mt-1 whitespace-pre-line">{note.content}</p> : (
        <form className="mt-2" onSubmit={(e) => { e.preventDefault(); patch({ content: draft }); }}>
          <textarea className="field" rows={3} maxLength={5000} aria-label="메모 고치기" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="mt-2 flex gap-2"><button className="btn btn-small btn-primary" disabled={!draft.trim()}>저장</button><button type="button" className="btn btn-small" onClick={() => setDraft(null)}>그만두기</button></div>
        </form>
      )}
      {draft === null && (
        <div className="-ml-1.5 mt-1 flex gap-1">
          <button className={small} onClick={() => setDraft(note.content)}>고치기</button>
          <button className={small} onClick={() => patch({ pinned: !note.pinned })}>{note.pinned ? "고정 풀기" : "위에 고정"}</button>
          <button className={small} onClick={() => setAsking(true)}>지우기</button>
        </div>
      )}
      {error && <Failed message={error} />}
      {asking && <Confirm text="이 메모를 지울까요? 되돌릴 수 없습니다." yes="지우기" onClose={() => setAsking(false)} onYes={() => run(async () => { await api("DELETE", `/notes/${note.id}`); onDelete(); })} />}
    </li>
  );
}

interface PanelProps { lessonId: string; notes: Note[]; setNotes: (n: Note[]) => void; at: number | null; onDone: () => void; page: { lesson_document_id: string; page_no: number } | null; seek: (ms: number) => void; onStart: () => void }

/** at 이 있으면 그 시각의 새 메모를 쓰는 중이다 */
export function NotesPanel({ lessonId, notes, setNotes, at, onDone, onStart, page, seek }: PanelProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (at !== null) input.current?.focus(); }, [at]);
  const add = async () => {
    setBusy(true); setError("");
    try {
      const n = await api<Note>("POST", `/lessons/${lessonId}/notes`, { position_ms: at, content: text, ...page });
      setNotes([...notes, n]);
      setText("");
      onDone();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const order = [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.position_ms - b.position_ms);
  return (
    <div className="p-4">
      {at === null ? <button className="btn w-full" onClick={onStart}>지금 위치에 메모하기</button> : (
        <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <label className="text-sm font-semibold" htmlFor="new-note">{clock(at)} 메모{page && ` · 교재 ${page.page_no}쪽`}</label>
          <textarea id="new-note" ref={input} className="field mt-1" rows={3} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="mt-2 flex gap-2"><button className="btn btn-primary btn-small" disabled={busy || !text.trim()}>저장</button><button type="button" className="btn btn-small" onClick={onDone}>그만두기</button></div>
        </form>
      )}
      {error && <div className="mt-3"><Failed message={error} /></div>}
      <ul className="mt-2">
        {order.map((n) => (
          <NoteItem key={n.id} note={n} onChange={(v) => setNotes(notes.map((x) => (x.id === v.id ? v : x)))} onDelete={() => setNotes(notes.filter((x) => x.id !== n.id))}
            onJump={<button className="btn btn-small tabular-nums text-blue-dark" onClick={() => seek(n.position_ms)}>{clock(n.position_ms)}</button>} />
        ))}
      </ul>
      {!notes.length && at === null && <p className="py-8 text-center text-muted">아직 메모가 없습니다.</p>}
    </div>
  );
}
