import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ChartTab } from "../components/finger-chart";
import { Excerpt } from "../components/excerpt";
import { Check, Chips, Failed, Loading, Modal, Page, Stepper, useTitle } from "../components/ui";
import { api, get, useGet } from "../lib/api";
import { when } from "../lib/format";
import { usePhone } from "../lib/phone";
import { usePrefs } from "../lib/prefs";
import { kindName, midiText, roleName, saveBlob, type Case, type Group, type Meaning, type Role, type System } from "../lib/shop";

type Tab = "chart" | "symbols" | "cases" | "lines" | "log";
const tabs: [Tab, string][] = [["chart", "운지표"], ["symbols", "내 기호표"], ["cases", "사용 사례"], ["lines", "검토할 항목"], ["log", "추천 기록"]];
const classes: Record<string, string> = { number: "숫자", arrow: "화살표", mixed: "섞인 표시", word: "글자", other: "그 밖" };

export default function DictionaryPage() {
  useTitle("운지 사전");
  const phone = usePhone(), [params, setParams] = useSearchParams(), tab = (params.get("tab") as Tab) || "symbols", put = (v: Record<string, string>) => setParams((p) => { for (const [k, x] of Object.entries(v)) if (x) p.set(k, x); else p.delete(k); return p; });
  const systems = useGet<System[]>("/fingering/systems"), groups = useGet<Group[]>("/fingering/groups"), reviews = useGet<Review[]>("/fingering/reviews");
  const sid = systems.data?.some((s) => s.id === params.get("s")) ? params.get("s")! : [...(systems.data ?? [])].sort((a, b) => b.cases - a.cases)[0]?.id ?? "", sys = systems.data?.find((s) => s.id === sid);
  const [edit, setEdit] = useState<null | "new" | System>(null), [tools, setTools] = useState<null | "eval" | "backup">(null);
  const waiting = groups.data?.reduce((n, g) => n + g.items.filter((i) => !i.confirmed).length, 0) ?? 0;
  const reload = () => { systems.reload(); groups.reload(); reviews.reload(); };
  const head = <div className={phone ? "strip -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4" : "tabs"} role="tablist" aria-label="운지 사전">{tabs.map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} aria-pressed={phone ? tab === k : undefined} className={phone ? "chip flex-none" : ""} onClick={() => put({ tab: k === "symbols" ? "" : k, raw: "", v: "" })}>{n}{k === "lines" && waiting + (reviews.data?.length ?? 0) > 0 && ` ${waiting + (reviews.data?.length ?? 0)}`}</button>)}</div>;
  const pick = !!systems.data?.length && <label className="flex items-center gap-2 text-sm"><span className="sr-only">표기 체계</span><select className="field" aria-label="표기 체계" value={sid} onChange={(e) => put({ s: e.target.value, raw: "" })}>{systems.data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>;
  const more = <><button className="btn" onClick={() => setEdit("new")}>표기 체계 만들기</button>{sys && <button className="btn" onClick={() => setTools("eval")}>추천 정확도</button>}<button className="btn" onClick={() => setTools("backup")}>백업</button></>;
  const body = !systems.data || !groups.data ? <div className="p-4">{systems.error || groups.error ? <Failed message={systems.error || groups.error} retry={reload} /> : <Loading />}</div>
    : tab === "lines" ? <Lines groups={groups.data} reviews={reviews.data ?? []} systems={systems.data} only={params.get("v") ?? ""} clear={() => put({ v: "" })} reload={reload} onNew={() => setEdit("new")} phone={phone} />
    : tab === "chart" ? <ChartTab key={sid} sys={sys ?? null} phone={phone} onMade={(id) => { reload(); put({ s: id }); }} />
    : !sys ? <Start waiting={waiting} onNew={() => setEdit("new")} />
    : tab === "log" ? <Log phone={phone} /> : <Symbols key={sys.id + tab} sys={sys} cases={tab === "cases"} raw={params.get("raw") ?? ""} setRaw={(raw) => put({ raw })} phone={phone} onEdit={() => setEdit(sys)} />;
  const modals = <>
    {edit && <EditSystem sys={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); reload(); put({ s: id }); }} />}
    {tools === "eval" && sys && <Evaluation sys={sys} onClose={() => setTools(null)} />}
    {tools === "backup" && <Backup onClose={() => setTools(null)} onDone={reload} sys={sys} />}
  </>;
  if (phone) return <Page title="운지 사전">{head}<div className="mb-3 grid gap-2">{pick}<div className="flex flex-wrap gap-1.5 [&>.btn]:min-h-10 [&>.btn]:text-sm">{more}</div></div>{body}{modals}</Page>;
  return <main className="desk"><header className="desk-bar"><h1>운지 사전</h1>{pick}{sys && <span className="text-sm text-muted">곡 {sys.songs}, 사례 {sys.cases}, 뜻을 적은 기호 {sys.meanings}</span>}<span className="flex-1" />{more}</header>{head}<div className="min-h-0 flex-1">{body}</div>{modals}</main>;
}

