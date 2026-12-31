import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, useGet } from "../lib/api";
import { clock, duration, when } from "../lib/format";
import { usePhone } from "../lib/phone";
import { usePrefs } from "../lib/prefs";
import type { Dashboard, Doc, Piece, PracticeStats } from "../lib/types";
import { Bar, Failed, Icon, Loading, Modal, Page, Stepper } from "../components/ui";
import { lastUrl } from "../practice/last";
import { modeNames, type Mode } from "../practice/phase";
import { routines, startRoutine, stepNames, stopRoutine, today, total, useRoutine, type Links, type Routine, type Step, type StepKind } from "../practice/routine";

const quick = [["tune", "조율"], ["bow", "운궁"], ["scale", "운지와 음계"], ["metronome", "메트로놈"], ["piano", "피아노 기준음"], ["jangdan", "장단"]];

export function Home() {
  const { data, error, reload } = useGet<Dashboard>("/dashboard"), pieces = useGet<Piece[]>("/pieces");
  const phone = usePhone(), [week] = useState(() => { const to = Date.now() + 60_000; return `/practice/stats?from=${to - 7 * 86400_000}&to=${to}`; }), stats = useGet<PracticeStats>(week);
  if (error || pieces.error) return <Page title="홈"><Failed message={error || pieces.error} retry={() => { reload(); pieces.reload(); }} /></Page>;
  if (!data || !pieces.data) return <Page title="홈"><Loading /></Page>;
  const lesson = data.last_lesson, piece = pieces.data.filter((p) => p.state.last).sort((a, b) => b.state.last!.at - a.state.last!.at)[0], last = piece?.state.last;
  const links: Links = { piece: piece && lastUrl(piece), lesson: lesson ? `/learn/${lesson.id}` : undefined }, mins = stats.data?.days.find((d) => d.day === today())?.ms ?? 0;
  if (phone) return <PhoneHome data={data} piece={last ? piece : undefined} links={links} minutes={mins} />;
  return (
    <Page title={last || lesson ? "이어서 연습" : "해금 연습을 시작해 볼까요?"}>
      {last ? (
        <section className="rounded-[20px] bg-tint p-5 sm:p-8" aria-label="마지막 곡">
          <h2 className="text-[30px] leading-tight sm:text-[38px]">{piece.title}</h2>
          <p className="mt-2 text-lg">{[last.label, last.bpm && `${Math.round(last.bpm)}BPM`, modeNames[last.mode as Mode]].filter(Boolean).join(" · ")}</p>
          {piece.goal && <p className="mt-1 text-muted">다음 목표: {piece.goal}</p>}
          <div className="mt-6 flex flex-wrap gap-2"><Link className="btn btn-primary min-h-[64px] px-8 text-xl" to={lastUrl(piece)}><Icon name="play" />이어서 연습</Link><Link className="btn min-h-[64px]" to={`/pieces/${piece.id}`}>곡 정보</Link></div>
        </section>
      ) : !lesson && (
        <section className="grid gap-3 sm:grid-cols-3">
          {[["/basics?tab=tune", "조율부터 하기", "두 줄을 맞추고 소리를 내 봅니다"], ["/scores/new", "악보 등록하기", "PDF, 사진, MusicXML, MIDI"], ["/lessons", "강의 보기", data.courses.length ? "영상과 악보를 나란히 봅니다" : "아직 등록한 강의가 없습니다"]].map(([to, a, b]) => <Link key={to} to={to} className="rounded-[20px] bg-tint p-6 hover:bg-blue-soft"><b className="block text-xl">{a}</b><span className="text-muted">{b}</span></Link>)}
        </section>
      )}
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <TodayRoutine links={links} minutes={mins} />
        {lesson && (
          <section className="card" aria-label="마지막 강의">
            <p className="text-sm text-muted">{lesson.course_title}{lesson.lesson_no ? ` ${lesson.lesson_no}강` : ""}</p>
            <h2 className="mt-1 text-xl">{lesson.title}</h2>
            <div className="mt-3"><Bar percent={lesson.progress.percent} label="시청률" /></div>
            <p className="mt-1 text-sm text-muted">{lesson.video?.duration_ms ? `${clock(lesson.video.duration_ms)} 중 ` : ""}{clock(lesson.progress.position_ms)}까지 · {Math.floor(lesson.progress.percent)}% 시청</p>
            <div className="mt-4 flex flex-wrap gap-2"><Link className="btn btn-primary" to={`/learn/${lesson.id}`}>{clock(lesson.progress.position_ms)}부터 이어보기</Link><Link className="btn" to={`/learn/${lesson.id}?t=0`}>처음부터</Link></div>
          </section>
        )}
      </div>
      <section className="mt-8"><h2 className="mb-3 text-xl">악보 없이 바로 연습</h2><div className="flex flex-wrap gap-2">{quick.map(([k, n]) => <Link key={k} className="btn min-h-[52px]" to={`/basics?tab=${k}`}>{n}</Link>)}</div></section>
      {!data.courses.length && <p className="mt-8 text-muted">강의 영상이 아직 없습니다. <Link className="font-semibold text-blue-dark underline" to="/settings?tab=library">설정에서 스캔하기</Link></p>}
      {data.courses.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-3 text-xl">과정별 진도</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.courses.map((c) => { const n = c.lecture_count + c.performance_count, percent = c.duration_ms ? Math.min(100, (c.watched_ms * 100) / c.duration_ms) : 0; return (
              <li key={c.id}><Link to={`/lessons?course=${c.id}`} className="block h-full rounded-2xl border border-line p-5 hover:border-blue">
                <span className="flex items-baseline justify-between gap-3"><span className="text-lg font-bold">{c.title}</span><span className="text-sm text-muted">{c.completed_count}/{n} 완료</span></span>
                <span className="mt-3 block"><Bar percent={percent} label={`${c.title} 시청률`} /></span>
                <span className="mt-2 block text-sm text-muted">강의 {c.lecture_count}개{c.performance_count > 0 && `, 연주 ${c.performance_count}개`}{c.duration_ms > 0 && ` · 전체 ${duration(c.duration_ms)}`}</span>
              </Link></li>); })}
          </ul>
        </section>
      )}
      {data.recent_notes.length > 0 && (
        <section className="mt-10">
          <div className="mb-2 flex items-baseline justify-between"><h2 className="text-xl">최근 강의 메모</h2><Link className="text-sm font-semibold text-muted hover:text-blue" to="/journal?tab=notes">모두 보기</Link></div>
          <ul>{data.recent_notes.map((n) => <li key={n.id} className="border-b border-line"><Link to={`/learn/${n.lesson_id}?t=${n.position_ms}`} className="block rounded-xl py-3 hover:bg-tint"><span className="line-clamp-2 whitespace-pre-line">{n.content}</span><span className="text-sm text-muted">{n.course_title} › {n.lesson_title} · {clock(n.position_ms)} · {when(n.updated_at)}</span></Link></li>)}</ul>
        </section>
      )}
    </Page>
  );
}

