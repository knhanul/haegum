import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api, get, useGet } from "../lib/api";
import { clock, duration } from "../lib/format";
import { usePhone } from "../lib/phone";
import { usePlayer } from "../lib/use-player";
import { qualityNames, type Quality } from "../lib/video-source";
import type { Layout, Lesson, LessonDocument, Link as ScoreLink, Note, PieceDetail } from "../lib/types";
import { useSession } from "../app";
import { Controls, PhoneControls } from "../components/controls";
import { lessonLabel } from "../components/lesson-row";
import { NotesPanel } from "../components/notes";
import { closePdf, PdfView } from "../components/pdf-view";
import { Confirm, Failed, Icon, Loading, Modal, Star, useTitle } from "../components/ui";
import { clipPath, isClip } from "../practice/follow";
import { LinkModal } from "./piece";

const LessonSheet = lazy(() => import("../components/lesson-sheet"));

export default function Learn() {
  const { id } = useParams();
  const lesson = useGet<Lesson>(`/lessons/${id}`);
  useEffect(() => closePdf, []);
  if (lesson.data) return <Study key={lesson.data.id} lesson={lesson.data} />;
  return <main className="p-6">{lesson.error ? <><Failed message={lesson.error} retry={lesson.reload} /><Link className="btn mt-4" to="/lessons">강의 목록</Link></> : <Loading />}</main>;
}

const layouts: [Layout, string][] = [["split", "나란히"], ["video", "영상"], ["score", "악보"], ["score_only", "악보만"]];
type Tab = "score" | "practice" | "notes" | "list";

