import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, useGet } from "../lib/api";
import { clock, duration, when } from "../lib/format";
import { usePhone } from "../lib/phone";
import { toolPath } from "../lib/menu";
import { usePrefs } from "../lib/prefs";
import type { Annotation, Dashboard, Doc, Piece, PracticeStats } from "../lib/types";
import { Bar, Failed, Icon, Loading, Modal, Page, Stepper } from "../components/ui";
import { Excerpt } from "../components/excerpt";
import type { Facts } from "../lib/shop";
import { lastUrl } from "../practice/last";
import { suggest, type Tip } from "../practice/suggest";
import { modeNames, type Mode } from "../practice/phase";
import { routines, startRoutine, stepNames, stopRoutine, today, total, useRoutine, type Links, type Routine, type Step, type StepKind } from "../practice/routine";

const quick = [["tune", "조율"], ["metronome", "메트로놈"], ["piano", "기준음"], ["bow", "운궁"], ["scale", "음계"], ["jangdan", "장단"]];

export function Home() {
  const { data, error, reload } = useGet<Dashboard>("/dashboard"), pieces = useGet<Piece[]>("/pieces");
  const phone = usePhone(), [week] = useState(() => { const to = Date.now() + 60_000; return `/practice/stats?from=${to - 7 * 86400_000}&to=${to}`; }), stats = useGet<PracticeStats>(week), facts = useGet<Facts[]>(phone ? null : "/facts");
  const recentScore = [...(pieces.data ?? [])].filter((p) => p.state.last?.score_id).sort((a, b) => b.state.last!.at - a.state.last!.at)[0]?.state.last?.score_id, marks = useGet<Annotation[]>(recentScore ? `/scores/${recentScore}/annotations` : null);
  if (error || pieces.error) return <Page title="홈"><Failed message={error || pieces.error} retry={() => { reload(); pieces.reload(); }} /></Page>;
  if (!data || !pieces.data) return <Page title="홈"><Loading /></Page>;
  const lesson = data.last_lesson, piece = pieces.data.filter((p) => p.state.last).sort((a, b) => b.state.last!.at - a.state.last!.at)[0], last = piece?.state.last;
  const links: Links = { piece: piece && lastUrl(piece), lesson: lesson ? `/learn/${lesson.id}` : undefined }, mins = stats.data?.days.find((d) => d.day === today())?.ms ?? 0;
  const weak = (marks.data ?? []).filter((m) => m.kind === "weak" && m.anchor.m !== undefined).map((m) => { const from = m.anchor.m!, to = m.anchor.to ?? from; return { from, to, name: from === to ? `${from + 1}마디` : `${from + 1}~${to + 1}마디` }; }), plan = suggest(pieces.data, stats.data, lesson ? { id: lesson.id, title: lesson.title, percent: lesson.progress.percent } : undefined, Date.now(), weak);
  if (phone) return <PhoneHome data={data} piece={last ? piece : undefined} links={links} minutes={mins} plan={plan} />;
  const fact = facts.data?.find((f) => f.score_id === last?.score_id);
  return (
    <main className="desk">
      <header className="desk-bar"><h1>이어하기</h1><span className="flex-1" />{quick.map(([k, n]) => <Link key={k} className="btn btn-small" to={toolPath(k)}>{n}</Link>)}</header>
      <div className="desk-panes">
        <section className="pane pane-main p-6">
          {last && piece ? (
            <section aria-label="마지막 곡">
              <div className="flex flex-wrap items-end gap-x-6 gap-y-3"><div className="min-w-0 flex-[1_1_260px]"><h2 className="song text-[32px] leading-tight">{piece.title}</h2><p className="mt-1 text-muted">{[last.label, last.bpm && `${Math.round(last.bpm)}BPM`, modeNames[last.mode as Mode], when(last.at)].filter(Boolean).join(", ")}</p></div><div className="flex gap-2"><Link className="btn" to={`/pieces/${piece.id}`}>곡 정보</Link><Link className="btn btn-primary px-5" to={lastUrl(piece)}><Icon name="play" size={18} />이어서 연습</Link></div></div>
              {fact && <Link to={lastUrl(piece)} aria-label={`${piece.title} 연습하던 마디`} className="mt-4 block"><Excerpt version={fact.version_id} part={fact.analysis.melody} measure={(last.from ?? 0) + 2} span={2} className="h-40" /></Link>}
              {piece.goal && <p className="mt-3">다음 목표: {piece.goal}</p>}
            </section>
          ) : (
            <section className="max-w-xl"><h2 className="text-2xl">악보를 등록하면 여기서 이어집니다</h2><p className="mt-2 text-muted">MuseScore 파일이 든 폴더를 통째로 넣을 수 있습니다. 종이 악보는 휴대폰으로 찍으면 됩니다.</p><div className="mt-4 flex flex-wrap gap-2"><Link className="btn btn-primary" to="/import">악보 등록하기</Link><Link className="btn" to="/tune">조율부터 하기</Link><Link className="btn" to="/lessons">강의 보기</Link></div></section>
          )}
          <PlanList plan={plan} />
          {data.courses.length > 0 && (
            <section className="mt-8"><h2 className="mb-1 text-base">과정별 진도</h2>
              <ul className="border-t border-line">{data.courses.map((c) => { const n = c.lecture_count + c.performance_count, percent = c.duration_ms ? Math.min(100, (c.watched_ms * 100) / c.duration_ms) : 0; return (
                <li key={c.id}><Link to={`/lessons?course=${c.id}`} className="grid grid-cols-[minmax(0,1fr)_minmax(80px,220px)_84px] items-center gap-4 border-b border-line py-2 hover:bg-tint"><span className="truncate font-semibold">{c.title}</span><Bar percent={percent} label={`${c.title} 시청률`} /><span className="text-right text-sm text-muted tabular-nums">{c.completed_count}/{n} 완료</span></Link></li>); })}</ul>
            </section>
          )}
          {!data.courses.length && <p className="mt-8 text-sm text-muted">강의 영상이 아직 없습니다. <Link className="font-semibold text-blue-dark underline" to="/settings?tab=library">설정에서 스캔하기</Link></p>}
        </section>
        <aside className="pane pane-right">
          <TodayRoutine links={links} minutes={mins} />
          {lesson && (
            <section className="pane-sec" aria-label="마지막 강의">
              <h2>마지막 강의</h2><p className="font-semibold">{lesson.title}</p><p className="text-sm text-muted">{lesson.course_title}{lesson.lesson_no ? ` ${lesson.lesson_no}강` : ""}</p>
              <div className="mt-2"><Bar percent={lesson.progress.percent} label="시청률" /></div>
              <p className="mt-1 text-sm text-muted">{lesson.video?.duration_ms ? `${clock(lesson.video.duration_ms)} 중 ` : ""}{clock(lesson.progress.position_ms)}까지, {Math.floor(lesson.progress.percent)}% 시청</p>
              <div className="mt-3 flex flex-wrap gap-2"><Link className="btn btn-primary" to={`/learn/${lesson.id}`}>{clock(lesson.progress.position_ms)}부터 이어보기</Link><Link className="btn" to={`/learn/${lesson.id}?t=0`}>처음부터</Link></div>
            </section>
          )}
          {data.recent_notes.length > 0 && (
            <section className="pane-sec"><div className="mb-1 flex items-baseline justify-between"><h2 className="text-sm">최근 강의 메모</h2><Link className="text-sm text-muted underline" to="/journal?tab=notes">모두 보기</Link></div>
              <ul>{data.recent_notes.slice(0, 5).map((n) => <li key={n.id} className="border-t border-line"><Link to={`/learn/${n.lesson_id}?t=${n.position_ms}`} className="block py-2 hover:text-blue-dark"><span className="line-clamp-2 text-sm whitespace-pre-line">{n.content}</span><span className="text-xs text-muted">{n.lesson_title}, {clock(n.position_ms)}</span></Link></li>)}</ul></section>
          )}
        </aside>
      </div>
    </main>
  );
}