function Start({ waiting, onNew }: { waiting: number; onNew: () => void }) {
  return (
    <div className="mx-auto max-w-xl p-6 phone:p-0">
      <h2 className="text-xl">내 악보의 운지로 사전을 만듭니다</h2><p className="mt-2 text-muted">운지가 적힌 악보가 아직 없다면 <Link className="text-blue-dark underline" to="/dictionary?tab=chart">운지표</Link>에 음마다 한 번만 적어도 추천을 받을 수 있습니다.</p>
      <ol className="mt-4 grid list-decimal gap-3 pl-5">
        <li>운지가 적힌 악보를 <Link className="text-blue-dark underline" to="/import">등록</Link>합니다.</li>
        <li>교재, 선생님, 개인 표기마다 표기 체계를 하나씩 만듭니다. 같은 숫자라도 체계가 다르면 섞지 않습니다.</li>
        <li>검토할 항목에서 악보의 글자 줄이 운지인지, 노랫말인지 정합니다. 비슷한 악보는 한꺼번에 정할 수 있습니다.</li>
        <li>기호표에 뜻을 적습니다. 몰라도 괜찮습니다. 비워 두면 뜻을 모른다고 표시하고, 추측해서 채우지 않습니다.</li>
      </ol>
      <div className="mt-5 flex flex-wrap gap-2"><button className="btn btn-primary" onClick={onNew}>표기 체계 만들기</button>{waiting > 0 && <Link className="btn" to="/dictionary?tab=lines">글자 줄 {waiting}개 보기</Link>}</div>
    </div>
  );
}

// ---- 기호표와 사례 ----