function Study({ lesson }: { lesson: Lesson }) {
  const { settings, saveSettings } = useSession(), nav = useNavigate(), phone = usePhone();
  const [params] = useSearchParams();
  const t = params.get("t"), e = params.get("e"), num = (v: string | null) => (v !== null && /^\d+$/.test(v) ? Number(v) : null);
  // 연습 화면에서 온 경우에만 돌아갈 단추를 보인다. 이 사이트 안의 주소만 받는다
  const from = params.get("practice"), practice = from && /^\/(practice|jeonggan|pieces)\/[\w-]+/.test(from) ? from : null;
  const p = usePlayer(lesson, num(t), settings.default_rate, num(e), num(params.get("a")));
  const docs = useGet<LessonDocument[]>(`/lessons/${lesson.id}/documents`);
  const notes = useGet<Note[]>(`/lessons/${lesson.id}/notes`);
  const links = useGet<ScoreLink[]>(`/lessons/${lesson.id}/links`);
  const [link, setLink] = useState<Partial<ScoreLink> | null>(null), [drop, setDrop] = useState("");
  // 이 강의에 이은 연주용 악보. 같은 악보의 연주 구간은 다른 강의에서 정했어도 함께 보인다
  const playable = useMemo(() => [...new Map((links.data ?? []).filter((l) => l.own && l.score_id).map((l) => [l.score_id!, l])).values()], [links.data]);
  const [clips, setClips] = useState<ScoreLink[]>([]), [source, setSourceState] = useState(() => localStorage.getItem("learn.source") ?? "sheet");
  const setSource = (v: string) => { setSourceState(v); try { localStorage.setItem("learn.source", v === "book" ? "book" : "sheet"); } catch { /* 저장하지 못해도 고를 수 있다 */ } };
  const piecesKey = [...new Set(playable.map((l) => l.piece_id))].join();
  useEffect(() => { let live = true; if (piecesKey) Promise.all(piecesKey.split(",").map((x) => get<PieceDetail>(`/pieces/${x}`))).then((l) => { if (live) setClips(l.flatMap((x) => x.links).filter(isClip)); }, () => {}); return () => { live = false; }; }, [piecesKey, links.data]);
  const siblings = useGet<Lesson[]>(`/courses/${lesson.course_id}/lessons`);
  const [layout, setLayoutState] = useState<Layout>(params.get("view") === "score" ? "score" : settings.layout);
  const [tab, setTab] = useState<Tab>("score");
  const [split, setSplit] = useState(settings.split_percent);
  const [noteAt, setNoteAt] = useState<number | null>(null);
  const [docIndex, setDocIndex] = useState(0);
  const [pages, setPages] = useState<Record<string, number>>({});
  const [expanded, setExpanded] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [actionsAt, setActionsAt] = useState(false);
  useTitle(lesson.title);

  const doc = docs.data?.[docIndex];
  const page = doc ? pages[doc.id] ?? doc.last_page ?? doc.default_page : 1;
  const pageTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const setPage = (n: number) => {
    if (!doc) return;
    setPages((v) => ({ ...v, [doc.id]: n }));
    clearTimeout(pageTimer.current); // 쪽을 빠르게 넘기면 마지막 쪽만 저장한다
    pageTimer.current = setTimeout(() => { api("PUT", `/lesson-documents/${doc.id}/position`, { page: n }).catch(() => {}); }, 400);
  };

  const sheetId = source === "book" && doc ? null : playable.some((l) => l.score_id === source) ? source : playable[0]?.score_id ?? null;
  const seekMs = useCallback((ms: number) => p.seek(ms / 1000), [p.seek]);
  const setLayout = (l: Layout) => { setLayoutState(l); saveSettings({ layout: l }); if (l === "score" || l === "score_only") setTab("score"); };
  const note = useCallback(() => {
    setNoteAt(p.now());
    setTab("notes");
    setLayoutState((l) => (l === "video" ? "split" : l));
  }, [p.now]);

  // 단축키. 글을 쓰거나 목록·버튼을 다루는 중에는 듣지 않는다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || el.closest("input, textarea, select, dialog, [contenteditable], [role=separator]")) return;
      if (e.code === "Space" && el.closest("button, a")) return;
      const step = e.shiftKey ? 10 : 5;
      const run: Record<string, () => void> = {
        Space: p.toggle, KeyK: p.toggle, ArrowLeft: () => p.seek(p.now() / 1000 - step), ArrowRight: () => p.seek(p.now() / 1000 + step),
        KeyA: p.markA, KeyB: p.markB, KeyR: p.clearLoop, KeyM: note,
      };
      if (!run[e.code]) return;
      e.preventDefault();
      run[e.code]();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const expand = () => {
    const el = panel.current!;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (expanded) setExpanded(false);
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => setExpanded(true));
    else setExpanded(true); // iPhone: 화면을 덮는 방식으로 대신한다
  };
  const [full, setFull] = useState(false);
  useEffect(() => {
    const f = () => setFull(document.fullscreenElement === panel.current);
    document.addEventListener("fullscreenchange", f);
    return () => document.removeEventListener("fullscreenchange", f);
  }, []);

  const drag = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement, r = root.current!.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    let last = split;
    const move = (m: PointerEvent) => { last = Math.round(Math.min(75, Math.max(25, ((m.clientX - r.left) / r.width) * 100))); setSplit(last); };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => { el.removeEventListener("pointermove", move); saveSettings({ split_percent: last }); }, { once: true });
  };
  const nudge = (v: number) => { const n = Math.min(75, Math.max(25, v)); setSplit(n); saveSettings({ split_percent: n }); };

  const list = siblings.data ?? [];
  const at = list.findIndex((l) => l.id === lesson.id);
  const prev = at > 0 ? list[at - 1] : undefined, next = at >= 0 ? list[at + 1] : undefined;
  const status = { saved: "", saving: "", unsaved: "저장하지 못했습니다" }[p.saveState];
  const v = lesson.video;

  const sources = <>{playable.map((l) => <button key={l.score_id} className="chip chip-small flex-none" aria-pressed={sheetId === l.score_id} onClick={() => setSource(l.score_id!)}>{playable.length > 1 ? l.piece_title : "연주용 악보"}</button>)}
                  {docs.data?.map((d, i) => <button key={d.id} className="chip chip-small flex-none" aria-pressed={!sheetId && docIndex === i} onClick={() => { setDocIndex(i); setSource("book"); }}>{docs.data!.length > 1 ? `교재 ${d.start_page}~${d.end_page}쪽` : "교재"}</button>)}</>;
  const go = (l: Lesson | undefined, label: string) => l
    ? <Link className="btn btn-small" to={`/learn/${l.id}`} title={l.title}>{label}</Link>
    : <button className="btn btn-small" disabled>{label}</button>;

  return (
    <>
      {phone ? <>
        <header className="learn-bar appbar" style={{ paddingInline: 8 }}>
          <Link to={`/lessons?course=${lesson.course_id}`} className="iconbtn" aria-label="강의 목록"><Icon name="back" /></Link>
          <h1 className="text-[17px]">{lesson.title}</h1>
          {status && <button className="btn btn-small badge-warn flex-none" onClick={p.save}>저장 다시</button>}
          {practice && <Link className="btn btn-small btn-primary flex-none" to={practice}>연습으로</Link>}
          <button className="iconbtn" aria-label="강의 화면 설정" onClick={() => setActionsAt(true)}><Icon name="more" size={26} /></button>
        </header>
        {actionsAt && <Modal title={lesson.title} onClose={() => setActionsAt(false)}><div className="grid gap-5">
          <div><p className="mb-2 font-medium">화면 배치</p><div className="grid grid-cols-2 gap-2" role="group" aria-label="화면 배치">{layouts.map(([k, label]) => <button key={k} className="chip min-h-12 rounded-xl" aria-pressed={layout === k} onClick={() => { setLayout(k); setActionsAt(false); }}>{({ split: "영상과 악보", video: "영상만", score: "악보 크게", score_only: "악보만 (소리는 계속)" } as Record<Layout, string>)[k] ?? label}</button>)}</div></div>
          {v && <div><p className="mb-2 font-medium">화질</p><div className="grid grid-cols-4 gap-2" role="group" aria-label="화질">{(["auto", "480", "720", "original"] as Quality[]).map((q) => <button key={q} className="chip min-h-12 rounded-xl px-1 text-sm" aria-pressed={p.quality === q} onClick={() => { p.setQuality(q); setActionsAt(false); }}>{qualityNames[q]}</button>)}</div>{p.mobile === false && p.quality !== "original" && <p className="mt-2 text-sm text-muted">스마트폰용 영상을 아직 만들지 않아 원본으로 재생합니다.</p>}</div>}
          <div className="grid grid-cols-2 gap-2"><button className="btn" onClick={() => p.mark({ favorite: !p.progress.favorite })}>{p.progress.favorite ? "★ 즐겨찾기 빼기" : "☆ 즐겨찾기"}</button><button className="btn" aria-pressed={p.progress.completed} onClick={() => p.mark({ complete: !p.progress.completed })}>{p.progress.completed ? "완료 취소" : "완료로 표시"}</button>{v && <button className="btn" onClick={() => { setActionsAt(false); p.fullscreen(); }}>영상 전체화면</button>}<Link className="btn" to={`/videos?lesson=${lesson.id}`}>연주 구간</Link></div>
          <div className="grid gap-2">{next && <Link className="btn justify-between" to={`/learn/${next.id}`}><span className="truncate">다음: {next.title}</span><Icon name="right" size={18} /></Link>}{prev && <Link className="btn justify-between" to={`/learn/${prev.id}`}><span className="truncate">이전: {prev.title}</span><Icon name="right" size={18} /></Link>}</div>
          <p className="text-sm text-muted">{Math.floor(p.progress.percent)}% 시청 · 실제 연습 {duration(p.progress.practice_ms)}</p>
        </div></Modal>}
      </> : <>
      <header className="learn-bar flex h-[52px] items-center gap-2 border-b border-line px-2">
        <Link to={`/lessons?course=${lesson.course_id}`} className="grid size-11 flex-none place-items-center rounded-xl text-xl hover:bg-tint" aria-label="강의 목록">←</Link>
        <h1 className="min-w-0 flex-1 truncate text-base">{lesson.title}</h1>
        {practice && <Link className="btn btn-small btn-primary flex-none" to={practice}>연습으로</Link>}
        {status && <button className="btn btn-small badge-warn flex-none" onClick={p.save}>{status} · 다시</button>}
        <div className="hidden flex-none items-center gap-2 lg:flex">{go(prev, "이전 강의")}{go(next, "다음 강의")}</div>
        <div className="hidden flex-none rounded-xl bg-tint p-1 sm:flex" role="group" aria-label="화면 배치">
          {layouts.map(([k, label]) => <button key={k} aria-pressed={layout === k} onClick={() => setLayout(k)} className="h-9 rounded-lg px-3 text-sm font-semibold text-muted aria-pressed:bg-panel aria-pressed:text-ink">{label}</button>)}
        </div>
        <button className="btn btn-small sm:hidden" aria-expanded={actionsAt} onClick={() => setActionsAt(!actionsAt)}>화면</button>
        <Star on={p.progress.favorite} onClick={() => p.mark({ favorite: !p.progress.favorite })} />
      </header>
      {actionsAt && (
        <div className="learn-bar fixed top-[52px] right-2 z-30 grid gap-2 rounded-2xl border border-line bg-panel p-3 shadow-lg sm:hidden">
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="화면 배치">{layouts.map(([k, label]) => <button key={k} className="chip" aria-pressed={layout === k} onClick={() => { setLayout(k); setActionsAt(false); }}>{label}</button>)}</div>
          <div className="grid grid-cols-2 gap-2">{go(prev, "이전 강의")}{go(next, "다음 강의")}</div>
        </div>
      )}
      </>}
      <main ref={root} className={`learn ${expanded ? "expanded" : ""}`} data-layout={layout} style={{ "--split": `${split}%` } as CSSProperties}>
        <section className="stage" aria-label="영상">
          <div className="screen">
            {v ? <video {...p.props} onClick={p.toggle} aria-label={lesson.title} /> : <p className="p-6 text-white">연결된 영상이 없습니다.</p>}
            {p.waiting && !p.error && <p className="pointer-events-none absolute rounded-full bg-black/70 px-4 py-1.5 text-white" role="status">영상을 받는 중입니다</p>}
            {p.error && (
              <div className="absolute inset-0 grid place-content-center gap-3 bg-solid/90 p-6 text-center text-white" role="alert">
                <p>{p.error}</p>
                <p className="text-sm">마지막 위치 {clock(p.time * 1000)}</p>
                <button className="btn mx-auto text-ink" onClick={p.retry}>다시 시도</button>
              </div>
            )}
            {p.conflict && (
              <div className="absolute inset-x-2 top-2 rounded-xl bg-panel p-3 text-sm shadow-lg" role="alert">
                <p>다른 기기에서 {clock(p.conflict.position_ms)}까지 봤습니다.</p>
                <div className="mt-2 flex flex-wrap gap-2"><button className="btn btn-small btn-primary" onClick={() => p.settle(true)}>{clock(p.conflict.position_ms)}로 이동</button><button className="btn btn-small" onClick={() => p.settle(false)}>여기서 계속</button></div>
              </div>
            )}
            {p.resumed && !p.conflict && !p.playing && !p.error && (
              <div className="absolute inset-x-2 bottom-2 flex flex-wrap items-center justify-center gap-3 rounded-xl bg-panel p-2 text-sm">
                <span>{clock(p.time * 1000)}부터 이어 봅니다</span><button className="btn btn-small" onClick={p.restart}>처음부터</button>
              </div>
            )}
          </div>
          {v && (phone ? <PhoneControls p={p} onNote={note} onMore={() => setActionsAt(true)} /> : <Controls p={p} onNote={note} />)}
          <div className="roomy hidden flex-none flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-sm text-muted lg:flex">
            <span>{Math.floor(p.progress.percent)}% 시청</span>
            <span>실제 연습 {duration(p.progress.practice_ms)}</span>
            {v?.status === "unsupported" && <span className="badge badge-warn">재생이 안 될 수 있음: {v.note}</span>}
            <CompleteButton done={p.progress.completed} onClick={() => p.mark({ complete: !p.progress.completed })} />
          </div>
        </section>
        <div className="splitter" role="separator" aria-orientation="vertical" aria-label="영상과 교재 너비" aria-valuenow={split} aria-valuemin={25} aria-valuemax={75} tabIndex={0} title="두 번 누르면 처음 너비로 돌아갑니다"
          onPointerDown={drag} onDoubleClick={() => nudge(55)} onKeyDown={(e) => { if (e.key === "ArrowLeft") nudge(split - 2); if (e.key === "ArrowRight") nudge(split + 2); if (e.key === "Home") nudge(55); }} />
        <section ref={panel} className="panel" aria-label="교재와 메모">
          <div className={phone ? "seg" : "flex flex-none items-center gap-1 border-b border-line p-1.5"} role="tablist">
            {([["score", "악보"], ["practice", "연습"], ["notes", `메모${notes.data?.length ? ` ${notes.data.length}` : ""}`], ["list", "목록"]] as [Tab, string][]).map(([k, label]) => (
              <button key={k} role="tab" id={`tab-${k}`} aria-controls={`panel-${k}`} aria-selected={tab === k} className={phone ? "" : "chip max-[380px]:px-2.5"} onClick={() => setTab(k)}>{label}</button>
            ))}
            {!phone && <span className="ml-auto lg:hidden"><CompleteButton done={p.progress.completed} onClick={() => p.mark({ complete: !p.progress.completed })} /></span>}
          </div>
          <div className="panel-body" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === "score" && playable.length > 0 && (
              <div className="flex h-full flex-col">
                {(phone ? !sheetId : doc || playable.length > 1) && <div className="flex flex-none gap-1.5 overflow-x-auto border-b border-line p-1.5" role="group" aria-label="볼 악보">{sources}</div>}
                <div className="min-h-0 flex-1">{sheetId ? <Suspense fallback={<div className="p-4"><Loading /></div>}><LessonSheet key={sheetId} scoreId={sheetId} lessonId={lesson.id} clips={clips.filter((c) => c.score_id === sheetId)} now={p.now} playing={p.playing} seek={seekMs} lead={phone ? sources : undefined} /></Suspense>
                  : doc && <PdfView documentId={doc.document_id} pageCount={doc.page_count} page={page} onPage={setPage} start={doc.start_page} score={doc.score_page} expanded={expanded || full} onExpand={expand} />}</div>
              </div>
            )}
            {tab === "score" && playable.length === 0 && links.data && (docs.error ? <div className="p-4"><Failed message={docs.error} retry={docs.reload} /></div> : !docs.data ? null : !doc ? (
              <div className="p-6 text-center text-muted"><p>이 강의에 연결된 교재가 없습니다.</p><Link className="btn mt-4" to={`/settings?lesson=${lesson.id}`}>교재 연결하기</Link></div>
            ) : (
              <div className="flex h-full flex-col">
                {docs.data.length > 1 && (
                  <select className="field field-small m-1.5 w-auto flex-none" aria-label="교재 고르기" value={docIndex} onChange={(e) => setDocIndex(Number(e.target.value))}>
                    {docs.data.map((d, i) => <option key={d.id} value={i}>{d.document_name} {d.start_page}~{d.end_page}쪽</option>)}
                  </select>
                )}
                <div className="min-h-0 flex-1"><PdfView documentId={doc.document_id} pageCount={doc.page_count} page={page} onPage={setPage} start={doc.start_page} score={doc.score_page} expanded={expanded || full} onExpand={expand} /></div>
              </div>
            ))}
            {tab === "practice" && (
              <div className="grid gap-3 p-3">
                <p className="text-sm text-muted">지금 보는 자리를 기억해 두고, 연습 화면에서 이 시각으로 돌아올 수 있습니다.</p>
                {links.error && <Failed message={links.error} retry={links.reload} />}
                <ul className="grid gap-2">{links.data?.filter((l) => l.own || !playable.some((x) => x.piece_id === l.piece_id)).map((l) => { const q = l.anchor.from !== undefined ? `from=${l.anchor.from}&to=${l.anchor.to ?? l.anchor.from}&` : ""; return (
                  <li key={l.id} className="rounded-xl border border-line p-3">
                    <b className="block">{l.label || l.piece_title}</b>
                    <span className="text-sm text-muted">{[l.label && l.piece_title, l.start_ms !== null && `${clock(l.start_ms)}${l.end_ms !== null ? `~${clock(l.end_ms)}` : ""}`, l.anchor.from !== undefined && `${l.anchor.from + 1}~${(l.anchor.to ?? l.anchor.from) + 1}마디`].filter(Boolean).join(" · ")}</span>
                    <span className="mt-2 flex flex-wrap gap-2">
                      {isClip(l) && <Link className="btn btn-small btn-primary" to={clipPath(l, `/learn/${lesson.id}`)}>연주 따라 하기</Link>}
                      <Link className="btn btn-small btn-primary" to={l.score_id ? `/practice/${l.score_id}?${q}back=${encodeURIComponent(`/learn/${lesson.id}`)}` : `/pieces/${l.piece_id}`} onClick={(ev) => { if (!l.score_id || ev.ctrlKey || ev.metaKey) return; ev.preventDefault(); void nav(`/practice/${l.score_id}?${q}back=${encodeURIComponent(`/learn/${lesson.id}?t=${p.now()}${p.loop.b !== null ? `&a=${Math.round(p.loop.a! * 1000)}&e=${Math.round(p.loop.b * 1000)}` : ""}`)}`); }}>이 악보로 연습</Link>
                      {l.start_ms !== null && <button className="btn btn-small" onClick={() => p.range(l.start_ms! / 1000, l.end_ms === null ? null : l.end_ms / 1000)}>{l.end_ms !== null ? "구간 반복해 보기" : "이 시각 보기"}</button>}
                      {l.own && <>{isClip(l) ? <Link className="btn btn-small" to={`/videos?lesson=${lesson.id}&clip=${l.id}`}>고치기</Link> : <button className="btn btn-small" onClick={() => setLink(l)}>고치기</button>}<button className="btn btn-small text-loop" onClick={() => setDrop(l.id)}>지우기</button></>}
                    </span>
                  </li>); })}</ul>
                {links.data?.length === 0 && <p className="py-4 text-center text-muted">이 강의와 이은 악보가 없습니다.</p>}
                <button className="btn" onClick={() => setLink({ lesson_id: lesson.id, start_ms: p.loop.a !== null ? Math.round(p.loop.a * 1000) : Math.round(p.now()), end_ms: p.loop.a !== null && p.loop.b !== null ? Math.round(p.loop.b * 1000) : null })}>{p.loop.b !== null ? "반복 구간을 악보와 잇기" : "지금 시각을 악보와 잇기"}</button>
                {v && <Link className="btn" to={`/videos?lesson=${lesson.id}`}>연주 구간 정하기</Link>}
              </div>
            )}
            {tab === "notes" && (notes.data
              ? <NotesPanel lessonId={lesson.id} notes={notes.data} setNotes={notes.set} at={noteAt} onStart={() => setNoteAt(p.now())} onDone={() => setNoteAt(null)} page={doc ? { lesson_document_id: doc.id, page_no: page } : null} seek={(ms) => p.seek(ms / 1000)} />
              : <div className="p-4">{notes.error ? <Failed message={notes.error} retry={notes.reload} /> : <Loading />}</div>)}
            {tab === "list" && (
              <ul className="p-2">
                {list.map((l) => (
                  <li key={l.id}>
                    <Link to={`/learn/${l.id}`} aria-current={l.id === lesson.id ? "page" : undefined} className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-tint aria-[current=page]:bg-blue-soft">
                      <span className="w-14 flex-none font-bold text-blue-dark">{lessonLabel(l) || "연주"}</span>
                      <span className="min-w-0 flex-1">{l.title}</span>
                      {l.progress.completed ? <span className="badge badge-good">완료</span> : l.progress.percent >= 1 && <span className="text-sm text-muted">{Math.floor(l.progress.percent)}%</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>
      {link && <LinkModal link={link} onClose={() => setLink(null)} onSaved={() => { setLink(null); links.reload(); }} />}
      {drop && <Confirm text="이 연결을 지울까요? 강의와 악보는 그대로 남습니다." yes="지우기" onYes={() => void api("DELETE", `/links/${drop}`).then(links.reload, () => {})} onClose={() => setDrop("")} />}
    </>
  );
}

function CompleteButton({ done, onClick }: { done: boolean; onClick: () => void }) {
  return <button className="btn btn-small" aria-pressed={done} onClick={onClick}>{done ? "완료 취소" : "완료로 표시"}</button>;
}
