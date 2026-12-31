import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Confirm, Desk, Failed, Icon, Loading, Page } from "../components/ui";
import { api, get, useGet } from "../lib/api";
import { plain } from "../lib/format";
import { useInstruments } from "../lib/instruments";
import { usePhone } from "../lib/phone";
import { wakeJobs, type Facts, type Setlist } from "../lib/shop";
import type { EngineJob, Piece, PieceDetail } from "../lib/types";

type Draft = Omit<Setlist, "updated_at">;
export default function SetlistsPage() {
  const phone = usePhone(), [params, setParams] = useSearchParams(), lists = useGet<Setlist[]>("/setlists"), cur = params.get("id") ?? "";
  const [v, setV] = useState<Draft | null>(null), [dirty, setDirty] = useState(false), [err, setErr] = useState(""), [msg, setMsg] = useState(""), [ask, setAsk] = useState(false);
  const pick = (id: string) => setParams(id ? { id } : {}, { replace: !phone });
  useEffect(() => { if (dirty) return; const l = lists.data?.find((x) => x.id === cur) ?? (phone || cur ? undefined : lists.data?.[0]); setV(l ? { id: l.id, name: l.name, held_on: l.held_on, items: l.items, version: l.version } : cur === "new" ? { id: "", name: "새 공연", held_on: "", items: [], version: 0 } : null); }, [lists.data, cur, phone, dirty]);
  const put = (p: Partial<Draft>) => { setV((x) => x && { ...x, ...p }); setDirty(true); setMsg(""); };
  const save = async () => { if (!v) return; setErr(""); try { const r = await api<Setlist>(v.id ? "PUT" : "POST", v.id ? `/setlists/${v.id}` : "/setlists", { name: v.name.trim() || "새 공연", held_on: v.held_on, items: v.items, version: v.version }); setDirty(false); setMsg("저장했습니다"); lists.reload(); pick(r.id); } catch (e) { setErr((e as Error).message); } };
  const drop = async () => { try { await api("DELETE", `/setlists/${v!.id}`); setDirty(false); lists.reload(); pick(""); } catch (e) { setErr((e as Error).message); } };
  const side = lists.data && <><button className="btn btn-small m-2" onClick={() => { setDirty(false); pick("new"); }}><Icon name="plus" size={18} />새 공연 순서</button><ul className="tree">{lists.data.map((l) => <li key={l.id}><button aria-current={v?.id === l.id ? "true" : undefined} className="flex min-h-11 w-full items-center gap-2 px-3 text-left hover:bg-tint aria-[current]:bg-blue-soft" onClick={() => { setDirty(false); pick(l.id); }}><span className="min-w-0 flex-1 truncate font-semibold">{l.name}</span><span className="text-sm text-muted">{l.held_on || `${l.items.length}곡`}</span></button></li>)}</ul></>;
  const body = v ? <Editor v={v} put={put} setErr={setErr} dirty={dirty} /> : lists.data && !phone && <div className="grid h-full place-items-center p-8 text-center"><div><p>공연에서 연주할 악보를 순서대로 담아 두면 보면대에서 곡이 바뀔 때 다음 악보가 이어집니다.</p><button className="btn btn-primary mt-4" onClick={() => pick("new")}>공연 순서 만들기</button></div></div>;
  const tools = v && <><span className="text-sm text-muted" role="status">{msg || (dirty ? "저장하지 않은 변경이 있습니다" : "")}</span>{v.id && <button className="btn btn-small" onClick={() => setAsk(true)}>지우기</button>}<button className="btn btn-small btn-primary" disabled={!dirty && !!v.id} onClick={() => void save()}>저장</button></>;
  const conf = ask && <Confirm text={`"${v?.name}" 순서를 지울까요? 악보는 그대로 있습니다.`} yes="지우기" onYes={() => void drop()} onClose={() => setAsk(false)} />;
  if (phone) return <Page title={v?.name ?? "공연 순서"} back={v ? "/setlists" : "/more"} actions={v && <button className="btn btn-small btn-primary" disabled={!dirty && !!v.id} onClick={() => void save()}>저장</button>}>{(err || lists.error) && <Failed message={err || lists.error} />}{!lists.data ? <Loading /> : v ? <>{body}{v.id && <button className="btn mt-6 text-loop" onClick={() => setAsk(true)}>이 순서 지우기</button>}</> : side}{conf}</Page>;
  return <Desk title="공연 순서" tools={tools} left={side || <div className="p-3"><Loading /></div>}>{(err || lists.error) && <div className="p-3"><Failed message={err || lists.error} /></div>}{body}{conf}</Desk>;
}