const fields: [keyof Meaning["data"], string, string][] = [["position", "자리", "예: 중 자리"], ["string", "줄", "안줄, 바깥줄"], ["finger", "손가락", "예: 1지"], ["bow", "활", "당기기, 밀기"], ["technique", "주법", "예: 농현"], ["text", "그 밖의 설명", ""]];
function Symbols({ sys, cases, raw, setRaw, phone, onEdit }: { sys: System; cases: boolean; raw: string; setRaw: (r: string) => void; phone: boolean; onEdit: () => void }) {
  const list = useGet<Meaning[]>(`/fingering/systems/${sys.id}/symbols`), [cls, setCls] = useState(""), [state, setState] = useState(""), [midi, setMidi] = useState(0), [at, setAt] = useState<Case | null>(null);
  const cur = list.data?.find((m) => m.raw === raw) ?? null, uses = useGet<Case[]>(cases || raw ? `/fingering/systems/${sys.id}/cases?raw=${encodeURIComponent(raw)}${cases && midi ? `&midi=${midi}` : ""}` : null);
  const every = useGet<Case[]>(cases ? `/fingering/systems/${sys.id}/cases` : null), pitches = useMemo(() => { const m = new Map<number, number>(); every.data?.forEach((c) => m.set(c.midi, (m.get(c.midi) ?? 0) + 1)); return [...m].sort((a, b) => a[0] - b[0]); }, [every.data]);
  useEffect(() => { setAt(uses.data?.[0] ?? null); }, [uses.data]);
  useEffect(() => { if (!phone && !cases && !raw && list.data?.[0]) setRaw(list.data[0].raw); }, [phone, cases, raw, list.data]);
  if (!list.data) return <div className="p-4">{list.error ? <Failed message={list.error} retry={list.reload} /> : <Loading />}</div>;
  const kinds = [...new Set(list.data.map((m) => m.class))], shown = list.data.filter((m) => (!cls || m.class === cls) && (!state || (state === "known") === m.known));
  const empty = !list.data.length && <p className="p-6 text-muted phone:px-0">이 체계로 정한 운지 줄이 없습니다. 검토할 항목에서 악보의 글자 줄을 이 체계의 운지로 정해 주세요.</p>;
  const where = at && <div className="grid gap-2"><Excerpt version={at.version_id} part={-1} measure={at.measure} note={at.note_id} /><p className="flex flex-wrap items-center gap-x-3 text-sm"><b>{at.title}</b><span>{at.measure + 1}마디 {midiText(at.midi)}, 앞 운지 {at.prev_raw || "없음"}</span><Link className="text-blue-dark underline" to={`/practice/${at.score_id}?note=${encodeURIComponent(at.note_id)}&back=${encodeURIComponent(location.pathname + location.search)}`}>악보에서 보기</Link></p></div>;
  const useList = uses.data && <ul>{uses.data.slice(0, 120).map((c) => <li key={c.version_id + c.note_id}><button className={`flex w-full items-center gap-3 border-b border-line px-3 py-2 text-left text-sm ${at === c ? "bg-blue-soft" : "hover:bg-tint"}`} onClick={() => setAt(c)}><b className="w-8 text-center text-lg">{c.raw}</b><span className="min-w-0 flex-1 truncate">{c.title}</span><span className="text-muted">{c.measure + 1}마디</span><span className="w-10 text-right">{midiText(c.midi)}</span>{c.source !== "original" && <span className="badge">내 확정</span>}</button></li>)}</ul>;
  const filter = <>
    <h2>종류</h2><button aria-pressed={!cls} onClick={() => setCls("")}>모두<small>{list.data.length}</small></button>{kinds.map((k) => <button key={k} aria-pressed={cls === k} onClick={() => setCls(k)}>{classes[k] ?? k}<small>{list.data!.filter((m) => m.class === k).length}</small></button>)}
    <h2>뜻</h2><button aria-pressed={!state} onClick={() => setState("")}>모두</button><button aria-pressed={state === "known"} onClick={() => setState("known")}>적음<small>{list.data.filter((m) => m.known).length}</small></button><button aria-pressed={state === "unknown"} onClick={() => setState("unknown")}>모름<small>{list.data.filter((m) => !m.known).length}</small></button>
  </>;
  if (cases) {
    const side = <><h2>음 높이</h2><button aria-pressed={!midi} onClick={() => setMidi(0)}>모두<small>{every.data?.length ?? ""}</small></button>{pitches.map(([m, n]) => <button key={m} aria-pressed={midi === m} onClick={() => setMidi(m)}>{midiText(m)}<small>{n}</small></button>)}<h2>기호</h2><button aria-pressed={!raw} onClick={() => setRaw("")}>모두</button>{list.data.map((m) => <button key={m.raw} aria-pressed={raw === m.raw} onClick={() => setRaw(m.raw)}><b>{m.raw}</b><small>{m.count}</small></button>)}</>;
    if (phone) return <div className="grid gap-3">{empty || <><Chips strip label="음 높이" options={[[0, "모두"], ...pitches.map(([m]) => [m, midiText(m)] as const)]} value={midi} onChange={setMidi} />{where}<div className="-mx-4">{useList}</div></>}</div>;
    return <div className="desk-panes h-full"><aside className="pane pane-left"><div className="tree">{side}</div></aside><section className="pane pane-main">{empty || useList}</section><aside className="pane pane-right" style={{ "--right": "420px" } as React.CSSProperties}><div className="p-4">{where}</div></aside></div>;
  }
  const grid = <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] border-t border-l border-line" role="listbox" aria-label="기호">{shown.map((m) => <button key={m.raw} role="option" aria-selected={m.raw === raw} className="grid min-h-24 place-content-center border-r border-b border-line p-1 text-center hover:bg-tint aria-selected:bg-blue-soft" onClick={() => setRaw(m.raw)}><b className="text-3xl leading-tight">{m.raw}</b><span className="truncate text-xs">{m.alias || Object.values(m.data).filter(Boolean)[0] || <span className="text-warn">뜻 모름</span>}</span><span className="text-xs text-muted">{m.songs}곡 {m.count}번</span></button>)}</div>;
  const form = cur && <MeaningForm key={cur.raw} sys={sys} m={cur} all={list.data} onSaved={list.reload} />;
  if (phone) return <>{empty || <><Chips strip label="종류" options={[["", "모두"], ...kinds.map((k) => [k, classes[k] ?? k] as const)]} value={cls} onChange={setCls} /><div className="mt-3">{grid}</div></>}{cur && <Modal title={`기호 ${cur.raw}`} onClose={() => setRaw("")}>{where}<div className="mt-4">{form}</div></Modal>}</>;
  return (
    <div className="desk-panes h-full">
      <aside className="pane pane-left"><div className="tree">{filter}<h2>체계</h2><button onClick={onEdit}>이름과 조율 고치기</button><a className="block px-2 py-1 underline" href={`/api/v1/fingering/systems/${sys.id}/symbols.csv`} download>기호표를 CSV로 받기</a></div></aside>
      <section className="pane pane-main">{empty || <>{grid}{cur && <div className="p-4">{where ?? <Loading />}</div>}</>}</section>
      <aside className="pane pane-right">{form ?? <p className="p-4 text-muted">기호를 고르면 실제 마디와 뜻을 함께 봅니다.</p>}{cur && useList}</aside>
    </div>
  );
}
function MeaningForm({ sys, m, all, onSaved }: { sys: System; m: Meaning; all: Meaning[]; onSaved: () => void }) {
  const [v, setV] = useState(m), [err, setErr] = useState(""), [said, setSaid] = useState("");
  const save = async (e: React.FormEvent) => { e.preventDefault(); setErr(""); try { await api("PUT", `/fingering/systems/${sys.id}/symbols`, { raw: v.raw, alias: v.alias.trim(), data: Object.fromEntries(Object.entries(v.data).filter(([, x]) => x?.trim())), same_as: v.same_as, version: v.version }); setSaid("저장했습니다."); onSaved(); setV({ ...v, version: v.version + 1 }); } catch (x) { setErr((x as Error).message); } };
  return (
    <form className="pane-sec grid gap-3 phone:p-0" onSubmit={(e) => void save(e)}>
      <div className="flex items-baseline gap-3"><b className="text-4xl">{m.raw}</b><span className="text-sm text-muted">{m.songs}곡에 {m.count}번 나옵니다</span></div>
      <p className="text-sm text-muted">아는 칸만 적으세요. 비워 두면 모르는 것으로 남깁니다.</p>
      <label className="grid gap-0.5 text-sm">부르는 이름<input className="field" value={v.alias} onChange={(e) => setV({ ...v, alias: e.target.value })} /></label>
      {fields.map(([k, n, h]) => <label key={k} className="grid gap-0.5 text-sm">{n}<input className="field" placeholder={h} value={v.data[k] ?? ""} onChange={(e) => setV({ ...v, data: { ...v.data, [k]: e.target.value } })} /></label>)}
      <label className="grid gap-0.5 text-sm">같은 뜻의 다른 모양<select className="field" value={v.same_as} onChange={(e) => setV({ ...v, same_as: e.target.value })}><option value="">없음</option>{all.filter((x) => x.raw !== m.raw).map((x) => <option key={x.raw}>{x.raw}</option>)}</select></label>
      {err && <p className="text-sm text-bad" role="alert">{err}</p>}
      <div className="flex items-center gap-3"><button className="btn btn-primary">뜻 저장</button>{said && <span className="text-sm text-good" role="status">{said}</span>}</div>
    </form>
  );
}

