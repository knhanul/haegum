import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Chips, Confirm, Failed, Loading, Page, Stepper, Check } from "../components/ui";
import { lessonLabel } from "../components/lesson-row";
import { api, get, useGet } from "../lib/api";
import { clock, plain } from "../lib/format";
import type { Course, Lesson, LessonScore, Link as ScoreLink, Piece, PieceDetail, Score } from "../lib/types";
import { useClip } from "../lib/use-clip";
import { useScore } from "../lib/use-score";
import { clipPath, fine, isClip, parseTime } from "../practice/follow";
import { carryMarks } from "./piece";

type Tab = "clips" | "scores";
export function VideosPage() {
  const [params, setParams] = useSearchParams(), tab: Tab = params.get("tab") === "scores" ? "scores" : "clips", lesson = params.get("lesson");
  return (
    <Page title="동영상 관리" actions={<Link className="btn btn-small" to="/lessons">강의실</Link>}>
      <div className="mb-6 flex gap-2" role="tablist">{([["clips", "연주 구간"], ["scores", "강의별 악보 넣기"]] as [Tab, string][]).map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className="chip" onClick={() => setParams(k === "clips" ? {} : { tab: k })}>{n}</button>)}</div>
      {tab === "scores" ? <ImportScores /> : lesson ? <ClipEditor key={lesson} lessonId={lesson} clipId={params.get("clip")} /> : <LessonPicker />}
    </Page>
  );
}

// ---- 강의 고르기 ----

function LessonPicker() {
  const lessons = useGet<Lesson[]>("/progress"), clips = useGet<ScoreLink[]>("/clips");
  const [course, setCourse] = useState(""), [q, setQ] = useState("");
  const courses = useMemo(() => [...new Map((lessons.data ?? []).map((l) => [l.course_id, l.course_title]))], [lessons.data]);
  if (lessons.error || clips.error) return <Failed message={lessons.error || clips.error} retry={() => { lessons.reload(); clips.reload(); }} />;
  if (!lessons.data || !clips.data) return <Loading />;
  const at = course || courses[0]?.[0] || "", list = lessons.data.filter((l) => l.video && l.course_id === at && plain(l.title + l.song_title).includes(plain(q)));
  return (
    <>
      <p className="mb-4 text-muted">강의를 고르고 강사가 연주하는 부분의 시작과 끝을 정하면, 그 영상과 악보를 함께 보며 따라 켤 수 있습니다.</p>
      {clips.data.length > 0 && <section className="mb-8"><h2 className="mb-2 text-xl">정해 둔 연주 구간</h2><ul className="border-t border-line">{clips.data.map((c) => <ClipRow key={c.id} clip={c} showLesson />)}</ul></section>}
      <h2 className="mb-2 text-xl">강의에서 찾기</h2>
      <div className="flex flex-wrap gap-2">{courses.map(([id, title]) => <button key={id} className="chip" aria-pressed={at === id} onClick={() => setCourse(id)}>{title}</button>)}</div>
      <input className="field mt-3 max-w-md" type="search" placeholder="제목이나 곡명으로 찾기" aria-label="강의 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-3 border-t border-line">{list.map((l) => { const n = clips.data!.filter((c) => c.lesson_id === l.id).length; return (
        <li key={l.id} className="border-b border-line"><Link className="flex items-center gap-3 rounded-xl py-3 hover:bg-tint" to={`/videos?lesson=${l.id}`}>
          <span className="w-16 flex-none text-center font-bold text-blue-dark">{lessonLabel(l) || "연주"}</span><span className="min-w-0 flex-1">{l.song_title || l.title}</span>{n > 0 && <span className="badge badge-good">연주 구간 {n}</span>}<span className="text-sm text-muted">{l.video!.duration_ms ? clock(l.video!.duration_ms) : ""}</span>
        </Link></li>); })}</ul>
      {!list.length && <p className="py-8 text-center text-muted">영상이 있는 강의가 없습니다.</p>}
    </>
  );
}