const phoneQuick = [["tune", "조율"], ["metronome", "메트로놈"], ["bow", "운궁"], ["scale", "음계"], ["ear", "청음"], ["piano", "기준음"], ["jangdan", "장단"]] as const;
/** 휴대전화 홈. 악기를 든 채로 한 번에 누르게, 이어서 할 것을 맨 위에 크게 두고 자주 쓰는 도구를 바로 아래에 모은다 */
function PhoneHome({ data, piece, links, minutes }: { data: Dashboard; piece?: Piece; links: Links; minutes: number }) {
  const last = piece?.state.last, lesson = data.last_lesson;
  return (
    <Page title={last || lesson ? "이어서 연습" : "해금 연습"}>
      <div className="grid gap-7 [&>*]:min-w-0">
        {(last || lesson) && <div className="grid gap-3">
          {last && piece && (
            <section className="rounded-3xl bg-ink p-5 text-white" aria-label="마지막 곡">
              <div className="flex items-start gap-2"><h2 className="line-clamp-2 min-w-0 flex-1 text-[26px] leading-tight">{piece.title}</h2><Link className="iconbtn -mt-1.5 -mr-2.5 text-white/80" aria-label="곡 정보" to={`/pieces/${piece.id}`}><Icon name="right" /></Link></div>
              <p className="mt-1.5 text-white/75">{[last.label, last.bpm && `${Math.round(last.bpm)}BPM`, modeNames[last.mode as Mode]].filter(Boolean).join(" · ")}</p>
              {piece.goal && <p className="mt-1 text-sm text-white/75">다음 목표: {piece.goal}</p>}
              <Link className="btn btn-primary mt-5 min-h-[58px] w-full text-lg" to={lastUrl(piece)}><Icon name="play" />이어서 연습</Link>
            </section>
          )}
          {lesson && (
            <section aria-label="마지막 강의">
              <Link className="flex items-center gap-4 rounded-3xl bg-tint p-4 active:bg-blue-soft" to={`/learn/${lesson.id}`} aria-label={`${lesson.title} ${clock(lesson.progress.position_ms)}부터 이어보기`}>
                <span className="grid size-13 flex-none place-items-center rounded-full bg-white text-blue-dark"><Icon name="play" size={26} /></span>
                <span className="min-w-0 flex-1"><span className="block text-sm text-muted">{lesson.course_title}{lesson.lesson_no ? ` ${lesson.lesson_no}강` : ""}</span><b className="line-clamp-1 text-[17px]">{lesson.title}</b><span className="mt-1.5 block"><Bar percent={lesson.progress.percent} label="시청률" /></span><span className="mt-1 block text-sm text-muted">{clock(lesson.progress.position_ms)}부터 이어보기</span></span>
              </Link>
            </section>
          )}
        </div>}
        {!last && !lesson && (
          <section className="grid gap-2">
            {([["/basics?tab=tune", "tune", "조율부터 하기", "두 줄을 맞추고 소리를 내 봅니다"], ["/scores/new", "score", "악보 등록하기", "사진을 찍거나 파일을 고릅니다"], ["/lessons", "lesson", "강의 보기", data.courses.length ? "영상과 악보를 함께 봅니다" : "아직 등록한 강의가 없습니다"]] as const).map(([to, icon, a, b]) => <Link key={to} to={to} className="flex items-center gap-4 rounded-2xl bg-tint p-4 active:bg-blue-soft"><span className="text-blue-dark"><Icon name={icon} size={28} /></span><span><b className="block text-lg leading-tight">{a}</b><span className="text-sm text-muted">{b}</span></span></Link>)}
          </section>
        )}
        <section aria-label="바로 연습">
          <h2 className="mb-2.5 text-lg">바로 연습</h2>
          <div className="grid grid-cols-4 gap-2">{phoneQuick.map(([k, n]) => <Link key={k} className="tile" to={`/basics?tab=${k}`}><Icon name={k} size={26} />{n}</Link>)}<Link className="tile" to="/scores"><Icon name="score" size={26} />악보</Link></div>
        </section>
        <TodayRoutine links={links} minutes={minutes} />
        {!data.courses.length && <p className="text-muted">강의 영상이 아직 없습니다. <Link className="font-semibold text-blue-dark underline" to="/settings?tab=library">설정에서 스캔하기</Link></p>}
        {data.courses.length > 0 && (
          <section>
            <h2 className="mb-2.5 text-lg">과정별 진도</h2>
            <ul className="strip -mx-4 flex snap-x scroll-px-4 gap-2.5 overflow-x-auto px-4">
              {data.courses.map((c) => <li key={c.id} className="w-[62%] max-w-64 flex-none snap-start"><Link to={`/lessons?course=${c.id}`} className="block rounded-2xl border border-line p-4"><b className="text-[17px]">{c.title}</b><span className="mt-2.5 block"><Bar percent={c.duration_ms ? Math.min(100, (c.watched_ms * 100) / c.duration_ms) : 0} label={`${c.title} 시청률`} /></span><span className="mt-1.5 block text-sm text-muted">{c.completed_count}/{c.lecture_count + c.performance_count} 완료</span></Link></li>)}
            </ul>
          </section>
        )}
        {data.recent_notes.length > 0 && (
          <section>
            <div className="mb-1 flex items-center justify-between"><h2 className="text-lg">최근 강의 메모</h2><Link className="-mr-2 px-2 py-2 text-sm font-semibold text-blue-dark" to="/journal?tab=notes">모두 보기</Link></div>
            <ul>{data.recent_notes.slice(0, 3).map((n) => <li key={n.id} className="border-t border-line"><Link to={`/learn/${n.lesson_id}?t=${n.position_ms}`} className="block py-3"><span className="line-clamp-2 whitespace-pre-line">{n.content}</span><span className="text-sm text-muted">{n.lesson_title} · {clock(n.position_ms)}</span></Link></li>)}</ul>
          </section>
        )}
      </div>
    </Page>
  );
}

