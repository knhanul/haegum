import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, get, uuid } from "../lib/api";
import type { ChartRow, Layer, Preview, System } from "../lib/shop";
import type { Over } from "../components/sheet";
import type { Tone } from "../components/strip-map";

const KEY = "haegum.system";
/** 한 악보의 운지 층과 추천. 추천은 미리보기일 뿐이고, 적용하기 전에는 아무것도 바뀌지 않는다 */
export function useFingers(version: string | null, on: boolean) {
  const [layer, setLayer] = useState<Layer | null>(null), [systems, setSystems] = useState<System[] | null>(null), [system, setSystemState] = useState(() => localStorage.getItem(KEY) ?? "");
  const [preview, setPreview] = useState<Preview | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [said, setSaid] = useState(""), [clash, setClash] = useState<string[]>([]), [chart, setChart] = useState(0);
  const asked = useRef<{ from?: number; to?: number; note_ids?: string[]; compare?: boolean; overwrite?: boolean } | null>(null);
  const load = useCallback(async () => {
    if (!version || !on) return;
    try { const [l, s] = await Promise.all([get<Layer>(`/fingering/layers/${version}`), get<System[]>("/fingering/systems")]); setLayer(l); setSystems(s); setSystemState((v) => (s.some((x) => x.id === v) ? v : [...s].sort((a, b) => b.cases - a.cases)[0]?.id ?? "")); } catch (e) { setErr((e as Error).message); }
  }, [version, on]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!system || !on) { setChart(0); return; } let live = true; get<ChartRow[]>(`/fingering/systems/${system}/chart`).then((r) => { if (live) setChart(r.length); }, () => { if (live) setChart(0); }); return () => { live = false; }; }, [system, on]);
  const setSystem = (id: string) => { localStorage.setItem(KEY, id); setSystemState(id); setPreview(null); };
  const run = useCallback(async (fn: () => Promise<string | void>) => {
    setBusy(true); setErr(""); setSaid(""); setClash([]);
    try { const m = await fn(); if (m) setSaid(m); return true; } catch (e) { setErr((e as Error).message); if (e instanceof ApiError && e.code === "fingering_conflict") { setClash((e.body as { conflicts: string[] }).conflicts); await load(); } return false; } finally { setBusy(false); }
  }, [load]);
  const ask = useCallback(async (o: { from?: number; to?: number; note_ids?: string[]; compare?: boolean; overwrite?: boolean }) => { asked.current = o; setPreview(await api<Preview>("POST", "/fingering/preview", { version_id: version, system_id: system, note_ids: [], ...o })); }, [version, system]);
  const again = async () => { await load(); if (asked.current) await ask(asked.current); };
  const look = (o: Parameters<typeof ask>[0]) => run(async () => { await ask(o); });
  const apply = (o: { enough?: boolean; draft?: boolean; picks?: Record<string, string> }) => run(async () => { if (!preview) return; const r = await api<{ applied: number }>("POST", "/fingering/apply", { preview_id: preview.id, base_rev: preview.base_rev, picks: o.picks ?? {}, enough: !!o.enough, draft: !!o.draft, key: uuid() }); await again(); return `운지 ${r.applied}개를 넣었습니다.`; });
  const edit = (edits: { note_id: string; raw?: string; locked?: boolean; learned?: boolean }[], word: string) => run(async () => { const rev = new Map(layer?.fingers.map((f) => [f.note_id, f.rev])); await api("POST", "/fingering/edit", { version_id: version, system_id: system || null, key: uuid(), edits: edits.map((e) => ({ ...e, rev: rev.get(e.note_id) ?? 0 })) }); await again(); return word; });
  const reject = (note_id: string, raw: string, undo = false) => run(async () => { if (!preview) return; await api("POST", "/fingering/reject", { preview_id: preview.id, note_id, raw, undo }); if (asked.current) await ask(asked.current); return undo ? "다시 후보로 두었습니다." : `이 자리에서 ${raw}을(를) 빼고 다시 골랐습니다.`; });
  const undo = (id: string) => run(async () => { const r = await api<{ restored: number; kept: number }>("POST", `/fingering/batches/${id}/undo`); await again(); return `${r.restored}개를 되돌렸습니다.${r.kept ? ` 그 뒤에 직접 고친 ${r.kept}개는 그대로 두었습니다.` : ""}`; });

  const fingers = useMemo(() => new Map(layer?.fingers.map((f) => [f.note_id, f])), [layer]);
  const asks = useMemo(() => new Map(preview?.notes.map((n) => [n.note_id, n])), [preview]);
  const over = useMemo(() => {
    const m = new Map<string, Over>();
    for (const f of fingers.values()) if (f.raw) m.set(f.note_id, { text: f.raw, tone: f.state === "review" ? "ask" : "mine", lock: f.locked, note: f.locked ? "잠근 운지" : f.source === "manual" ? "직접 적은 운지" : "추천에서 넣은 운지" });
    for (const n of asks.values()) if (n.state === "open" && !fingers.get(n.note_id)?.raw) { const c = n.candidates.find((x) => !x.rejected); m.set(n.note_id, n.status === "held" || !c ? { text: "?", tone: "held", note: n.hold } : { text: c.raw, tone: n.status === "sufficient" ? "new" : "ask", note: c.reasons[0] }); }
    return m;
  }, [fingers, asks]);
  const written = useMemo(() => new Set(layer?.original.filter((o) => o.role === "fingering").map((o) => o.note_id)), [layer]);
  const tone = useCallback((id: string): Tone => { const o = over.get(id); return o ? (o.tone === "held" ? "ask" : o.tone) : written.has(id) ? "mine" : ""; }, [over, written]);
  return { chart, layer, systems, system, setSystem, preview, clear: () => { setPreview(null); asked.current = null; }, busy, err, said, clash, look, apply, edit, reject, undo, fingers, asks, over, tone, reload: load };
}
export type Fingers = ReturnType<typeof useFingers>;