function PlanList({ plan }: { plan: Tip[] }) {
  if (!plan.length) return null;
  return <section className="mt-8 phone:mt-0"><h2 className="mb-1 text-base phone:text-lg">오늘 해 볼 것</h2><ul className="border-t border-line">{plan.map((t) => <li key={t.to}><Link className="flex min-h-12 items-center gap-3 border-b border-line py-2 hover:bg-tint" to={t.to}><span className="min-w-0 flex-1"><b className="font-semibold">{t.name}</b><span className="block text-sm text-muted">{t.why}</span></span>{t.minutes > 0 && <span className="text-sm text-muted">{t.minutes}분</span>}<span className="text-muted"><Icon name="right" size={18} /></span></Link></li>)}</ul></section>;
}

const phoneQuick = [["/capture", "camera", "촬영"], ["/tune?tab=tune", "tune", "조율"], ["/tune?tab=metronome", "metronome", "박자"], ["/tune?tab=ear", "ear", "음정"], ["/record", "rec", "녹음"], ["/remote", "link", "리모컨"]] as const;
/** 휴대전화 홈. 악기를 든 채로 한 번에 누르게, 이어서 할 것을 맨 위에 크게 두고 자주 쓰는 도구를 바로 아래에 모은다 */
function PhoneHome({ data, piece, links, minutes, plan }: { data: Dashboard; piece?: Piece; links: Links; minutes: number; plan: Tip[] }) {
  const last = piece?.state.last, lesson = data.last_lesson;
  return (
    <Page title="누니 뮤직">
      <div className="grid gap-7 [&>*]:min-w-0">
        {last && piece && (
          <section aria-label="마지막 곡">
            <Link className="flex items-start gap-2" to={`/pieces/${piece.id}`}><span className="min-w-0 flex-1"><b className="song line-clamp-2 text-[26px] leading-tight">{piece.title}</b><span className="mt-1 block text-muted">{[last.label, last.bpm && `${Math.round(last.bpm)}BPM`, modeNames[last.mode as Mode]].filter(Boolean).join(", ")}</span></span><span className="mt-2 text-muted"><Icon name="right" /></span></Link>
            {piece.goal && <p className="mt-1 text-sm">다음 목표: {piece.goal}</p>}
            <Link className="btn btn-primary mt-3 min-h-[60px] w-full text-lg" to={lastUrl(piece)}><Icon name="play" />이어서 연습</Link>
          </section>
        )}
        {!last && <section className="grid gap-3"><h2 className="text-xl">첫 악보를 넣어 볼까요?</h2><p className="text-muted">종이 악보를 찍으면 소리 나는 악보로 바꿔 줍니다.</p><Link className="btn btn-primary min-h-[60px] text-lg" to="/capture"><Icon name="camera" />악보 촬영</Link><Link className="btn" to="/scores/new">파일에서 고르기</Link></section>}
        <section aria-label="바로 쓰기"><div className="grid grid-cols-3 gap-2">{phoneQuick.map(([to, icon, n]) => <Link key={to} className="tile" to={to}><Icon name={icon} size={26} />{n}</Link>)}</div></section>
        {lesson && <section aria-label="마지막 강의"><Link className="flex items-center gap-3 border-y border-line py-3 active:bg-tint" to={`/learn/${lesson.id}`} aria-label={`${lesson.title} ${clock(lesson.progress.position_ms)}부터 이어보기`}><span className="text-blue-dark"><Icon name="play" size={26} /></span><span className="min-w-0 flex-1"><b className="line-clamp-1">{lesson.title}</b><span className="mt-1.5 block"><Bar percent={lesson.progress.percent} label="시청률" /></span><span className="mt-1 block text-sm text-muted">{lesson.course_title}{lesson.lesson_no ? ` ${lesson.lesson_no}강` : ""}, {clock(lesson.progress.position_ms)}부터 이어보기</span></span></Link></section>}
        <PlanList plan={plan} />
        <TodayRoutine links={links} minutes={minutes} />
        {!data.courses.length && <p className="text-sm text-muted">강의 영상이 아직 없습니다. <Link className="font-semibold text-blue-dark underline" to="/settings?tab=library">설정에서 스캔하기</Link></p>}
        {data.courses.length > 0 && <section><h2 className="mb-1 text-lg">과정별 진도</h2><ul className="border-t border-line">{data.courses.map((c) => <li key={c.id}><Link to={`/lessons?course=${c.id}`} className="grid min-h-12 grid-cols-[1fr_84px] items-center gap-3 border-b border-line"><span className="truncate font-semibold">{c.title}</span><span className="text-right text-sm text-muted">{c.completed_count}/{c.lecture_count + c.performance_count} 완료</span></Link></li>)}</ul></section>}
      </div>
    </Page>
  );
}