function TodayRoutine({ links, minutes }: { links: Links; minutes: number }) {
  const phone = usePhone(), pf = usePrefs(), own = useGet<Doc<{ steps: Step[] }>[]>("/docs?kind=routine"), run = useRoutine(), go = useNavigate();
  const list: Routine[] = [...routines, ...(own.data ?? []).map((d) => ({ id: d.id, name: d.name, steps: d.data.steps }))], [pick, setPick] = useState(pf.routine?.id ?? "30"), [edit, setEdit] = useState(false);
  const r = list.find((x) => x.id === pick) ?? list[0], done = pf.routine?.id === r.id && pf.routine.day === today() ? pf.routine.done : [], first = r.steps.findIndex((_, i) => !done.includes(i));
  return (
    <section className="card" aria-label="오늘 루틴">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-xl">오늘 루틴</h2><Link className="text-sm text-muted hover:text-blue" to="/journal">오늘 {duration(minutes)} 연습</Link></div>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="루틴 고르기">{list.map((x) => <button key={x.id} className="chip chip-small" aria-pressed={x.id === r.id} onClick={() => setPick(x.id)}>{x.name}</button>)}<button className="chip chip-small" onClick={() => setEdit(true)}>내 루틴 만들기</button></div>
      <ol className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">{r.steps.map((s, i) => <li key={i} className={done.includes(i) ? "text-[#0b6b40]" : ""}>{done.includes(i) ? "✓ " : ""}{s.name ?? stepNames[s.kind]} {s.minutes}분</li>)}</ol>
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
