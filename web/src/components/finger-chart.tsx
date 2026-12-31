import { useEffect, useState } from "react";
import { api, useGet } from "../lib/api";
import { usePrefs } from "../lib/prefs";
import type { ChartRow, System } from "../lib/shop";
import type { AdminFile } from "../lib/types";
import { noteName, solfege, yulName, yulOf } from "../music/names";
import { PdfView } from "./pdf-view";
import { Check, Failed, Loading } from "./ui";

/** 해금 운지표. 음마다 내가 쓰는 운지를 한 번 적어 두면 새 악보의 초안이 된다. 비운 음은 모르는 것으로 둔다 */
export function ChartTab({ sys, phone, onMade }: { sys: System | null; phone: boolean; onMade: (id: string) => void }) {
  const pf = usePrefs(), saved = useGet<ChartRow[]>(sys ? `/fingering/systems/${sys.id}/chart` : null), books = useGet<AdminFile[]>("/admin/storage/files?kind=document"), [rows, setRows] = useState<Map<number, ChartRow>>(new Map()), [dirty, setDirty] = useState(false), [msg, setMsg] = useState(""), [err, setErr] = useState(""), [only, setOnly] = useState(false), [book, setBook] = useState(""), [page, setPage] = useState(1);
  useEffect(() => { if (saved.data) { setRows(new Map(saved.data.map((r) => [r.midi, r]))); setDirty(false); } }, [saved.data]);
  useEffect(() => { if (!dirty) return; const f = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", f); return () => removeEventListener("beforeunload", f); }, [dirty]);
  if (sys && !saved.data) return <div className="p-4">{saved.error ? <Failed message={saved.error} retry={saved.reload} /> : <Loading />}</div>;
  const low = Math.min(sys?.tuning.inner ?? pf.setup.inner, pf.setup.inner), all = Array.from({ length: 88 - low }, (_, i) => low + i), list = only ? all.filter((m) => rows.get(m)?.raw) : all, filled = [...rows.values()].filter((r) => r.raw).length;
  const put = (midi: number, v: Partial<ChartRow>) => { setRows((o) => new Map(o).set(midi, { raw: "", alt: "", ...o.get(midi), ...v, midi })); setDirty(true); setMsg(""); };
  const save = async () => {
    setErr("");
    try {
      const id = sys?.id ?? (await api<System>("POST", "/fingering/systems", { name: "내 운지표", kind: "personal", tuning: { inner: pf.setup.inner, outer: pf.setup.outer } })).id;
      await api("PUT", `/fingering/systems/${id}/chart`, { rows: [...rows.values()].filter((r) => r.raw.trim() || r.alt.trim()) }); setDirty(false); setMsg("저장했습니다. 악보의 운지 칸에서 초안으로 넣을 수 있습니다."); if (sys) saved.reload(); else onMade(id);
    } catch (e) { setErr((e as Error).message); }
  };
  const docs = (books.data ?? []).filter((b) => b.status !== "missing"), cur = docs.find((b) => b.id === book);
  const table = <div className="grid gap-3 p-4 phone:p-0">
    <div className="max-w-2xl text-sm"><p>음마다 평소 쓰는 운지를 적습니다. 숫자, 화살표, 글자 모두 교재나 선생님이 쓰는 모양 그대로 적으면 됩니다.</p><p className="text-muted">같은 음을 다른 자리에서도 잡으면 둘째 칸에 적습니다. 모르는 음은 비워 두세요. 비운 음은 추측해서 채우지 않습니다.</p></div>
    {err && <Failed message={err} />}
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 bg-panel py-1"><button className="btn btn-primary" disabled={!dirty} onClick={() => void save()}>운지표 저장</button><span className="text-sm" role="status">{msg || `적은 음 ${filled}개${dirty ? ", 저장 전" : ""}`}</span><span className="ml-auto"><Check label="적은 음만" on={only} onChange={setOnly} /></span></div>
    <table className="rows max-w-2xl" data-testid="chart"><thead><tr><th>음</th><th>율명</th><th className="phone:hidden">계이름</th><th>기본 운지</th><th>다른 자리</th></tr></thead><tbody>{list.map((m) => { const r = rows.get(m), y = yulOf(m, pf.hwang), n = noteName(m); return <tr key={m}><td className="font-semibold whitespace-nowrap phone:[&>span]:block phone:[&>span]:ml-0">{n}{m === (sys?.tuning.inner ?? pf.setup.inner) && <span className="ml-1.5 text-xs font-normal text-muted">안줄 개방</span>}{m === (sys?.tuning.outer ?? pf.setup.outer) && <span className="ml-1.5 text-xs font-normal text-muted">바깥줄 개방</span>}</td><td className="whitespace-nowrap">{yulName(y.i, y.oct)}</td><td className="phone:hidden">{solfege(m, 0)}</td><td><input className="field field-small !w-24 phone:!w-20" aria-label={`${n} 기본 운지`} maxLength={16} value={r?.raw ?? ""} onChange={(e) => put(m, { raw: e.target.value })} /></td><td><input className="field field-small !w-24 phone:!w-20" aria-label={`${n} 다른 자리`} maxLength={16} value={r?.alt ?? ""} disabled={!r?.raw} onChange={(e) => put(m, { alt: e.target.value })} /></td></tr>; })}</tbody></table>
  </div>;
  if (phone) return table;
  return <div className="desk-panes h-full"><section className="pane pane-main">{table}</section>
    <aside className="pane pane-right flex flex-col" style={{ "--right": "44%" } as React.CSSProperties} aria-label="보고 적을 교재"><div className="flex flex-none items-center gap-2 border-b border-line p-2 text-sm"><label className="flex min-w-0 flex-1 items-center gap-2">보고 적을 교재<select className="field min-w-0 flex-1" value={book} onChange={(e) => { setBook(e.target.value); setPage(1); }}><option value="">고르지 않음</option>{docs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label></div>
      <div className="min-h-0 flex-1">{cur ? <PdfView documentId={cur.id} pageCount={cur.page_count} page={page} onPage={setPage} /> : <p className="p-6 text-sm text-muted">교재의 운지표 쪽을 여기에 띄워 놓고 옮겨 적을 수 있습니다.</p>}</div></aside></div>;
}