function ClipRow({ clip: c, showLesson, onEdit, onDrop }: { clip: ScoreLink; showLesson?: boolean; onEdit?: () => void; onDrop?: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-2 border-b border-line py-3">
      <span className="min-w-0 flex-1 basis-52"><b className="block">{c.label || c.piece_title}</b><span className="text-sm text-muted">{[showLesson && `${c.course_title}${c.lesson_no ? ` ${c.lesson_no}강` : ""}`, c.label && c.piece_title, `${clock(c.start_ms!)}~${clock(c.end_ms!)}`, c.anchor.sync?.length ? "박자 맞춤" : "박자 맞추기 전"].filter(Boolean).join(" · ")}</span></span>
      <span className="flex flex-wrap gap-1.5"><Link className="btn btn-small btn-primary" to={clipPath(c, showLesson ? "/videos" : `/videos?lesson=${c.lesson_id}`)}>따라 하기</Link>{onEdit ? <button className="btn btn-small" onClick={onEdit}>고치기</button> : <Link className="btn btn-small" to={`/videos?lesson=${c.lesson_id}&clip=${c.id}`}>고치기</Link>}{onDrop && <button className="btn btn-small text-loop" onClick={onDrop}>지우기</button>}</span>
    </li>
  );
}

// ---- 연주 구간 정하기 ----

interface Draft { id: string; start: number | null; end: number | null; score: string; piece: string; from: number; to: number; once: boolean; label: string }
const blank: Draft = { id: "", start: null, end: null, score: "", piece: "", from: 0, to: 0, once: false, label: "" };
const draftOf = (c: ScoreLink): Draft => ({ id: c.id, start: c.start_ms, end: c.end_ms, score: c.score_id ?? "", piece: c.piece_id, from: c.anchor.from !== undefined ? c.anchor.from + 1 : 0, to: c.anchor.to !== undefined ? c.anchor.to + 1 : 0, once: !!c.anchor.once, label: c.label });

function ClipEditor({ lessonId, clipId }: { lessonId: string; clipId: string | null }) {
  const lesson = useGet<Lesson>(`/lessons/${lessonId}`), links = useGet<ScoreLink[]>(`/lessons/${lessonId}/links`);
  const error = lesson.error || links.error;
  if (error) return <Failed message={error} retry={() => { lesson.reload(); links.reload(); }} />;
  if (!lesson.data || !links.data) return <Loading />;
  if (!lesson.data.video) return <p className="notice">이 강의에는 영상이 없습니다.</p>;
  return <Editor lesson={lesson.data} links={links.data} reload={links.reload} first={links.data.find((l) => l.id === clipId && isClip(l))} />;
}

