import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { downloadBlob, dropPending, pendingTakes, saveTake, type Pending } from "../audio/recorder";
import { Chips, Confirm, Failed, Loading, Page } from "../components/ui";
import { api, useGet } from "../lib/api";
import { clock, duration, when } from "../lib/format";
import type { PitchRow, PracticeSession, PracticeStats, Recording } from "../lib/types";
import { noteName } from "../music/names";
import { median } from "../pitch/analyze";
import { today } from "../practice/routine";
import { Notes, Studied } from "./my";

export const activityNames: Record<string, string> = { score: "악보 연습", follow: "연주 따라 하기", jeonggan: "정간보 연습", tuning: "조율", bowing: "운궁", scale: "운지와 음계", ear: "청음", metronome: "메트로놈", tone: "기준음", jangdan: "장단", recording: "녹음 비교" };
const colors: Record<string, string> = { score: "var(--c-blue)", jeonggan: "var(--c-good)", basics: "var(--color-star)" };
const groupOf = (a: string) => (a === "score" || a === "jeonggan" ? a : "basics");
const ratings = ["", "처음", "더듬더듬", "끝까지", "안정", "외움"];
const tabs = [["practice", "연습 기록"], ["recordings", "녹음"], ["progress", "강의 진도"], ["favorite", "강의 즐겨찾기"], ["notes", "강의 메모"]];

export function Journal({ first = "practice" }: { first?: string }) {
  const [params, setParams] = useSearchParams(), tab = params.get("tab") ?? first;
  return (
    <Page title="연습일지">
      <div className="mb-6 flex gap-2 overflow-x-auto pb-1 phone:-mx-4 phone:mb-4 phone:px-4" role="tablist">{tabs.map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className="chip flex-none" onClick={() => setParams({ tab: k }, { replace: true })}>{n}</button>)}</div>
      {tab === "recordings" ? <Recordings /> : tab === "notes" ? <Notes /> : tab === "progress" || tab === "favorite" ? <Studied favorite={tab === "favorite"} /> : <Practice />}
    </Page>
  );
}

const DAY = 86400_000, KST = 9 * 3600_000;
/** 한국 날짜로 고른 기간. back 은 몇 번 앞의 기간인지 */
export function period(unit: "day" | "week" | "month", back: number, nowMs = Date.now()): { from: number; to: number; name: string } {
  const d0 = Math.floor((nowMs + KST) / DAY) * DAY, d = new Date(d0), f = (t: number) => { const x = new Date(t); return `${x.getUTCMonth() + 1}월 ${x.getUTCDate()}일`; };
  if (unit === "day") { const a = d0 - back * DAY; return { from: a - KST, to: a + DAY - KST, name: back ? f(a) : "오늘" }; }
  if (unit === "week") { const a = d0 - ((d.getUTCDay() + 6) % 7) * DAY - back * 7 * DAY; return { from: a - KST, to: a + 7 * DAY - KST, name: back ? `${f(a)}~${f(a + 6 * DAY)}` : "이번 주" }; }
  const a = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1), b = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back + 1, 1);
  return { from: a - KST, to: b - KST, name: back ? `${new Date(a).getUTCFullYear()}년 ${new Date(a).getUTCMonth() + 1}월` : "이번 달" };
}