function TodayRoutine({ links, minutes }: { links: Links; minutes: number }) {
  const phone = usePhone(), pf = usePrefs(), own = useGet<Doc<{ steps: Step[] }>[]>("/docs?kind=routine"), run = useRoutine(), go = useNavigate();
  const list: Routine[] = [...routines, ...(own.data ?? []).map((d) => ({ id: d.id, name: d.name, steps: d.data.steps }))], [pick, setPick] = useState(pf.routine?.id ?? "30"), [edit, setEdit] = useState(false);
  const r = list.find((x) => x.id === pick) ?? list[0], done = pf.routine?.id === r.id && pf.routine.day === today() ? pf.routine.done : [], first = r.steps.findIndex((_, i) => !done.includes(i));
  return (
    <section className={phone ? "" : "pane-sec"} aria-label="오늘 루틴">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-base phone:text-lg">오늘 루틴</h2><Link className="text-sm text-muted hover:text-blue" to="/journal">오늘 {duration(minutes)} 연습</Link></div>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="루틴 고르기">{list.map((x) => <button key={x.id} className="chip chip-small" aria-pressed={x.id === r.id} onClick={() => setPick(x.id)}>{x.name}</button>)}<button className="chip chip-small" onClick={() => setEdit(true)}>내 루틴 만들기</button></div>
      <ol className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">{r.steps.map((s, i) => <li key={i} className={done.includes(i) ? "text-good" : ""}>{done.includes(i) ? "✓ " : ""}{s.name ?? stepNames[s.kind]} {s.minutes}분</li>)}</ol>
      <div className={`mt-4 flex gap-2 ${phone ? "[&>*]:flex-1" : ""}`}>{run ? <button className="btn" onClick={stopRoutine}>진행 중인 루틴 그만두기</button> : <button className="btn btn-primary" onClick={() => void go(startRoutine(r, links, Math.max(0, first)))}>{first < 0 ? "한 번 더 하기" : done.length ? `${first + 1}번부터 이어 하기` : `${total(r)}분 루틴 시작`}</button>}</div>
      {edit && <EditRoutine base={own.data?.find((d) => d.id === r.id)} from={r} onClose={() => setEdit(false)} onSaved={(id) => { own.reload(); setPick(id); setEdit(false); }} />}
    </section>
  );
}
function EditRoutine({ base, from, onClose, onSaved }: { base?: Doc<{ steps: Step[] }>; from: Routine; onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState(base?.name ?? "내 루틴"), [steps, setSteps] = useState<Step[]>(from.steps), [err, setErr] = useState("");
  const put = (i: number, s: Partial<Step>) => setSteps(steps.map((x, k) => (k === i ? { ...x, ...s } : x)));
  const save = async (copy = false) => { try { const body = { kind: "routine", name: name.trim() || "내 루틴", data: { steps } }; const d = base && !copy ? await api<Doc>("PUT", `/docs/${base.id}`, { ...body, base_version: base.version }) : await api<Doc>("POST", "/docs", body); onSaved(d.id); } catch (e) { setErr((e as Error).message); } };
  return (
    <Modal title={base ? "루틴 고치기" : "내 루틴 만들기"} onClose={onClose}><div className="grid gap-3">
      {err && <Failed message={err} />}
      <label className="grid gap-1 text-sm">이름<input className="field text-base" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <ol className="grid gap-3">{steps.map((s, i) => <li key={i} className="grid gap-2 rounded-xl border border-line p-3"><div className="flex gap-1"><select className="field field-small" aria-label={`${i + 1}번 연습`} value={s.kind} onChange={(e) => put(i, { kind: e.target.value as StepKind, name: undefined })}>{Object.entries(stepNames).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select><button className="step" aria-label="위로" disabled={!i} onClick={() => setSteps(steps.map((x, k) => (k === i - 1 ? s : k === i ? steps[i - 1] : x)))}>↑</button><button className="step" aria-label="빼기" disabled={steps.length < 2} onClick={() => setSteps(steps.filter((_, k) => k !== i))}>✕</button></div><Stepper label="시간" value={s.minutes} min={1} max={120} unit="분" onChange={(minutes) => put(i, { minutes })} /></li>)}</ol>
      <button className="btn" disabled={steps.length >= 20} onClick={() => setSteps([...steps, { kind: "section", minutes: 5 }])}>순서 더하기</button>
      <div className="flex flex-wrap justify-end gap-2">{base && <button className="btn text-loop" onClick={() => void api("DELETE", `/docs/${base.id}`).then(() => onSaved("30"), (e: Error) => setErr(e.message))}>휴지통으로</button>}{base && <button className="btn" onClick={() => void save(true)}>새 루틴으로</button>}<button className="btn btn-primary" onClick={() => void save()}>저장</button></div>
    </div></Modal>
  );
}