function Editor({ lesson, links, reload, first }: { lesson: Lesson; links: ScoreLink[]; reload: () => void; first?: ScoreLink }) {
  const nav = useNavigate(), clips = links.filter(isClip), pieces = useGet<Piece[]>("/pieces");
  const [d, setD] = useState<Draft>(first ? draftOf(first) : blank), [err, setErr] = useState(""), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false), [drop, setDrop] = useState(""), [drag, setDrag] = useState<number | null>(null);
  const until = useRef<number | null>(null); // 미리 볼 때 멈출 시각
  const clip = useClip(lesson.video!.id, first?.start_ms ?? lesson.progress.position_ms, (ms) => { if (until.current !== null && ms >= until.current) { until.current = null; clip.pause(); } });
  // 이 강의의 곡에서 연주할 수 있는 악보를 먼저 보인다
  const near = useMemo(() => [...new Set(links.map((l) => l.piece_id))], [links]);
  const [own, setOwn] = useState<Score[] | null>(null), [other, setOther] = useState("");
  const ask = [...near, ...(other && !near.includes(other) ? [other] : []), ...(d.piece && !near.includes(d.piece) && d.piece !== other ? [d.piece] : [])], key = ask.join();
  useEffect(() => {
    let live = true;
    Promise.all(ask.map((id) => get<PieceDetail>(`/pieces/${id}`).catch(() => null))).then((l) => { if (live) setOwn(l.flatMap((p) => p?.scores.filter((s) => s.version_id && !s.trashed_at) ?? [])); });
    return () => { live = false; };
  }, [key]);
  const chosen = own?.find((s) => s.id === d.score), open = useScore(d.score || null), count = open.data?.score.measures.length ?? 0;
  useEffect(() => { if (!d.score && own?.length === 1) setD((v) => ({ ...v, score: own[0].id, piece: own[0].piece_id })); }, [own]);

  const put = (v: Partial<Draft>) => { setMsg(""); setErr(""); setD((o) => ({ ...o, ...v })); };
  const jump = (by: number) => { until.current = null; clip.seek(Math.min(clip.length || Infinity, clip.now() + by)); };
  const preview = (a: number, b: number) => { until.current = b; clip.seek(a); clip.play(); };
  const ready = d.start !== null && d.end !== null && d.end - d.start >= 1000 && !!chosen;
  const save = async (go?: "play" | "sync") => {
    if (d.start === null || d.end === null) return setErr("시작과 끝을 먼저 정해 주세요.");
    if (d.end - d.start < 1000) return setErr("끝은 시작보다 1초 이상 뒤여야 합니다.");
    if (!chosen) return setErr("함께 볼 악보를 골라 주세요.");
    const old = clips.find((c) => c.id === d.id), range = d.from > 0 ? { from: d.from - 1, to: Math.max(d.from, d.to || count) - 1 } : {};
    // 악보나 마디를 바꾸면 전에 맞춘 박자는 쓸 수 없다
    const same = old && old.score_id === chosen.id && old.anchor.from === (range as { from?: number }).from && old.anchor.to === (range as { to?: number }).to && !!old.anchor.once === d.once;
    const sync = same ? old.anchor.sync?.filter(([, t]) => t >= d.start! && t <= d.end!) : undefined;
    setBusy(true); setErr("");
    try {
      const r = await api<{ id: string }>(d.id ? "PUT" : "POST", d.id ? `/links/${d.id}` : "/links", { lesson_id: lesson.id, piece_id: chosen.piece_id, score_id: chosen.id, start_ms: d.start, end_ms: d.end, anchor: { ...range, play: true, ...(d.once ? { once: true } : {}), ...(sync?.length ? { sync } : {}) }, label: d.label.trim() });
      if (go) return void nav(`${clipPath({ id: r.id, lesson_id: lesson.id }, `/videos?lesson=${lesson.id}`)}${go === "sync" ? "&sync=1" : ""}`);
      setD((o) => ({ ...o, id: r.id })); setMsg("저장했습니다."); reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const len = clip.length || lesson.video!.duration_ms || 1, t = drag ?? clip.time, pct = (v: number) => `${Math.min(100, Math.max(0, (v / len) * 100))}%`;
  const small = (by: number, name: string) => <button type="button" className="btn btn-small px-2.5 tabular-nums" onClick={() => jump(by)} aria-label={`${name} ${by < 0 ? "뒤로" : "앞으로"}`}>{by < 0 ? "−" : "＋"}{name}</button>;
  const side = (k: "start" | "end", name: string) => (
    <div className="rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-2"><span className="font-semibold">{name}</span><TimeField label={`${name} 시각`} value={d[k]} onChange={(v) => put({ [k]: v })} /></div>
      <div className="mt-2 flex flex-wrap gap-1.5"><button type="button" className="btn btn-small border-loop text-loop" onClick={() => put({ [k]: Math.round(clip.now()) })}>지금을 {name}으로</button>
        <button type="button" className="btn btn-small" disabled={d[k] === null} aria-label={`${name} 0.1초 당기기`} onClick={() => put({ [k]: Math.max(0, d[k]! - 100) })}>−0.1</button><button type="button" className="btn btn-small" disabled={d[k] === null} aria-label={`${name} 0.1초 늦추기`} onClick={() => put({ [k]: d[k]! + 100 })}>＋0.1</button>
        <button type="button" className="btn btn-small" disabled={d[k] === null} onClick={() => (k === "start" ? preview(d.start!, d.start! + 4000) : preview(Math.max(0, d.end! - 4000), d.end!))}>{k === "start" ? "시작 듣기" : "끝 듣기"}</button></div>
    </div>
  );
  return (
    <>
      <p className="mb-3 flex flex-wrap items-center gap-2"><Link className="btn btn-small" to="/videos">다른 강의</Link><b>{lesson.course_title} {lessonLabel(lesson)}</b><span className="text-muted">{lesson.song_title || lesson.title}</span></p>
      {clips.length > 0 && <ul className="mb-5 border-t border-line">{clips.map((c) => <ClipRow key={c.id} clip={c} onEdit={() => { setD(draftOf(c)); setMsg(""); setErr(""); clip.seek(c.start_ms!); }} onDrop={() => setDrop(c.id)} />)}</ul>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="min-w-0" aria-label="영상에서 연주 찾기">
          <div className="relative grid aspect-video place-items-center overflow-hidden rounded-xl bg-[#0b0f1a]">
            <video {...clip.props} className="size-full object-contain" aria-label={lesson.title} onClick={() => { until.current = null; clip.toggle(); }} />
            {clip.waiting && !clip.error && <p className="absolute rounded-full bg-black/70 px-4 py-1.5 text-white" role="status">영상을 받는 중입니다</p>}
            {clip.error && <div className="absolute inset-0 grid place-content-center gap-3 bg-ink/90 p-4 text-center text-white" role="alert"><p>{clip.error}</p><button className="btn mx-auto text-ink" onClick={clip.retry}>다시 시도</button></div>}
          </div>
          <div className="mt-2 flex items-center gap-3"><span className="w-20 text-sm font-semibold tabular-nums" data-testid="editor-time">{fine(t)}</span>
            <div className="seek min-w-0 flex-1"><div className="rail"><div className="fill" style={{ width: pct(t) }} />{d.start !== null && d.end !== null && d.end > d.start && <div className="loop" style={{ left: pct(d.start), width: `${((d.end - d.start) / len) * 100}%` }} />}</div>{d.start !== null && <div className="mark" style={{ left: pct(d.start) }} />}{d.end !== null && <div className="mark" style={{ left: pct(d.end) }} />}<div className="thumb" style={{ left: pct(t) }} />
              <input type="range" min={0} max={len} step={100} value={t} aria-label="영상 위치" aria-valuetext={clock(t)} onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={() => { if (drag !== null) { until.current = null; clip.seek(drag); setDrag(null); } }} onKeyUp={() => { if (drag !== null) { clip.seek(drag); setDrag(null); } }} onBlur={() => setDrag(null)} /></div>
            <span className="w-14 text-right text-sm text-muted tabular-nums">{clock(len)}</span></div>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">{small(-60_000, "1분")}{small(-10_000, "10초")}{small(-1000, "1초")}<button type="button" className="btn btn-primary min-w-24" onClick={() => { until.current = null; clip.toggle(); }}>{clip.playing ? "일시정지" : "재생"}</button>{small(1000, "1초")}{small(10_000, "10초")}{small(60_000, "1분")}
            <select className="btn btn-small appearance-auto px-2" aria-label="재생 속도" value={clip.rate} onChange={(e) => clip.setRate(Number(e.target.value))}>{[0.5, 1, 1.5, 2, 3].map((r) => <option key={r} value={r}>{r}배속</option>)}</select></div>
        </section>
        <section className="grid content-start gap-3" aria-label="연주 구간">
          <h2 className="text-xl">{d.id ? "연주 구간 고치기" : "새 연주 구간"}</h2>
          {err && <Failed message={err} />}
          {side("start", "시작")}{side("end", "끝")}
          <p className="text-sm text-muted">{d.start !== null && d.end !== null && d.end > d.start ? `길이 ${fine(d.end - d.start)}. ` : ""}첫 음이 나기 직전을 시작으로 잡으면 박자를 맞추기 쉽습니다.</p>
          <label className="grid gap-1 text-sm">함께 볼 악보<select className="field text-base" value={d.score} onChange={(e) => { const s = own?.find((x) => x.id === e.target.value); put({ score: e.target.value, piece: s?.piece_id ?? "", from: 0, to: 0 }); }}><option value="">고르세요</option>{own?.map((s) => <option key={s.id} value={s.id}>{s.piece_title}{s.title && s.title !== s.piece_title ? ` · ${s.title}` : ""}</option>)}</select></label>
          {own?.length === 0 && <p className="rounded-xl bg-[#fff0d0] px-4 py-3 text-sm text-[#7a4d00]">이 강의에 이어진 연주용 악보가 없습니다. <Link className="font-semibold underline" to="/videos?tab=scores">강의별 악보 넣기</Link>에서 MusicXML을 올리거나 아래에서 다른 곡을 고르세요.</p>}
          <label className="grid gap-1 text-sm">다른 곡의 악보 찾기<select className="field text-base" value={other} onChange={(e) => setOther(e.target.value)}><option value="">이 강의의 곡만</option>{pieces.data?.filter((p) => p.playable > 0 && !near.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
          {open.error && d.score && <Failed message={open.error} />}
          {count > 0 && <div className="grid gap-1"><Check label="악보의 일부만 연주함" on={d.from > 0} onChange={(v) => put(v ? { from: 1, to: count } : { from: 0, to: 0 })} />
            {d.from > 0 && <><Stepper label="처음 마디" value={d.from} min={1} max={count} onChange={(v) => put({ from: v, to: Math.max(v, d.to) })} /><Stepper label="끝 마디" value={d.to || count} min={d.from} max={count} onChange={(v) => put({ to: v })} /></>}
            {open.data!.score.measures.some((m) => m.backward || m.endings.length || m.marks.size > 0) && <Check label="반복 기호를 따르지 않고 한 번만 연주함" on={d.once} onChange={(once) => put({ once })} />}</div>}
          <label className="grid gap-1 text-sm">이름 (비우면 곡 이름)<input className="field text-base" placeholder="예: 전체 시범 연주" value={d.label} onChange={(e) => put({ label: e.target.value })} /></label>
          <div className="flex flex-wrap gap-2"><button className="btn btn-primary" disabled={busy || !ready} onClick={() => void save("play")}>저장하고 따라 하기</button><button className="btn" disabled={busy || !ready} onClick={() => void save("sync")}>저장하고 박자 맞추기</button><button className="btn" disabled={busy || !ready} onClick={() => void save()}>저장</button>{(d.id || d.start !== null) && <button className="btn" onClick={() => { setD({ ...blank, score: own?.length === 1 ? own[0].id : "", piece: own?.length === 1 ? own[0].piece_id : "" }); setMsg(""); setErr(""); }}>새로 정하기</button>}</div>
          <p className="h-5 text-sm" role="status">{msg}</p>
        </section>
      </div>
      {drop && <Confirm text="이 연주 구간을 지울까요? 영상과 악보는 그대로 남습니다." yes="지우기" onClose={() => setDrop("")} onYes={() => void api("DELETE", `/links/${drop}`).then(() => { if (d.id === drop) setD(blank); reload(); }, (e: Error) => setErr(e.message))} />}
    </>
  );
}

function TimeField({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => { if (typed !== null) { const v = parseTime(typed); if (!typed.trim()) onChange(null); else if (!Number.isNaN(v)) onChange(v); } setTyped(null); };
  return <input className="h-10 w-28 rounded-lg border border-line text-center font-semibold tabular-nums" aria-label={label} placeholder="12:34.5" value={typed ?? (value === null ? "" : fine(value))} onChange={(e) => setTyped(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />;
}

// ---- 강의별 악보 넣기 ----

const stateText: Record<LessonScore["state"], [string, string]> = { new: ["새 악보", "badge-good"], replace: ["새 판으로 바꿈", "badge-warn"], same: ["이미 넣은 악보", ""], unmatched: ["강의를 골라 주세요", "badge-warn"], error: ["읽지 못함", "badge-bad"], skip: ["건너뜀", ""] };
const base64 = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^[^,]*,/, "")); r.onerror = () => no(new Error(`${f.name} 파일을 읽지 못했습니다.`)); r.readAsDataURL(f); });

function ImportScores() {
  const courses = useGet<Course[]>("/courses"), lessons = useGet<Lesson[]>("/progress");
  const [course, setCourse] = useState(""), [files, setFiles] = useState<{ name: string; data: string }[]>([]), [rows, setRows] = useState<LessonScore[] | null>(null), [done, setDone] = useState<LessonScore[] | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set()), [err, setErr] = useState(""), [busy, setBusy] = useState(""), [over, setOver] = useState(false), [edit, setEdit] = useState("");
  const input = useRef<HTMLInputElement>(null), at = course || courses.data?.[0]?.id || "", list = (lessons.data ?? []).filter((l) => l.course_id === at);
  const name = (id: string) => { const l = lessons.data?.find((x) => x.id === id); return l ? lessonLabel(l) || l.title : ""; };
  const send = async (f: typeof files, choices: { name: string; lesson_ids: string[]; skip?: boolean }[], apply: boolean, courseId = at) => (await api<{ rows: LessonScore[] }>("POST", "/lesson-scores/import", { course_id: courseId, files: f, choices, apply })).rows;
  const preview = async (f: typeof files, courseId = at) => { setBusy("강의를 찾는 중입니다"); setErr(""); setDone(null); setEdit(""); try { setRows(await send(f, [], false, courseId)); setSkip(new Set()); } catch (e) { setErr((e as Error).message); setRows(null); } setBusy(""); };
  const add = async (l: FileList | File[]) => {
    const pick = Array.from(l), bad = pick.filter((f) => !/\.(zip|musicxml|xml|mxl)$/i.test(f.name));
    if (bad.length) return setErr(`MusicXML, MXL, ZIP 파일만 넣을 수 있습니다: ${bad.map((f) => f.name).join(", ")}`);
    if (pick.reduce((a, f) => a + f.size, 0) > 64 << 20) return setErr("한 번에 64MB까지 넣을 수 있습니다.");
    if (!pick.length) return;
    try { const f = await Promise.all(pick.map(async (x) => ({ name: x.name.normalize("NFC"), data: await base64(x) }))); setFiles(f); await preview(f); } catch (e) { setErr((e as Error).message); }
  };
  const use = rows?.filter((r) => !skip.has(r.name) && r.lesson_ids.length && r.state !== "error") ?? [];
  const apply = async () => {
    setBusy("악보를 넣는 중입니다"); setErr("");
    try {
      const out = await send(files, rows!.map((r) => ({ name: r.name, lesson_ids: r.lesson_ids, skip: !use.includes(r) })), true);
      for (const r of out) if (r.previous_version_id && r.version_id) await carryMarks(r.score_id, r.previous_version_id, r.version_id).catch(() => 0); // 적어 둔 운지와 메모를 새 판으로 옮긴다
      setDone(out.filter((r) => r.state !== "skip" && r.state !== "error" && r.state !== "unmatched")); setRows(null); setFiles([]);
    } catch (e) { setErr((e as Error).message); }
    setBusy("");
  };
  const toggle = (r: LessonScore, id: string) => setRows(rows!.map((x) => (x.name !== r.name ? x : { ...x, lesson_ids: x.lesson_ids.includes(id) ? x.lesson_ids.filter((y) => y !== id) : [...x.lesson_ids, id] })));
  if (courses.error || lessons.error) return <Failed message={courses.error || lessons.error} retry={() => { courses.reload(); lessons.reload(); }} />;
  return (
    <>
      <p className="mb-4 text-muted">직접 만든 MusicXML을 강의마다 넣습니다. 파일 이름이나 악보 제목에 곡 이름 또는 “12강”처럼 강 번호가 있으면 강의를 자동으로 찾습니다. 여러 파일이나 ZIP 하나를 한꺼번에 넣을 수 있습니다.</p>
      <h2 className="mb-2 text-base">어느 과정의 악보인가요?</h2>
      <Chips label="과정" options={(courses.data ?? []).map((c) => [c.id, c.title] as const)} value={at} onChange={(v) => { setCourse(v); if (files.length) void preview(files, v); }} />
      <div className={`mt-4 grid place-items-center rounded-2xl border-2 border-dashed p-8 text-center ${over ? "border-blue bg-blue-soft" : "border-[#c9d0dc]"}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }}>
        <p className="font-semibold">MusicXML, MXL, ZIP 파일을 놓거나 고르세요</p>
        <button className="btn btn-primary mt-3" disabled={!at || !!busy} onClick={() => input.current?.click()}>파일 고르기</button>
        <input ref={input} type="file" multiple hidden accept=".zip,.musicxml,.xml,.mxl" aria-label="강의별 악보 파일" onChange={(e) => { void add(Array.from(e.target.files!)); e.target.value = ""; }} />
      </div>
      {err && <div className="mt-4"><Failed message={err} /></div>}
      {busy && <p className="notice mt-4" role="status">{busy}</p>}
      {rows && !busy && (
        <section className="mt-6" aria-label="미리보기">
          <h2 className="text-xl">넣기 전에 확인</h2><p className="mt-1 text-sm text-muted">아직 넣지 않았습니다. 강의가 다르면 “강의 바꾸기”로 고치세요.</p>
          <ul className="mt-3 border-t border-line">{rows.map((r) => { const [text, badge] = r.state === "unmatched" && r.lesson_ids.length ? stateText.new : stateText[r.state]; return (
            <li key={r.name} className="border-b border-line py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <input type="checkbox" className="size-5 accent-blue" aria-label={`${r.title} 넣기`} disabled={r.state === "error" || !r.lesson_ids.length} checked={use.includes(r)} onChange={(e) => { const s = new Set(skip); if (e.target.checked) s.delete(r.name); else s.add(r.name); setSkip(s); }} />
                <span className="min-w-0 flex-1 basis-52"><b className="block">{r.title}</b><span className="text-sm text-muted">{r.error || [r.lesson_ids.length > 0 && r.lesson_ids.map(name).join(", "), r.piece_title && r.piece_title !== r.title && `곡: ${r.piece_title}`, `${r.measures}마디`].filter(Boolean).join(" · ")}</span></span>
                <span className={`badge ${badge}`}>{text}</span>
                {r.state !== "error" && <button className="btn btn-small" aria-expanded={edit === r.name} onClick={() => setEdit(edit === r.name ? "" : r.name)}>강의 바꾸기</button>}
              </div>
              {edit === r.name && <div className="mt-2 grid max-h-64 gap-x-4 overflow-auto rounded-xl bg-tint p-3 sm:grid-cols-2">{list.map((l) => <Check key={l.id} label={`${lessonLabel(l) || "연주"} ${l.song_title || l.title}`} on={r.lesson_ids.includes(l.id)} onChange={() => toggle(r, l.id)} />)}</div>}
            </li>); })}</ul>
          <button className="btn btn-primary mt-4 min-h-[52px] px-8 text-lg" disabled={!use.length} onClick={() => void apply()}>{use.length}개 넣기</button>
        </section>
      )}
      {done && <section className="mt-6" aria-label="결과"><p className="notice" role="status">악보 {done.length}개를 강의에 이었습니다.</p>
        <ul className="mt-3 border-t border-line">{done.map((r) => <li key={r.name} className="flex flex-wrap items-center gap-2 border-b border-line py-2"><span className="min-w-0 flex-1 basis-52"><b>{r.piece_title}</b> <span className="text-sm text-muted">{r.lesson_ids.map(name).join(", ")}</span></span><Link className="btn btn-small btn-primary" to={`/learn/${r.lesson_ids[0]}`}>강의 열기</Link><Link className="btn btn-small" to={`/practice/${r.score_id}`}>연습</Link></li>)}</ul></section>}
    </>
  );
}