function Practice() {
  const [unit, setUnit] = useState<"day" | "week" | "month">("week"), [back, setBack] = useState(0), p = useMemo(() => period(unit, back), [unit, back]);
  const stats = useGet<PracticeStats>(`/practice/stats?from=${p.from}&to=${p.to}`), sessions = useGet<PracticeSession[]>("/practice/sessions?limit=500"), pitch = useGet<PitchRow[]>("/practice/pitch?limit=100");
  const days = Array.from({ length: Math.round((p.to - p.from) / DAY) }, (_, i) => today(p.from + i * DAY)), sum = stats.data?.days.reduce((a, d) => a + d.ms, 0) ?? 0;
  const list = sessions.data?.filter((s) => s.started_at >= p.from && s.started_at < p.to) ?? [], full = list.filter((s) => s.finished).length, exact = list.filter((s) => s.accurate).length;
  if (stats.error || sessions.error) return <Failed message={stats.error || sessions.error} retry={() => { stats.reload(); sessions.reload(); }} />;
  return (
    <div className="grid gap-8">
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3"><Chips label="기간" options={[["day", "하루"], ["week", "일주일"], ["month", "한 달"]]} value={unit} onChange={(u) => { setUnit(u); setBack(0); }} /><span className="flex items-center gap-2"><button className="step" aria-label="앞 기간" onClick={() => setBack(back + 1)}>‹</button><b className="min-w-24 text-center">{p.name}</b><button className="step" aria-label="뒤 기간" disabled={!back} onClick={() => setBack(back - 1)}>›</button></span></div>
        <dl className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-tint p-5 sm:grid-cols-4">{[["실제 연습", duration(sum)], ["연습한 날", `${stats.data?.days.length ?? 0}일`], ["끝까지 마침", `${full}번`], ["정확하게 했다고 표시", `${exact}번`]].map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="text-xl font-bold" data-testid={k === "실제 연습" ? "practice-total" : undefined}>{v}</dd></div>)}</dl>
        {stats.data && unit !== "day" && <DayChart days={days} stats={stats.data} />}
        {stats.data && unit === "day" && sum > 0 && <ul className="mt-3 grid gap-1">{Object.entries(stats.data.days[0]?.by ?? {}).sort((a, b) => b[1] - a[1]).map(([k, ms]) => <li key={k} className="flex justify-between border-b border-line py-2"><span>{activityNames[k] ?? k}</span><b>{duration(ms)}</b></li>)}</ul>}
        <p className="mt-2 text-sm text-muted">화면을 열어 둔 시간이 아니라 소리를 내거나 연습을 돌린 시간만 셉니다. 날짜는 한국 시각으로 나눕니다.</p>
      </section>
      {!!stats.data?.pieces.length && <section><h2 className="mb-2 text-xl">곡별 연습</h2><ul className="border-t border-line">{stats.data.pieces.map((x) => <li key={x.piece_id} className="border-b border-line"><Link className="flex flex-wrap items-baseline gap-x-3 rounded-xl py-3 hover:bg-tint" to={`/pieces/${x.piece_id}`}><b className="flex-1 text-lg">{x.title}</b><span>{duration(x.ms)}</span><span className="w-full text-sm text-muted">{[x.rounds && `${x.rounds}번 마침`, x.best_bpm && `끝까지 마친 가장 빠른 속도 ${Math.round(x.best_bpm)}BPM`, x.rating && `숙련도 ${ratings[x.rating]}`, x.goal && `다음 목표: ${x.goal}`].filter(Boolean).join(" · ")}</span></Link></li>)}</ul></section>}
      {pitch.data && <Weak rows={pitch.data.filter((r) => r.created_at >= p.from && r.created_at < p.to)} />}
      <section><h2 className="mb-2 text-xl">연습한 순서</h2>{!sessions.data ? <Loading /> : !list.length ? <p className="py-8 text-center text-muted">이 기간에 연습한 기록이 없습니다.</p> : <ul className="border-t border-line">{list.slice(0, 200).map((s) => <Row key={s.id} s={s} onNote={(note) => sessions.set(sessions.data!.map((x) => (x.id === s.id ? { ...x, note } : x)))} />)}</ul>}</section>
    </div>
  );
}
function DayChart({ days, stats }: { days: string[]; stats: PracticeStats }) {
  const by = new Map(stats.days.map((d) => [d.day, d])), max = Math.max(30 * 60_000, ...stats.days.map((d) => d.ms)), H = 130, week = days.length <= 7;
  return (
    <figure className="mt-4">
      <div className="flex items-end gap-1" style={{ height: H + 24 }} role="img" aria-label={`날짜별 연습 시간. ${stats.days.map((d) => `${d.day} ${duration(d.ms)}`).join(", ")}`}>
        {days.map((d) => { const v = by.get(d), g = { score: 0, jeonggan: 0, basics: 0 } as Record<string, number>; for (const [a, ms] of Object.entries(v?.by ?? {})) g[groupOf(a)] += ms; return (
          <div key={d} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${d} ${duration(v?.ms ?? 0)}`}>
            {week && !!v && <span className="text-xs text-muted">{duration(v.ms)}</span>}
            <div className="flex w-full max-w-10 flex-col-reverse gap-px overflow-hidden rounded-t">{Object.entries(g).map(([k, ms]) => ms > 0 && <i key={k} className="block w-full" style={{ height: Math.max(2, (ms / max) * (H - 20)), background: colors[k] }} />)}</div>
            <span className={`mt-1 h-5 text-xs ${d === today() ? "font-bold" : "text-muted"}`}>{week ? "일월화수목금토"[new Date(d).getUTCDay()] : Number(d.slice(8)) % 5 === 0 || d.endsWith("-01") ? Number(d.slice(8)) : ""}</span>
          </div>); })}
      </div>
      <figcaption className="mt-1 flex gap-4 border-t border-line pt-2 text-sm text-muted">{[["score", "악보"], ["jeonggan", "정간보"], ["basics", "기초연습"]].map(([k, n]) => <span key={k} className="flex items-center gap-1.5"><i className="size-3 rounded-sm" style={{ background: colors[k] }} />{n}</span>)}</figcaption>
    </figure>
  );
}
function Row({ s, onNote }: { s: PracticeSession; onNote: (v: string) => void }) {
  const [edit, setEdit] = useState<string | null>(null), [err, setErr] = useState("");
  const save = async () => { try { await api("PUT", `/practice/sessions/${s.id}`, { activity: s.activity, piece_id: s.piece_id, score_id: s.score_id, mode: s.mode, range: s.range, bpm: null, rounds: s.rounds, finished: s.finished, accurate: s.accurate, note: edit, spans: [] }); onNote(edit!); setEdit(null); setErr(""); } catch (e) { setErr((e as Error).message); } };
  return (
    <li className="border-b border-line py-3">
      <div className="flex flex-wrap items-center gap-x-3"><b className="flex-1">{s.piece_title ? <Link className="hover:text-blue-dark" to={`/pieces/${s.piece_id}`}>{s.piece_title}</Link> : activityNames[s.activity] ?? s.activity}</b>{s.finished && <span className="badge">끝까지</span>}{s.accurate && <span className="badge badge-good">정확하게</span>}<span>{duration(s.active_ms)}</span><button className="btn btn-small" onClick={() => setEdit(edit === null ? s.note : null)}>메모</button></div>
      <p className="text-sm text-muted">{[when(s.started_at), s.piece_title && activityNames[s.activity], s.range.label, s.bpm && `${Math.round(s.bpm)}BPM`, s.rounds > 0 && `${s.rounds}번`].filter(Boolean).join(" · ")}</p>
      {edit === null ? s.note && <p className="mt-1 whitespace-pre-line">{s.note}</p> : <div className="mt-2 grid gap-2"><textarea className="field" rows={2} aria-label="연습 메모" value={edit} onChange={(e) => setEdit(e.target.value)} />{err && <Failed message={err} />}<button className="btn btn-small btn-primary justify-self-start" onClick={() => void save()}>저장</button></div>}
    </li>
  );
}
/** 등록한 운지를 기준으로 묶는다. 마이크로 어떤 손가락을 썼는지는 알 수 없다 */
export function weakRows(rows: PitchRow[]) {
  const notes = new Map<number, number[]>(), fings = new Map<string, number[]>();
  for (const r of rows) for (const n of r.data.notes ?? []) {
    if (n.cents === undefined || n.verdict === "held") continue;
    notes.set(n.midi, [...(notes.get(n.midi) ?? []), n.cents]);
    if (n.finger) { const k = `${n.string === "in" ? "안줄 " : n.string === "out" ? "바깥줄 " : ""}${n.finger === "0" ? "개방현" : `${n.finger}지`}`; fings.set(k, [...(fings.get(k) ?? []), n.cents]); }
  }
  const rank = <K,>(m: Map<K, number[]>) => [...m].filter(([, v]) => v.length >= 8).map(([k, v]) => ({ k, n: v.length, mid: Math.round(median(v)), off: Math.round(median(v.map(Math.abs))) })).sort((a, b) => b.off - a.off).slice(0, 5);
  return { notes: rank(notes), fings: rank(fings), count: [...notes.values()].reduce((a, v) => a + v.length, 0) };
}
function Weak({ rows }: { rows: PitchRow[] }) {
  const w = useMemo(() => weakRows(rows), [rows]), say = (v: number) => (Math.abs(v) < 3 ? "치우침 없음" : `${Math.abs(v)}센트 ${v > 0 ? "높게" : "낮게"} 치우침`);
  return (
    <section><h2 className="mb-2 text-xl">자주 어긋난 음과 손가락</h2>
      {!w.notes.length ? <p className="notice">{w.count ? `판단한 음이 ${w.count}개뿐이라 아직 보여 드리지 않습니다. 같은 음을 여덟 번 넘게 켜면 나타납니다.` : "이 기간에 분석한 연주가 없습니다. 연습 화면에서 마이크를 켜고 따라 켜면 모입니다."}</p> : <div className="grid gap-6 sm:grid-cols-2">{([["음", w.notes.map((x) => ({ ...x, k: noteName(x.k) }))], ["등록한 운지 기준", w.fings]] as const).map(([t, l]) => <div key={t}><h3 className="mb-1 text-base">{t}</h3>{l.length ? <ul>{l.map((x) => <li key={x.k} className="flex justify-between gap-2 border-b border-line py-2"><b>{x.k}</b><span className="text-sm">보통 {x.off}센트 차이, {say(x.mid)} <span className="text-muted">({x.n}번)</span></span></li>)}</ul> : <p className="text-sm text-muted">악보에 손가락을 표시해 두면 손가락별로도 모입니다.</p>}</div>)}</div>}
      <p className="mt-2 text-sm text-muted">실제로 어느 손가락으로 짚었는지는 마이크로 알 수 없어, 악보에 적어 둔 손가락으로 묶었습니다.</p>
    </section>
  );
}

function Recordings() {
  const { data, error, reload, set } = useGet<Recording[]>("/recordings"), [left, setLeft] = useState<Pending[]>([]), [busy, setBusy] = useState(""), [err, setErr] = useState(""), [drop, setDrop] = useState("");
  const load = useCallback(() => { void pendingTakes().then(setLeft); }, []);
  useEffect(load, [load]);
  const retry = async (p: Pending) => { setBusy(p.id); setErr(""); try { await saveTake(p.id, p.blob, p.info); reload(); } catch (e) { setErr((e as Error).message); } setBusy(""); load(); };
  return (
    <div className="grid gap-6">
      {left.length > 0 && <section className="rounded-2xl border border-loop p-4"><h2 className="text-lg">아직 올리지 못한 녹음</h2><p className="text-sm text-muted">이 기기에만 있습니다. 다시 올리거나 파일로 받아 두세요.</p>{err && <Failed message={err} />}<ul>{left.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-2 border-t border-line py-2"><span className="flex-1">{p.info.title || "녹음"} <span className="text-sm text-muted">{when(p.info.created_at)} · {clock(p.info.duration_ms)}{p.error && ` · ${p.error}`}</span></span><button className="btn btn-small btn-primary" disabled={!!busy} onClick={() => void retry(p)}>{busy === p.id ? "올리는 중" : "다시 올리기"}</button><button className="btn btn-small" onClick={() => downloadBlob(p.blob, `${p.info.title || "녹음"}.${p.blob.type.includes("mp4") ? "m4a" : p.blob.type.includes("ogg") ? "ogg" : "webm"}`)}>파일로 받기</button><button className="btn btn-small text-loop" onClick={() => setDrop(p.id)}>지우기</button></li>)}</ul></section>}
      {drop && <Confirm text="이 기기에 있는 녹음을 지울까요? 서버에 올리지 않아 되살릴 수 없습니다." yes="지우기" onYes={() => void dropPending(drop).then(load)} onClose={() => setDrop("")} />}
      {error ? <Failed message={error} retry={reload} /> : !data ? <Loading /> : !data.length ? <p className="py-8 text-center text-muted">저장한 녹음이 없습니다. 연습 화면 아래의 녹음 단추로 남길 수 있습니다.</p> : <ul className="border-t border-line">{data.map((r) => <li key={r.id} className="flex items-center gap-2 border-b border-line"><Link className="min-w-0 flex-1 rounded-xl py-3 hover:bg-tint" to={`/recordings/${r.id}`}><b className="block truncate">{r.title || r.piece_title || "녹음"}</b><span className="text-sm text-muted">{[when(r.created_at), clock(r.duration_ms), r.range.label, r.bpm && `${Math.round(r.bpm)}BPM`].filter(Boolean).join(" · ")}</span></Link><button className="btn btn-small" onClick={() => void api("DELETE", `/recordings/${r.id}`).then(() => set(data.filter((x) => x.id !== r.id)), (e: Error) => setErr(e.message))}>휴지통으로</button></li>)}</ul>}
    </div>
  );
}