function Editor({ v, put, setErr, dirty }: { v: Draft; put: (p: Partial<Draft>) => void; setErr: (s: string) => void; dirty: boolean }) {
  const pieces = useGet<Piece[]>("/pieces"), facts = useGet<Facts[]>("/facts"), [q, setQ] = useState(""), [choose, setChoose] = useState<PieceDetail | null>(null), [job, setJob] = useState<EngineJob | null>(null);
  const hits = q.trim() ? (pieces.data ?? []).filter((p) => p.score_count && plain(p.title).includes(plain(q))).slice(0, 8) : [];
  const inst = useInstruments();
  const add = (score_id: string, title: string) => { put({ items: [...v.items, { score_id, title }] }); setQ(""); setChoose(null); };
  const take = async (p: Piece) => { try { const d = await get<PieceDetail>(`/pieces/${p.id}`); if (d.scores.length === 1) add(d.scores[0].id, d.title); else setChoose(d); } catch (e) { setErr((e as Error).message); } };
  const move = (i: number, d: number) => { const l = [...v.items], [x] = l.splice(i, 1); l.splice(i + d, 0, x); put({ items: l }); };
  const version = new Map(facts.data?.map((f) => [f.score_id, f]) ?? []), ready = v.items.flatMap((i) => version.get(i.score_id)?.version_id ?? []), secs = v.items.reduce((a, i) => a + (version.get(i.score_id)?.analysis.seconds ?? 0), 0);
  const book = async () => { setErr(""); try { let j = await api<EngineJob>("POST", "/songbooks", { name: v.name, version_ids: ready }); setJob(j); wakeJobs(); while (["queued", "running"].includes(j.state)) { await new Promise((r) => setTimeout(r, 1500)); j = await get<EngineJob>(`/exports/${j.id}`); setJob(j); } } catch (e) { setErr((e as Error).message); setJob(null); } };
  return (
    <div className="grid max-w-3xl gap-5 p-5 phone:p-0">
      <div className="flex flex-wrap gap-3"><label className="grid flex-1 gap-1 text-sm">공연 이름<input className="field text-base" value={v.name} maxLength={80} onChange={(e) => put({ name: e.target.value })} /></label><label className="grid gap-1 text-sm">날짜<input className="field text-base" type="date" value={v.held_on} onChange={(e) => put({ held_on: e.target.value })} /></label></div>
      <ol className="border-t border-line" aria-label="연주 순서">{v.items.map((x, i) => <li key={`${x.score_id}${i}`} className="grid grid-cols-[28px_1fr_auto] items-center gap-2 border-b border-line py-2"><span className="text-right tabular-nums text-muted">{i + 1}</span><div className="min-w-0"><span className="song block truncate">{x.title}</span><input className="w-full bg-transparent text-sm text-muted placeholder:text-muted/70 focus:outline-none" placeholder="메모 (예: 반주 없이 시작)" aria-label={`${x.title} 메모`} value={x.note ?? ""} maxLength={200} onChange={(e) => put({ items: v.items.map((y, k) => (k === i ? { ...y, note: e.target.value } : y)) })} /></div><span className="flex"><button className="iconbtn" aria-label={`${x.title} 앞으로`} disabled={!i} onClick={() => move(i, -1)}>↑</button><button className="iconbtn" aria-label={`${x.title} 뒤로`} disabled={i === v.items.length - 1} onClick={() => move(i, 1)}>↓</button><button className="iconbtn" aria-label={`${x.title} 빼기`} onClick={() => put({ items: v.items.filter((_, k) => k !== i) })}><Icon name="close" size={18} /></button></span></li>)}{!v.items.length && <li className="py-6 text-center text-muted">아래에서 곡을 찾아 넣으세요.</li>}</ol>
      <div className="relative"><input className="field" type="search" placeholder="넣을 곡 찾기" aria-label="넣을 곡 찾기" value={q} onChange={(e) => { setQ(e.target.value); setChoose(null); }} />{hits.length > 0 && !choose && <ul className="mt-1 rounded-lg border border-line bg-panel">{hits.map((p) => <li key={p.id}><button className="flex min-h-11 w-full items-center px-3 text-left hover:bg-tint" onClick={() => void take(p)}><span className="song flex-1">{p.title}</span><span className="text-sm text-muted">악보 {p.score_count}개</span></button></li>)}</ul>}
        {choose && <ul className="mt-1 rounded-lg border border-line bg-panel" aria-label="악보 고르기">{choose.scores.map((s) => <li key={s.id}><button className="min-h-11 w-full px-3 text-left hover:bg-tint" onClick={() => add(s.id, choose.title)}>{s.title || "원본"}{s.arranged_from && ` (${inst.name(s.instrument)})`}</button></li>)}</ul>}</div>
      <div className="flex flex-wrap items-center gap-2">{v.id && v.items.length > 0 && <Link className="btn btn-primary" to={`/stand/${v.items[0].score_id}?set=${v.id}&at=0`} aria-disabled={dirty}><Icon name="score" />보면대에서 열기</Link>}{ready.length > 0 && <button className="btn" disabled={job?.state === "queued" || job?.state === "running"} onClick={() => void book()}>한 권 PDF로 묶기</button>}{secs > 0 && <span className="text-sm text-muted">연주 시간 약 {Math.round(secs / 60)}분 (빠르기 표시로 계산한 추정)</span>}</div>
      {job && <p className="text-sm" role="status">{job.state === "done" ? <a className="font-semibold text-blue-dark underline" href={`/api/v1/files/${job.file_id}/content?download=1`}>{v.name} PDF 받기</a> : job.state === "failed" ? <span className="text-loop">묶지 못했습니다. {job.message}</span> : "악보를 묶는 중입니다."}{ready.length < v.items.length && ` 연주용으로 바꾸지 않은 ${v.items.length - ready.length}곡은 들어가지 않습니다.`}</p>}
    </div>
  );
}