// ---- 검토할 항목 ----

interface Review { note_id: string; measure: number; midi: number; raw: string; version_id: string; score_id: string; piece_id: string; title: string; system_id: string; rev: number }
function Lines({ groups, reviews, systems, only, clear, reload, onNew, phone }: { groups: Group[]; reviews: Review[]; systems: System[]; only: string; clear: () => void; reload: () => void; onNew: () => void; phone: boolean }) {
  const list = useMemo(() => groups.map((g) => ({ ...g, items: only ? g.items.filter((i) => i.version_id === only) : g.items })).filter((g) => g.items.length).sort((a, b) => Number(a.confirmed === a.items.length) - Number(b.confirmed === b.items.length) || b.items.length - a.items.length), [groups, only]);
  const [at, setAt] = useState(0), [off, setOff] = useState<Set<string>>(new Set()), [see, setSee] = useState(0), [role, setRole] = useState<Role | "">(""), [sys, setSys] = useState(systems[0]?.id ?? ""), [err, setErr] = useState(""), [said, setSaid] = useState(""), [part, setPart] = useState<{ from: number; to: number } | null>(null);
  const g = list[at], key = (i: Group["items"][0]) => `${i.version_id}|${i.part}|${i.line}`, on = g?.items.filter((i) => !off.has(key(i))) ?? [], sample = g?.items[Math.min(see, g.items.length - 1)];
  useEffect(() => { setOff(new Set(g?.items.filter((i) => i.scanned).map(key))); setSee(0); setRole(""); setSaid(""); setPart(null); }, [g?.shape, only]);
  useEffect(() => { if (!sys && systems[0]) setSys(systems[0].id); }, [systems, sys]);
  const assign = async () => { setErr(""); try { const r = await api<{ assigned: number }>("POST", "/fingering/assign", { lines: on.map((i) => ({ version_id: i.version_id, part: i.part, line: i.line })), role, system_id: role === "fingering" ? sys : null, ...(part ?? {}) }); setSaid(`${r.assigned}줄을 ${roleName[role as Role]}로 정했습니다.`); reload(); } catch (e) { setErr((e as Error).message); } };
  const done = (x: Group) => x.items.every((i) => i.confirmed);
  if (!g && !reviews.length) return <p className="p-6 text-muted phone:px-0">확인할 글자 줄이 없습니다. 운지나 노랫말이 적힌 악보를 등록하면 여기에서 역할을 정합니다.</p>;
  const nav = <>{only && <button onClick={clear}>모든 악보 보기</button>}<h2>같은 모양으로 적힌 줄</h2>{list.map((x, i) => <button key={x.shape + i} aria-pressed={i === at} onClick={() => setAt(i)}><span className="min-w-0"><span className="block truncate text-[15px] font-semibold">{x.top.slice(0, 6).map((t) => t.raw).join(" ")}</span><small>{done(x) ? roleName[x.items[0].role] : x.hint === "symbol" ? "기호로 보임, 확인 전" : x.hint === "lyric" ? "노랫말로 보임, 확인 전" : "확인 전"}</small></span><small>{x.items.length}줄</small></button>)}</>;
  const middle: ReactNode = g && sample && (
    <div className="grid gap-4 p-4 phone:p-0">
      <Excerpt key={key(sample)} version={sample.version_id} part={sample.part} measure={sample.stats.sample} className="h-52" />
      <p className="text-sm">{sample.title} {sample.stats.sample + 1}마디. 이 줄에 나오는 글자:</p><ul className="-mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">{g.top.slice(0, 14).map((t) => <li key={t.raw}><b className="text-base">{t.raw}</b> <span className="text-muted">{t.n}번</span></li>)}</ul>
      <div><div className="mb-1 flex items-center justify-between"><h2 className="text-base">이 모양을 쓴 악보 {g.items.length}줄</h2><button className="text-sm underline" onClick={() => setOff(on.length ? new Set(g.items.map(key)) : new Set())}>{on.length ? "모두 빼기" : "모두 고르기"}</button></div>
        <ul className="border-t border-line">{g.items.map((i, k) => <li key={key(i)} className="flex items-center gap-2 border-b border-line text-sm"><input type="checkbox" className="ml-1 size-4.5 accent-blue" aria-label={`${i.title} 함께 정하기`} checked={!off.has(key(i))} onChange={() => setOff((s) => { const n = new Set(s); if (!n.delete(key(i))) n.add(key(i)); return n; })} /><button className={`flex min-w-0 flex-1 items-center gap-2 py-2 text-left ${k === see ? "font-bold" : ""}`} onClick={() => setSee(k)}><span className="min-w-0 flex-1 truncate">{i.title}</span>{i.scanned && <span className="badge badge-warn">인식본</span>}<span className="text-muted">{i.stats.count}글자</span>{i.confirmed ? <span className="badge badge-good">{roleName[i.role]}</span> : <span className="badge">확인 전</span>}</button></li>)}</ul></div>
    </div>
  );
  const right: ReactNode = g && (
    <div className="pane-sec grid gap-3 phone:p-0">
      <h2>이 줄은 무엇인가요?</h2>
      <div className="grid gap-1" role="radiogroup" aria-label="줄의 역할">{(["fingering", "bow", "solfege", "lyric", "other"] as Role[]).map((r) => <label key={r} className="flex min-h-9 items-center gap-2.5 phone:min-h-11"><input type="radio" name="role" className="size-4.5 accent-blue" checked={role === r} onChange={() => setRole(r)} />{roleName[r]}</label>)}</div>
      {role === "fingering" && (systems.length ? <label className="grid gap-1 text-sm">어느 표기 체계인가요?<select className="field" value={sys} onChange={(e) => setSys(e.target.value)}>{systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label> : <button className="btn" onClick={onNew}>먼저 표기 체계 만들기</button>)}
      {on.length === 1 && <Check label="몇 마디만 다르게 정하기" on={!!part} onChange={(v) => setPart(v ? { from: 0, to: 0 } : null)} />}
      {part && <div className="grid gap-1"><Stepper label="시작 마디" value={part.from + 1} min={1} max={9999} onChange={(v) => setPart({ from: v - 1, to: Math.max(part.to, v - 1) })} /><Stepper label="끝 마디" value={part.to + 1} min={part.from + 1} max={9999} onChange={(v) => setPart({ ...part, to: v - 1 })} /></div>}
      {err && <p className="text-sm text-bad" role="alert">{err}</p>}{said && <p className="text-sm text-good" role="status">{said}</p>}
      <button className="btn btn-primary" disabled={!role || !on.length || (role === "fingering" && !sys)} onClick={() => void assign()}>고른 {on.length}줄에 정하기</button>
      <p className="text-sm text-muted">나중에 언제든 바꿀 수 있습니다. 사진이나 PDF에서 인식한 악보는 음을 확인한 뒤에 넣는 것이 좋아 처음에는 빼 두었습니다.</p>
    </div>
  );
  const again = reviews.length > 0 && <section className="p-4 phone:px-0"><h2 className="mb-1 text-base">판이 바뀌어 다시 볼 운지 {reviews.length}개</h2><ul className="border-t border-line">{reviews.slice(0, 100).map((r) => <li key={r.version_id + r.note_id} className="flex items-center gap-3 border-b border-line py-2 text-sm"><b className="w-8 text-center text-lg">{r.raw}</b><span className="min-w-0 flex-1 truncate">{r.title} {r.measure + 1}마디 {midiText(r.midi)}</span><Link className="btn btn-small" to={`/practice/${r.score_id}?tab=finger&note=${encodeURIComponent(r.note_id)}&back=${encodeURIComponent("/dictionary?tab=lines")}`}>보기</Link><button className="btn btn-small" onClick={() => void api("POST", "/fingering/edit", { version_id: r.version_id, system_id: r.system_id || null, key: crypto.randomUUID(), edits: [{ note_id: r.note_id, raw: r.raw, rev: r.rev }] }).then(reload, (e: Error) => setErr(e.message))}>맞음</button></li>)}</ul></section>;
  if (phone) return <div className="grid gap-5">{again}{list.length > 1 && <select className="field" aria-label="줄 묶음" value={at} onChange={(e) => setAt(Number(e.target.value))}>{list.map((x, i) => <option key={i} value={i}>{done(x) ? "✓ " : ""}{x.top.slice(0, 6).map((t) => t.raw).join(" ")} ({x.items.length}줄)</option>)}</select>}{middle}{right}</div>;
  return <div className="desk-panes h-full" style={{ "--left": "230px", "--right": "300px" } as React.CSSProperties}><aside className="pane pane-left"><div className="tree">{nav}</div></aside><section className="pane pane-main">{again}{middle}</section><aside className="pane pane-right">{right}</aside></div>;
}

// ---- 추천 기록, 정확도, 백업 ----

interface History { id: string; kind: string; count: number; created_at: number; undone: boolean; version_id: string; score_id: string; piece_id: string; title: string; changes: { note_id: string; before: { raw: string } | null; after: { raw: string; measure: number } | null }[] | null }
const kinds: Record<string, string> = { apply: "추천 적용", edit: "직접 수정", manual: "직접 수정", lock: "잠금", undo: "되돌리기" };
function Log({ phone }: { phone: boolean }) {
  const h = useGet<History[]>("/fingering/history"), [open, setOpen] = useState(""), [err, setErr] = useState("");
  if (!h.data) return <div className="p-4"><Loading /></div>;
  if (!h.data.length) return <p className="p-6 text-muted phone:px-0">아직 넣은 운지가 없습니다. 악보의 운지 칸에서 구간을 미리 보고 적용하면 여기에 남습니다.</p>;
  return (
    <div className={phone ? "" : "h-full overflow-auto p-4"}>{err && <Failed message={err} />}
      <ul className="border-t border-line">{h.data.map((b) => <li key={b.id} className="border-b border-line py-2.5"><div className="flex flex-wrap items-center gap-x-3 gap-y-1"><button className="min-w-0 flex-1 text-left" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? "" : b.id)}><b>{b.title}</b><span className="block text-sm text-muted">{kinds[b.kind] ?? b.kind} {b.count}개, {when(b.created_at)}{b.undone && ", 되돌림"}</span></button><Link className="btn btn-small" to={`/practice/${b.score_id}?tab=finger`}>악보 열기</Link>{!b.undone && <button className="btn btn-small" onClick={() => void api<{ restored: number; kept: number }>("POST", `/fingering/batches/${b.id}/undo`).then((r) => { setErr(r.kept ? `${r.restored}개를 되돌렸고, 그 뒤에 직접 고친 ${r.kept}개는 그대로 두었습니다.` : ""); h.reload(); }, (e: Error) => setErr(e.message))}>되돌리기</button>}</div>
        {open === b.id && <p className="mt-2 text-sm">{(b.changes ?? []).slice(0, 60).map((c) => <span key={c.note_id} className="mr-3 inline-block">{(c.after?.measure ?? 0) + 1}마디 {c.before?.raw || "없음"} → <b>{c.after?.raw || "없음"}</b></span>)}</p>}</li>)}</ul></div>
  );
}
interface Eval { songs: number; notes: number; offered: number; top1: number; top3: number; held: number; enough: number; enough_hit: number; base: number; overwrite: number; verified: boolean }
function Evaluation({ sys, onClose }: { sys: System; onClose: () => void }) {
  const [v, setV] = useState<Eval | null>(null), [err, setErr] = useState("");
  useEffect(() => { get<Eval>(`/fingering/systems/${sys.id}/evaluation`).then(setV, (e: Error) => setErr(e.message)); }, [sys.id]);
  const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "없음");
  return (
    <Modal title={`${sys.name} 추천 정확도`} onClose={onClose}>
      {err && <Failed message={err} />}{!v && !err && <Loading what="곡을 하나씩 빼고 다시 맞혀 보는 중입니다" />}
      {v && <div className="grid gap-4">
        <p>{v.verified ? "" : <b className="badge badge-warn mr-2">미검증</b>}곡을 하나씩 사전에서 빼고, 나머지 곡만으로 그 곡의 운지를 맞혀 본 결과입니다.{!v.verified && " 표본이 적어 수치를 믿기 어렵습니다. 곡이 더 모이면 다시 확인하세요."}</p>
        <dl className="props"><dt>견준 곡과 음</dt><dd>{v.songs}곡 {v.notes}음</dd><dt>첫 후보가 맞음</dt><dd><b>{pct(v.top1, v.offered)}</b> ({v.offered}음 중 {v.top1})</dd><dt>세 후보 안에 있음</dt><dd>{pct(v.top3, v.offered)}</dd><dt>근거 충분이 맞음</dt><dd><b>{pct(v.enough_hit, v.enough)}</b> ({v.enough}음 중 {v.enough_hit})</dd><dt>보류</dt><dd>{v.held}음 ({pct(v.held, v.notes)})</dd><dt>가장 흔한 기호만 쓸 때</dt><dd>{pct(v.base, v.offered)}</dd><dt>원본을 덮어쓴 음</dt><dd><b className={v.overwrite ? "text-bad" : "text-good"}>{v.overwrite}</b></dd></dl>
      </div>}
    </Modal>
  );
}
interface Restore { applied: boolean; systems: number; meanings: number; same: number; conflicts: string[]; lost: string[]; lines: number; personal: number }
function Backup({ onClose, onDone, sys }: { onClose: () => void; onDone: () => void; sys?: System }) {
  const file = useRef<HTMLInputElement>(null), data = useRef<unknown>(null), [r, setR] = useState<Restore | null>(null), [err, setErr] = useState(""), [said, setSaid] = useState("");
  const send = async (apply: boolean) => { setErr(""); try { const v = await api<Restore>("POST", "/fingering/restore", { backup: data.current, apply }); setR(v); if (apply) { setSaid("백업을 넣었습니다."); onDone(); } } catch (e) { setErr((e as Error).message); } };
  return (
    <Modal title="운지 사전 백업" onClose={onClose}><div className="grid gap-4">
      <p className="text-sm text-muted">표기 체계, 기호의 뜻, 줄 역할, 직접 정한 운지를 파일 하나에 담습니다. 악보는 들어가지 않습니다.</p>
      <div className="flex flex-wrap gap-2"><button className="btn btn-primary" onClick={() => void get<unknown>("/fingering/backup").then((v) => saveBlob(new Blob([JSON.stringify(v, null, 1)], { type: "application/json" }), "해금 운지 사전.json"), (e: Error) => setErr(e.message))}>백업 받기</button><button className="btn" onClick={() => file.current?.click()}>백업에서 되살리기</button>{sys && <a className="btn" href={`/api/v1/fingering/systems/${sys.id}/symbols.csv`} download>기호표 CSV</a>}</div>
      <input ref={file} type="file" hidden accept="application/json,.json" aria-label="백업 파일" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void f.text().then((t) => { data.current = JSON.parse(t); return send(false); }).catch(() => setErr("백업 파일을 읽지 못했습니다.")); }} />
      {err && <Failed message={err} />}
      {r && <div className="grid gap-2 rounded-lg bg-tint p-3 text-sm"><p>새 표기 체계 {r.systems}, 새 뜻 {r.meanings}, 줄 역할 {r.lines}, 직접 정한 운지 {r.personal}, 이미 같은 것 {r.same}</p>{r.conflicts.length > 0 && <p className="text-warn">지금 값과 달라 그대로 두는 것: {r.conflicts.slice(0, 20).join(", ")}</p>}{r.lost.length > 0 && <p className="text-warn">악보를 찾지 못한 것: {r.lost.slice(0, 20).join(", ")}</p>}{!r.applied && <button className="btn btn-primary" onClick={() => void send(true)}>이대로 되살리기</button>}</div>}
      {said && <p className="text-good" role="status">{said}</p>}
    </div></Modal>
  );
}
function EditSystem({ sys, onClose, onSaved }: { sys: System | null; onClose: () => void; onSaved: (id: string) => void }) {
  const pf = usePrefs(), [name, setName] = useState(sys?.name ?? ""), [kind, setKind] = useState<System["kind"]>(sys?.kind ?? "textbook"), [inner, setInner] = useState(sys?.tuning.inner ?? pf.setup.inner), [outer, setOuter] = useState(sys?.tuning.outer ?? pf.setup.outer), [err, setErr] = useState("");
  const save = async () => { try { const s = await api<System>(sys ? "PUT" : "POST", `/fingering/systems${sys ? `/${sys.id}` : ""}`, { name: name.trim(), kind, tuning: { inner, outer } }); onSaved(s.id); } catch (e) { setErr((e as Error).message); } };
  return (
    <Modal title={sys ? "표기 체계 고치기" : "표기 체계 만들기"} onClose={onClose}><form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {err && <Failed message={err} />}
      <label className="grid gap-1 text-sm">이름<input className="field text-base" value={name} placeholder="예: 학원 교재 표기" onChange={(e) => setName(e.target.value)} /></label>
      <Chips label="어디에서 쓰나요?" options={Object.entries(kindName) as [System["kind"], string][]} value={kind} onChange={setKind} />
      <div className="grid gap-1"><p className="text-sm text-muted">조율이 다르면 같은 음도 운지가 달라집니다. 이 체계가 전제하는 두 줄의 음입니다.</p><Stepper label={`안줄 ${midiText(inner, -3)}`} value={inner} min={43} max={69} onChange={setInner} /><Stepper label={`바깥줄 ${midiText(outer, -3)}`} value={outer} min={50} max={76} onChange={setOuter} /></div>
      <button className="btn btn-primary" disabled={!name.trim()}>저장</button>
    </form></Modal>
  );
}
