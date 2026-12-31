import { useCallback, useEffect, useRef, useState } from "react";
import { api, get, uuid } from "../lib/api";
import type { Anchor, Annotation, MarkKind } from "../lib/types";

/** 악보 위 표시. 화면에 먼저 보이고 뒤에서 저장한다. 저장에 실패하면 알리고 다시 보낸다 */
export function useMarks(scoreId: string | null, versionId: string | null) {
  const [marks, setMarks] = useState<Annotation[]>([]);
  const [error, setError] = useState("");
  const put = useRef(new Map<string, Annotation>()), del = useRef(new Set<string>()), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { setMarks([]); if (scoreId) get<Annotation[]>(`/scores/${scoreId}/annotations`).then(setMarks, (e: Error) => setError(e.message)); }, [scoreId]);
  const flush = useCallback(async () => {
    if (!scoreId || (!put.current.size && !del.current.size)) return;
    const p = [...put.current.values()], d = [...del.current];
    put.current.clear(); del.current.clear();
    try { await api("PUT", `/scores/${scoreId}/annotations`, { put: p.map(({ updated_at: _, ...a }) => ({ ...a, updated_at: 0 })), delete: d }, { keepalive: p.length < 100 }); setError(""); }
    catch (e) { for (const a of p) if (!put.current.has(a.id) && !del.current.has(a.id)) put.current.set(a.id, a); d.forEach((x) => del.current.add(x)); setError((e as Error).message); timer.current = setTimeout(() => void flush(), 10_000); }
  }, [scoreId]);
  useEffect(() => () => { clearTimeout(timer.current); void flush(); }, [flush]);
  const later = () => { clearTimeout(timer.current); timer.current = setTimeout(() => void flush(), 500); };
  const set = (a: Annotation) => { put.current.set(a.id, a); del.current.delete(a.id); setMarks((l) => (l.some((x) => x.id === a.id) ? l.map((x) => (x.id === a.id ? a : x)) : [...l, a])); later(); };
  const add = (kind: MarkKind, anchor: Anchor, v: string, extra: Record<string, unknown> = {}, state: "ok" | "review" = "ok") => set({ id: uuid(), version_id: versionId, kind, anchor, data: { v, ...extra }, state, updated_at: Date.now() });
  const remove = (id: string) => { put.current.delete(id); del.current.add(id); setMarks((l) => l.filter((x) => x.id !== id)); later(); };
  /** 음 하나에 종류별로 하나만 둔다. 같은 값을 다시 고르면 지운다 */
  const toggle = (kind: MarkKind, anchor: Anchor, v: string) => {
    const old = marks.find((a) => a.kind === kind && a.anchor.note === anchor.note && anchor.note);
    if (old && (old.data.v === v || !v)) remove(old.id); else if (old) set({ ...old, data: { ...old.data, v }, state: "ok" }); else if (v) add(kind, anchor, v);
  };
  return { marks, error, add, set, remove, toggle, flush };
}
export type Marks = ReturnType<typeof useMarks>;
