import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Fingerboard } from "../components/fingerboard";
import { Glyph } from "../components/glyph";
import { editionName, ImagePage } from "../components/page-sheet";
import { closePdf, PdfView } from "../components/pdf-view";
import { Sheet } from "../components/sheet";
import { Exporter, KeepOffline, Origins, PartsEditor } from "../components/score-tools";
import { howNames } from "../music/arrange";
import { InstrumentSelect, sortInstruments, useInstruments } from "../lib/instruments";
import { usePhone } from "../lib/phone";
import { setPrefs, usePrefs } from "../lib/prefs";
import { Check, Chips, Confirm, Failed, Icon, Loading, Modal, Page, Star, Stepper, useTitle } from "../components/ui";
import { api, csrfToken, errorOf, get, getText, useGet } from "../lib/api";
import { bytes, clock, when } from "../lib/format";
import type { Annotation, Lesson, Link as LessonLink, PieceDetail, PitchRow, Recording, Score, SongFile, Version } from "../lib/types";
import { modeNames, type Mode } from "../practice/phase";
import { clipPath, isClip } from "../practice/follow";
import { reanchor } from "../music/edit";
import { readScore, type Score as Sheets } from "../music/model";

export const versionXml = (id: string) => getText(`/versions/${id}/xml`);
export const jobText: Record<string, string> = { queued: "변환 차례를 기다리는 중", running: "악보를 읽는 중", review: "변환 끝남, 검토 필요", done: "변환 끝남", failed: "변환하지 못함", cancelled: "변환 취소됨" };
const originName: Record<string, string> = { omr: "자동 변환", import: "가져옴", edit: "교정", restore: "되돌림", midi: "MIDI 변환" };

/** 한 곡에서 볼 수 있는 악보 하나. 같은 악보라도 음표로 바꾼 것과 원본 그림을 나누어 센다 */
export interface View { key: string; s: Score; kind: "notes" | "page"; name: string }
const paged = (s: Score) => ["pdf", "textbook", "image"].includes(s.format);
export const isGuide = (s: Score) => s.edition === "guide";
export function viewsOf(scores: Score[]): View[] {
  const notes = scores.filter((s) => s.version_id && s.notation === "staff"), pages = scores.filter((s) => paged(s) && !isGuide(s)), kind = (s: Score) => (s.format === "image" ? "사진" : s.format === "textbook" ? "교재" : "PDF");
  const label = (s: Score) => { const k = kind(s), twins = pages.filter((x) => kind(x) === k).length > 1, n = twins && s.format === "textbook" ? editionName(s.edition) : twins && s.title ? s.title : k; return s.format === "textbook" && s.start_page ? `${n} ${s.start_page}쪽` : n; };
  return [...notes.map((s): View => ({ key: s.id, s, kind: "notes", name: notes.length > 1 ? s.title || `${editionName(s.edition)} 악보` : "악보" })), ...pages.map((s): View => ({ key: `${s.id}:p`, s, kind: "page", name: label(s) }))];
}
const instrumentOf = (s: Score) => s.instrument || "haegum";

/** 곡 화면은 악보를 보는 곳이다. 악기마다 다른 기능과 곡에 딸린 자료는 옆 칸으로 연다 */
export function PiecePage() {
  const phone = usePhone(), pf = usePrefs(), inst = useInstruments();
  const { id = "" } = useParams(), nav = useNavigate(), [q, setQ] = useSearchParams();
  const { data: p, error, reload, set } = useGet<PieceDetail>(`/pieces/${id}`);
  const [failed, setFailed] = useState(""), [edit, setEdit] = useState(false), [ask, setAsk] = useState<null | "piece" | Score>(null), [open, setOpen] = useState<Score | null>(null), [link, setLink] = useState<Partial<LessonLink> | null>(null), [sheet, setSheet] = useState<null | "finger" | "info">(null), [zoom, setZoom] = useState(phone ? 0.85 : 1);
  const busy = p?.scores.some((s) => ["queued", "running"].includes(s.job?.state ?? "") || (!s.version_id && ["queued", "running"].includes(s.engine?.state ?? "")));
  useEffect(() => { if (!busy) return; const t = setInterval(reload, 5000); return () => clearInterval(t); }, [busy, reload]);
  useEffect(() => closePdf, []);
  useTitle(p?.title ?? "곡");
  if (!p) return <Page title="곡" back="/scores">{error ? <Failed message={error} retry={reload} /> : <Loading />}</Page>;
  const patch = async (v: Record<string, unknown>) => { setFailed(""); try { await api("PATCH", `/pieces/${id}`, v); set({ ...p, ...v } as PieceDetail); } catch (e) { setFailed((e as Error).message); } };
  const run = async (fn: () => Promise<unknown>) => { setFailed(""); try { await fn(); reload(); } catch (e) { setFailed((e as Error).message); } };

  const last = p.state.last, all = viewsOf(p.scores), guides = p.scores.filter((s) => isGuide(s) && paged(s)), kinds = sortInstruments(p.scores.map(instrumentOf));
  // 음표로 바꾼 악보가 먼저다. 없으면 운지가 적힌 교재 쪽을 연다
  const first = (l: View[]) => l.find((v) => v.kind === "notes" && v.s.id === last?.score_id) ?? l.find((v) => v.kind === "notes" && !v.s.arranged_from) ?? l.find((v) => v.kind === "notes") ?? l.find((v) => v.s.id === last?.score_id) ?? l.find((v) => v.s.edition === "fingered") ?? l[0];
  const wide = guides.find((g) => q.get("s") === `${g.id}:g`), view: View | undefined = wide ? { key: `${wide.id}:g`, s: wide, kind: "page", name: "운지 설명" } : all.find((v) => v.key === q.get("s")) ?? first(all.filter((v) => instrumentOf(v.s) === q.get("inst"))) ?? first(all), who = view ? instrumentOf(view.s) : kinds[0] ?? "haegum", views = all.filter((v) => instrumentOf(v.s) === who), haegum = who === "haegum", s = view?.s ?? p.scores[0];
  const pick = (key: string) => setQ((x) => { x.set("s", key); return x; }, { replace: true });
  const pane = phone ? sheet : pf.pane === "finger" && !haegum ? null : pf.pane ?? null, toggle = (k: "finger" | "info") => (phone ? setSheet(k) : setPrefs({ pane: pane === k ? "" : k }));
  const resume = !view || (last?.score_id === view.s.id && !wide), practice = last?.doc_id && resume && !last.score_id ? `/jeonggan/${last.doc_id}/practice` : view ? `/practice/${view.s.id}` : null, work = `/arrange?piece=${id}`;
  const status = s && !s.version_id && (s.job && ["queued", "running"].includes(s.job.state) ? `${jobText[s.job.state]} ${s.job.pages_done}/${s.job.pages}` : s.engine && ["queued", "running"].includes(s.engine.state) ? "연주용으로 바꾸는 중" : s.engine?.state === "failed" ? `변환하지 못했습니다. ${s.engine.message}` : s.job?.state === "failed" ? `변환하지 못했습니다. ${s.job.message}` : "");
  const who2 = kinds.length > 1 && (kinds.length <= 3 && !phone ? <div className="seg-btns" role="group" aria-label="악기">{kinds.map((k) => <button key={k} aria-pressed={who === k} onClick={() => pick(first(all.filter((v) => instrumentOf(v.s) === k))?.key ?? "")}>{inst.name(k)}</button>)}</div> : <select className={`field ${phone ? "field-small !w-auto flex-none" : "!w-auto"}`} aria-label="악기" value={who} onChange={(e) => pick(first(all.filter((v) => instrumentOf(v.s) === e.target.value))?.key ?? "")}>{kinds.map((k) => <option key={k} value={k}>{inst.name(k)}</option>)}</select>);
  const shown = view && !wide ? views : [...views, ...(wide && view ? [view] : [])];
  const which = shown.length > 1 && (phone ? shown.map((v) => <button key={v.key} className="chip chip-small flex-none" aria-pressed={view?.key === v.key} onClick={() => pick(v.key)}>{v.name}</button>)
    : shown.length <= 4 ? <div className="seg-btns min-w-0" role="group" aria-label="악보 고르기">{shown.map((v) => <button key={v.key} className="truncate" aria-pressed={view?.key === v.key} onClick={() => pick(v.key)}>{v.name}</button>)}</div>
    : <select className="field !w-auto min-w-0 max-w-64" aria-label="악보 고르기" value={view?.key} onChange={(e) => pick(e.target.value)}>{shown.map((v) => <option key={v.key} value={v.key}>{v.name}</option>)}</select>);
  const body = view ? view.kind === "notes" ? <Notes key={view.s.version_id} s={view.s} zoom={zoom} haegum={haegum} /> : <Pages key={view.key} s={view.s} />
    : <div className="mx-auto max-w-md p-8 text-center"><p className="font-semibold">{status || (p.scores.length ? "화면에 보일 수 있는 악보가 아직 없습니다." : "이 곡에는 아직 악보가 없습니다.")}</p><p className="mt-1 text-sm text-muted">MusicXML, MuseScore, PDF, 사진 악보를 넣으면 여기에 바로 보입니다.</p><Link className="btn btn-primary mt-4" to={`/scores/new?piece=${id}`}>악보 파일 추가</Link></div>;
  const finger = <FingerPane p={p} s={view?.s ?? null} guides={guides} onWide={(g) => { pick(`${g.id}:g`); setSheet(null); }} />;
  const info = <InfoPane p={p} name={inst.name} patch={patch} onEdit={() => setEdit(true)} onOpen={(x) => { setSheet(null); setOpen(x); }} onLink={() => { setSheet(null); setLink({ piece_id: id }); }} onUnlink={(x) => void run(() => api("DELETE", `/links/${x}`))} />;
  const modals = <>
    {edit && <EditPiece p={p} onClose={() => setEdit(false)} save={async (v) => { await patch(v); setEdit(false); }} onTrash={p.shared ? undefined : () => setAsk("piece")} />}
    {open && <ScoreModal s={p.scores.find((x) => x.id === open.id) ?? open} piece={p} onClose={() => setOpen(null)} reload={reload} onTrash={() => { setAsk(open); setOpen(null); }} />}
    {ask && <Confirm text={ask === "piece" ? `"${p.title}" 곡을 휴지통으로 옮길까요? 설정의 휴지통에서 되돌릴 수 있습니다.` : `"${ask.title || editionName(ask.edition)}" 악보를 휴지통으로 옮길까요?`} yes="휴지통으로" onClose={() => setAsk(null)} onYes={() => void run(async () => { if (ask === "piece") { await api("DELETE", `/pieces/${id}`); nav("/scores"); } else await api("DELETE", `/scores/${ask.id}`); })} />}
    {link && <LinkModal link={link} scores={p.scores} pieceId={id} onClose={() => setLink(null)} onSaved={() => { setLink(null); reload(); }} />}
  </>;
  const notice = <>{failed && <div className="p-3"><Failed message={failed} /></div>}{view && status && <p className="border-b border-line bg-warn-soft px-4 py-1.5 text-sm text-warn" role="status">{status}</p>}{view?.kind === "notes" && !view.s.reviewed && <p className="flex items-center justify-between gap-3 border-b border-line bg-warn-soft px-4 py-1.5 text-sm text-warn">자동으로 읽은 악보라 틀린 음이 있을 수 있습니다.<Link className="flex-none font-semibold underline" to={`/edit/${view.s.id}`}>검토하기</Link></p>}</>;

  if (phone) return (
    <div className="bench piece-view" data-panel="closed">
      <header className="bench-top"><button className="iconbtn" aria-label="돌아가기" onClick={() => nav("/scores")}><Icon name="back" /></button><h1 className="song min-w-0 flex-1 truncate text-lg">{p.title}</h1><Star on={p.favorite} onClick={() => void patch({ favorite: !p.favorite })} /></header>
      {(who2 || which || view?.kind === "notes") && <nav className="bench-chips strip" aria-label="악보 고르기">{who2}{which}{view?.kind === "notes" && <span className="ml-auto flex flex-none"><button className="iconbtn" aria-label="악보 작게" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}>−</button><button className="iconbtn" aria-label="악보 크게" onClick={() => setZoom((z) => Math.min(2.4, z + 0.1))}>＋</button></span>}</nav>}
      <section className="bench-sheet flex flex-col" aria-label="악보">{notice}<div className="relative min-h-0 flex-1">{body}</div></section>
      <footer className="bench-bar phone-bar">
        {haegum && <button className="barbtn" onClick={() => toggle("finger")}><Glyph name="strings" size={24} />운지</button>}
        {view && <Link className="barbtn" to={`/stand/${view.s.id}`}><Icon name="score" />보면대</Link>}
        {practice && <Link className="playbtn" aria-label={resume && last ? "이어서 연습" : "연습하기"} to={practice}><Icon name="play" size={32} /></Link>}
        <Link className="barbtn" to={work}><Glyph name="bass" size={24} />편곡</Link>
        <button className="barbtn" onClick={() => toggle("info")}><Icon name="more" />곡 정보</button>
      </footer>
      {sheet && <Modal title={sheet === "finger" ? "해금 운지" : "곡 정보"} onClose={() => setSheet(null)}><div className="-mx-5 -mb-5">{sheet === "finger" ? finger : info}</div></Modal>}
      {modals}
    </div>
  );
  return (
    <main className="desk piece-view">
      <header className="desk-bar"><Link className="iconbtn" aria-label="악보실로" to="/scores"><Icon name="back" size={20} /></Link><h1 className="song min-w-24 shrink">{p.title}</h1><Star on={p.favorite} onClick={() => void patch({ favorite: !p.favorite })} />{who2}{which}<span className="flex-1" />
        {view?.kind === "notes" && <><button className="iconbtn" aria-label="악보 작게" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}>−</button><button className="iconbtn" aria-label="악보 크게" onClick={() => setZoom((z) => Math.min(2.4, z + 0.1))}>＋</button></>}
        {haegum && <button className="btn" aria-pressed={pane === "finger"} onClick={() => toggle("finger")}>운지</button>}<button className="btn" aria-pressed={pane === "info"} onClick={() => toggle("info")}>곡 정보</button><Link className="btn" to={work}>편곡</Link>{view && <Link className="btn" to={`/stand/${view.s.id}`}>보면대</Link>}{practice && <Link className="btn btn-primary" to={practice}><Icon name="play" size={16} />{resume && last ? "이어서 연습" : "연습하기"}</Link>}</header>
      {notice}
      <div className="desk-panes" style={{ "--right": pane === "finger" ? "360px" : "330px" } as React.CSSProperties}>
        <section className="relative min-w-0 flex-1 bg-desk" aria-label="악보">{body}</section>
        {pane && <aside className="pane pane-right" aria-label={pane === "finger" ? "해금 운지" : "곡 정보"}>{pane === "finger" ? finger : info}</aside>}
      </div>
      {modals}
    </main>
  );
}

function Notes({ s, zoom, haegum }: { s: Score; zoom: number; haegum: boolean }) {
  const pf = usePrefs(), [got, setGot] = useState<{ xml: string; score: Sheets } | null>(null), [err, setErr] = useState(""), marks = useGet<Annotation[]>(`/scores/${s.id}/annotations`);
  useEffect(() => { let live = true; versionXml(s.version_id!).then((xml) => { if (live) setGot({ xml, score: readScore(xml) }); }, (e: Error) => { if (live) setErr(e.message); }); return () => { live = false; }; }, [s.version_id]);
  if (err) return <div className="p-4"><Failed message={err} /></div>;
  if (!got) return <div className="p-4"><Loading what="악보를 여는 중입니다" /></div>;
  return <Sheet xml={got.xml} score={got.score} zoom={zoom} show={haegum ? pf.show : pf.show.filter((x) => x === "memo" || x === "section")} marks={marks.data ?? []} hwang={pf.hwang} follow={false} />;
}
/** 교재, PDF, 사진. 바꾸지 않은 원본 그대로다 */
export function Pages({ s }: { s: Score }) {
  const [page, setPage] = useState(s.format === "image" ? 1 : s.start_page ?? 1), [zoom, setZoom] = useState(1), doc = s.document_id ?? (s.files[0] ? `file:${s.files[0].file_id}` : ""), f = s.files[page - 1];
  if (s.format !== "image") return doc ? <PdfView documentId={doc} pageCount={s.document_id ? s.page_count : null} page={page} onPage={setPage} score={s.start_page} /> : <div className="p-4"><Failed message="원본 파일을 찾을 수 없습니다. 곡 정보에서 악보 파일을 다시 추가해 주세요." /></div>;
  return <div className="flex h-full flex-col"><div className="flex flex-none items-center justify-center gap-1 border-b border-line bg-panel py-0.5">{s.files.length > 1 && <><button className="iconbtn" aria-label="이전 쪽" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button><span className="text-sm tabular-nums">{page} / {s.files.length}</span><button className="iconbtn" aria-label="다음 쪽" disabled={page >= s.files.length} onClick={() => setPage(page + 1)}>›</button></>}<button className="iconbtn" aria-label="축소" onClick={() => setZoom(Math.max(0.4, zoom - 0.2))}>−</button><button className="iconbtn" aria-label="확대" onClick={() => setZoom(Math.min(4, zoom + 0.2))}>＋</button></div><div className="min-h-0 flex-1">{f && <ImagePage key={f.file_id} file={f} zoom={zoom} />}</div></div>;
}

/** 해금 악보에만 붙는 칸. 교재의 운지 설명, 운지판, 이 악보에 정한 운지 */
function FingerPane({ p, s, guides, onWide }: { p: PieceDetail; s: Score | null; guides: Score[]; onWide: (g: Score) => void }) {
  const pf = usePrefs(), [at, setAt] = useState(0), [pos, setPos] = useState(pf.setup.positions[0].id), g = guides[Math.min(at, guides.length - 1)], add = <Link className="btn btn-small" to={`/scores/new?piece=${p.id}&kind=guide`}>설명 파일 추가</Link>;
  return <>
    <section className="pane-sec"><div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-sm font-bold">운지 설명</h2><span className="flex gap-1.5">{g && <button className="btn btn-small" onClick={() => onWide(g)}>크게 보기</button>}{add}</span></div>
      {g ? <>{guides.length > 1 && <div className="mb-2 flex flex-wrap gap-1.5">{guides.map((x, i) => <button key={x.id} className="chip chip-small" aria-pressed={x === g} onClick={() => setAt(i)}>{x.format === "textbook" && x.start_page ? `교재 ${x.start_page}쪽` : x.title || `설명 ${i + 1}`}</button>)}</div>}<div className="h-[420px] overflow-hidden rounded border border-line bg-desk phone:h-[52dvh]"><Pages key={g.id} s={g} /></div></> : <p className="text-sm text-muted">이 곡의 운지 설명이 없습니다. 선생님이 준 설명이나 교재 쪽을 PDF 나 사진으로 넣으면 악보 옆에서 함께 봅니다.</p>}</section>
    <section className="pane-sec grid gap-2"><h2>악보에 운지 적기</h2>
      {s?.version_id ? <><p className="text-sm text-muted">운지 사전과 내 운지표로 초안을 만들고, 음을 눌러 고칩니다.</p><div className="flex flex-wrap gap-1.5"><Link className="btn btn-small btn-primary" to={`/practice/${s.id}?tab=finger`}>운지 초안 만들기</Link><Link className="btn btn-small" to="/dictionary?tab=chart">내 운지표</Link></div></> : <><p className="text-sm text-muted">지금은 그림 악보라 음을 알 수 없습니다. 음표로 바꾸거나 MusicXML 을 넣으면 운지 초안을 만들 수 있습니다.</p>{s && s.notation === "staff" && paged(s) && <Link className="btn btn-small justify-self-start" to={`/convert/${s.id}`}>음표로 바꾸기</Link>}</>}</section>
    <section className="pane-sec grid gap-2"><div className="flex items-center justify-between gap-2"><h2 className="!mb-0">운지판</h2>{pf.setup.positions.length > 1 && <select className="field field-small !w-auto" aria-label="자리" value={pos} onChange={(e) => setPos(e.target.value)}>{pf.setup.positions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</div><div className="mx-auto w-full max-w-72"><Fingerboard setup={pf.setup} position={pos} style="yul" hwang={pf.hwang} /></div></section>
  </>;
}

/** 악보를 보는 데 꼭 필요하지 않은 것은 모두 여기에 모은다 */
function InfoPane({ p, name, patch, onEdit, onOpen, onLink, onUnlink }: { p: PieceDetail; name: (id: string) => string; patch: (v: Record<string, unknown>) => Promise<void>; onEdit: () => void; onOpen: (s: Score) => void; onLink: () => void; onUnlink: (id: string) => void }) {
  const takes = useGet<Recording[]>(`/recordings?piece_id=${p.id}`), pitch = useGet<PitchRow[]>(`/practice/pitch?piece_id=${p.id}&limit=10`), last = p.state.last;
  return <>
    <section className="pane-sec grid gap-2"><div className="flex items-start justify-between gap-2"><p className="text-sm">{[p.composer, p.genre, p.form, p.level && `난이도 ${p.level}`, p.jangdan, ...p.tags.map((t) => `#${t}`)].filter(Boolean).join(", ") || (p.shared ? "교재 곡" : "내 악보")}</p><button className="btn btn-small flex-none" onClick={onEdit}>고치기</button></div>
      <p className="text-sm text-muted">{last ? `지난번 ${[last.label, last.bpm && `${last.bpm}BPM`, last.mode && modeNames[last.mode as Mode]].filter(Boolean).join(", ")}, ${when(last.at)}` : "아직 이 곡을 연습하지 않았습니다."}</p>
      {p.sections.length > 0 && <p className="text-sm">구성: {p.sections.map((x) => `${x.title}${x.jangdan && x.jangdan !== x.title ? ` (${x.jangdan})` : ""}`).join(", ")}</p>}
      <Check label="연습 중인 곡" on={p.practicing} onChange={(practicing) => void patch({ practicing })} /></section>
    <section className="pane-sec"><div className="mb-1 flex items-center justify-between gap-2"><h2 className="text-sm font-bold">악보 파일</h2><Link className="btn btn-small" to={`/scores/new?piece=${p.id}`}>악보 파일 추가</Link></div>
      <ul>{p.scores.map((s) => <li key={s.id}><button className="flex w-full items-center gap-2 border-b border-line py-2 text-left text-sm hover:text-blue-dark" aria-label={`${s.title || editionName(s.edition)} 파일 관리`} onClick={() => onOpen(s)}><span className="min-w-0 flex-1"><b className="block truncate">{s.title || editionName(s.edition)}</b><span className="text-muted">{[name(instrumentOf(s)), s.shared && "교재", s.arranged_from ? "편곡본" : s.src_format?.startsWith("msc") ? "MuseScore" : s.version_id && !paged(s) ? "MusicXML" : editionName(s.edition), s.start_page && `${s.start_page}${s.end_page !== s.start_page ? `~${s.end_page}` : ""}쪽`, s.version_no && `${s.version_no}판`].filter(Boolean).join(", ")}</span></span><Icon name="right" size={16} /></button></li>)}</ul></section>
    <section className="pane-sec"><div className="mb-1 flex items-center justify-between gap-2"><h2 className="text-sm font-bold">강의</h2><button className="btn btn-small" onClick={onLink}>강의 연결</button></div>
      <ul>{p.links.map((l) => <li key={l.id} className="flex items-center gap-1 border-b border-line py-1.5 text-sm">
        <Link className="min-w-0 flex-1 hover:text-blue-dark" to={isClip(l) ? clipPath(l, `/pieces/${p.id}`) : `/learn/${l.lesson_id}?${l.start_ms !== null ? `t=${l.start_ms}&` : ""}${l.end_ms !== null ? `e=${l.end_ms}&` : ""}practice=${encodeURIComponent(l.score_id ? `/practice/${l.score_id}${l.anchor.from !== undefined ? `?from=${l.anchor.from}&to=${l.anchor.to ?? l.anchor.from}` : l.anchor.page ? `?page=${l.anchor.page}` : ""}` : `/pieces/${p.id}`)}`}><b className="block">{isClip(l) ? `연주 따라 하기${l.label ? `: ${l.label}` : ""}` : l.label || l.lesson_title}</b><span className="text-muted">{l.course_title}{l.lesson_no ? ` ${l.lesson_no}강` : ""}{l.start_ms !== null && `, ${clock(l.start_ms)}${l.end_ms !== null ? `~${clock(l.end_ms)}` : ""}`}</span></Link>
        {l.own && <button className="iconbtn text-muted" aria-label="연결 지우기" onClick={() => onUnlink(l.id)}>×</button>}</li>)}</ul>{!p.links.length && <p className="text-sm text-muted">연결한 강의가 없습니다.</p>}</section>
    <section className="pane-sec"><Goal key={p.id} p={p} save={patch} /></section>
    <Songs p={p} />
    <section className="pane-sec"><h2>최근 녹음과 음정</h2>
      <ul className="text-sm">{takes.data?.slice(0, 5).map((r) => <li key={r.id}><Link className="flex justify-between gap-2 border-b border-line py-2 hover:text-blue-dark" to={`/recordings/${r.id}`}><span className="truncate">{r.title || "녹음"}</span><span className="flex-none text-muted">{clock(r.duration_ms)}, {when(r.created_at)}</span></Link></li>)}
        {pitch.data?.filter((x) => x.data.cents !== null).slice(0, 5).map((x) => <li key={x.id} className="flex justify-between gap-2 border-b border-line py-2"><span>{x.data.range || "음정"} {x.data.bpm ? `${x.data.bpm}BPM` : ""}</span><span className="text-muted">차이 {x.data.cents}센트, {when(x.created_at)}</span></li>)}</ul>
      {!takes.data?.length && !pitch.data?.length && <p className="text-sm text-muted">연습하면서 녹음하거나 음정을 보면 여기에 모입니다.</p>}</section>
  </>;
}

/** 이 곡에 넣은 반주 음원. 곡의 여러 악보가 함께 쓴다 */
function Songs({ p }: { p: PieceDetail }) {
  const base = p.scores.find((s) => s.version_id && !s.arranged_from) ?? p.scores.find((s) => s.version_id), { data } = useGet<SongFile[]>(base ? `/backings?score_id=${base.id}` : null), to = (s: string, id = "") => `/song/${s}?${id ? `id=${id}&` : ""}back=${encodeURIComponent(`/pieces/${p.id}`)}`;
  if (!base) return null;
  return <section className="pane-sec" id="songs">
    <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-sm font-bold">반주 음원</h2><Link className="btn btn-small" to={to(base.id)}>{data?.length ? "더 넣기" : "음원 넣기"}</Link></div>
    <ul>{data?.map((s) => <li key={s.id} className="flex items-center gap-2 border-b border-line py-2"><span className="min-w-0 flex-1"><b className="block truncate">{s.name}</b><span className="text-sm text-muted">{clock(s.duration_ms)}, {s.state !== "ready" ? "파일을 찾을 수 없음" : s.sync.length ? `마디 ${s.sync.length}곳 맞춤` : "아직 맞추지 않음"}</span></span><Link className="btn btn-small" to={to(s.score_id, s.id)}>마디 맞추기</Link></li>)}</ul>
    {data?.length === 0 && <p className="text-sm text-muted">따로 받은 반주 파일을 넣고 마디에 맞추면 연습 속도에 맞춰 함께 울립니다.</p>}
  </section>;
}
function Goal({ p, save }: { p: PieceDetail; save: (v: Record<string, unknown>) => Promise<void> }) {
  const [goal, setGoal] = useState(p.goal), [practiced, setPracticed] = useState("");
  return (
    <div className="grid content-start gap-3">
      <h2 className="text-sm font-bold">숙련도와 다음 목표</h2>
      <Chips label="자가 숙련도" options={[[1, "처음"], [2, "더듬더듬"], [3, "끝까지"], [4, "안정"], [5, "외움"]]} value={p.rating} onChange={(rating) => void save({ rating })} />
      <label className="grid gap-1 text-sm">다음 목표<textarea className="field text-base" rows={2} value={goal} onChange={(e) => { setGoal(e.target.value); setPracticed(""); }} onBlur={() => { if (goal !== p.goal) void save({ goal }).then(() => setPracticed("저장했습니다")); }} placeholder="예: 12~16마디를 70BPM으로 세 번 끝까지" /></label>
      <p className="h-5 text-sm text-muted" role="status">{practiced}</p>
    </div>
  );
}
function EditPiece({ p, onClose, save, onTrash }: { p: PieceDetail; onClose: () => void; save: (v: Record<string, unknown>) => Promise<void>; onTrash?: () => void }) {
  const [v, setV] = useState({ title: p.title, composer: p.composer, form: p.form, genre: p.genre, level: p.level, jangdan: p.jangdan, tags: p.tags.join(", ") });
  const names: [keyof typeof v, string][] = [["title", "곡 이름"], ["composer", "작곡가"], ["form", "갈래"], ["genre", "장르"], ["level", "난이도"], ["jangdan", "장단"], ["tags", "태그 (쉼표로 나눔)"]];
  return <Modal title="곡 정보" onClose={onClose}><form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void save({ ...v, tags: v.tags.split(",").map((t) => t.trim()).filter(Boolean) }); }}>{names.map(([k, n]) => <label key={k} className="grid gap-1 text-sm">{n}<input className="field text-base" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>)}<div className="mt-2 flex justify-between gap-2">{onTrash ? <button type="button" className="btn text-loop" onClick={onTrash}>휴지통으로</button> : <span />}<button className="btn btn-primary">저장</button></div></form></Modal>;
}

function ScoreModal({ s, piece, onClose, reload, onTrash }: { s: Score; piece: PieceDetail; onClose: () => void; reload: () => void; onTrash: () => void }) {
  const takes = useGet<Recording[]>(`/recordings?piece_id=${piece.id}`), versions = useGet<Version[]>(`/scores/${s.id}/versions`);
  const [title, setTitle] = useState(s.title), [edition, setEdition] = useState(s.edition), [instrument, setInstrument] = useState(instrumentOf(s)), [msg, setMsg] = useState(""), [err, setErr] = useState(""), [split, setSplit] = useState<string[]>([]), [splitTitle, setSplitTitle] = useState("");
  const run = async (fn: () => Promise<unknown>, done = "") => { setErr(""); setMsg(""); try { await fn(); setMsg(done); versions.reload(); reload(); } catch (e) { setErr((e as Error).message); } };
  const use = (v: Version) => run(async () => {
    const cur = versions.data?.find((x) => x.current);
    await api("PATCH", `/versions/${v.id}`, { current: true });
    if (cur && cur.id !== v.id) await carryMarks(s.id, cur.id, v.id);
  }, `${v.no}판으로 바꿨습니다. 자리를 확신할 수 없는 표시는 연습 화면의 메모에서 확인해 주세요.`);
  const name = `${piece.title}${s.title ? ` ${s.title}` : ""}`;
  const relink = (fileId: string, f: File) => run(async () => { const r = await fetch(`/api/v1/files/${fileId}/relink`, { method: "POST", headers: { "x-csrf-token": csrfToken() }, body: f }); if (!r.ok) throw await errorOf(r); }, "같은 파일을 다시 이었습니다.");
  return (
    <Modal title={s.title || editionName(s.edition)} onClose={onClose}>
      <div className="grid gap-5">
        {err && <Failed message={err} />}{msg && <p className="notice" role="status">{msg}</p>}
        <div className="grid grid-cols-2 gap-2">{s.version_id ? <Link className="btn" to={`/edit/${s.id}`}>{s.reviewed ? "교정하기" : "검토하기"}</Link> : s.notation === "staff" && paged(s) && <Link className="btn" to={`/convert/${s.id}`}>연주용으로 변환</Link>}<Link className="btn btn-primary" to={`/practice/${s.id}`}>연습하기</Link>{s.arranged_from && <Link className="btn" to={`/arrange/${s.id}/again`}>편곡 고치기</Link>}{s.version_id && <Link className="btn" to={`/arrange/${s.id}`}>다른 악기로 편곡</Link>}<Link className="btn" to={`/stand/${s.id}`}>보면대</Link></div>
        <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api("PATCH", `/scores/${s.id}`, { title, edition, ...(s.shared ? {} : { instrument }) }), "저장했습니다."); }}>
          <label className="grid gap-1 text-sm">이름<input className="field text-base" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="grid gap-1 text-sm">판본<select className="field text-base" value={edition} onChange={(e) => setEdition(e.target.value)}>{["original", "plain", "fingered", "performance", "guide"].map((x) => <option key={x} value={x}>{x === "guide" ? "운지 설명" : editionName(x)}</option>)}</select></label>
          <div className="grid gap-1 text-sm"><span>악기</span><InstrumentSelect value={instrument} disabled={s.shared} onChange={setInstrument} />{s.shared && <span className="text-muted">교재 악보는 해금으로 둡니다.</span>}</div>
          <button className="btn btn-small justify-self-start">저장</button>
        </form>
        <section><h3 className="mb-1">변환본</h3>
          <ul className="text-sm">{versions.data?.map((v) => <li key={v.id} className="flex items-center gap-2 border-b border-line py-2"><span className="min-w-0 flex-1"><b>{v.no}판</b> {originName[v.origin]}{v.label && ` · ${v.label}`}{!v.reviewed && <span className="badge badge-warn ml-1">검토 전</span>}<span className="block text-muted">{when(v.created_at)}</span></span>{v.current ? <span className="badge badge-good">쓰는 중</span> : <button className="btn btn-small" onClick={() => void use(v)}>이 판 쓰기</button>}<a className="btn btn-small" href={`/api/v1/versions/${v.id}/xml?download=${encodeURIComponent(`${name} ${v.no}판.musicxml`)}`}>받기</a></li>)}</ul>
          {versions.data?.length === 0 && <p className="text-sm text-muted">아직 연주용으로 바꾸지 않았습니다.</p>}
          <div className="mt-2 flex flex-wrap gap-2">{s.engine?.state === "failed" && !s.version_id && <button className="btn btn-small" onClick={() => void run(() => api("POST", `/exports/${s.engine!.id}/retry`))}>다시 변환</button>}{s.version_id && paged(s) && <Link className="btn btn-small" to={`/convert/${s.id}`}>다시 변환</Link>}</div>
        </section>
        {s.version_id && <Exporter s={s} name={name} />}
        {s.version_id && !s.shared && <PartsEditor s={s} onSaved={reload} />}
        {"made" in s.arrange && !!s.arrange.made?.length && <section><h3 className="mb-1">편곡한 파트</h3><ul className="text-sm">{s.arrange.made.map((m) => <li key={m.part} className="flex justify-between gap-2 border-b border-line py-1.5"><span>{m.part}</span><span className={`badge ${m.how === "new" || m.how === "blank" ? "badge-warn" : ""}`}>{howNames[m.how]}</span></li>)}</ul></section>}
        <KeepOffline s={s} takes={takes.data ?? []} />
        <Origins s={s} />
        {(s.files.length > 0 || s.document_id) && <section><h3 className="mb-1">원본</h3><ul className="text-sm">
          {s.document_id && <li className="py-1"><a className="font-semibold text-blue-dark underline" href={`/api/v1/documents/${s.document_id}/content`} target="_blank" rel="noreferrer">교재 PDF 열기</a></li>}
          {s.files.map((f) => <li key={f.file_id} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5">{s.files.length > 1 && !s.shared && <input type="checkbox" className="size-5 accent-blue" aria-label={`${f.name} 고르기`} checked={split.includes(f.file_id)} onChange={(e) => setSplit((v) => (e.target.checked ? [...v, f.file_id] : v.filter((x) => x !== f.file_id)))} />}<span className="min-w-0 flex-1 truncate">{f.name} <span className="text-muted">{bytes(f.size_bytes)}</span></span>{f.state === "missing" ? <label className="btn btn-small text-loop">파일 다시 잇기<input type="file" hidden onChange={(e) => e.target.files?.[0] && void relink(f.file_id, e.target.files[0])} /></label> : <a className="btn btn-small" href={`/api/v1/files/${f.file_id}/content?download=1`}>내려받기</a>}</li>)}</ul>
          {split.length > 0 && split.length < s.files.length && <div className="mt-2 flex gap-2"><input className="field field-small" aria-label="새 곡 이름" placeholder="새 곡 이름" value={splitTitle} onChange={(e) => setSplitTitle(e.target.value)} /><button className="btn btn-small" disabled={!splitTitle.trim()} onClick={() => void run(() => api("POST", `/scores/${s.id}/split`, { title: splitTitle.trim(), file_ids: split }), "고른 쪽을 새 곡으로 나눴습니다.")}>새 곡으로 나누기</button></div>}
        </section>}
        {!s.shared && <button className="btn justify-self-start text-loop" onClick={onTrash}>휴지통으로</button>}
      </div>
    </Modal>
  );
}

/** 판을 바꿀 때 표시를 새 판의 같은 자리로 옮긴다. 확실하지 않은 것은 지우지 않고 검토로 보낸다 */
export async function carryMarks(scoreId: string, from: string, to: string): Promise<number> {
  const marks = (await get<Annotation[]>(`/scores/${scoreId}/annotations`)).filter((a) => a.anchor.m !== undefined && a.version_id !== to);
  if (!marks.length) return 0;
  const a = readScore(await versionXml(from)), b = readScore(await versionXml(to));
  let lost = 0;
  const put = marks.map((k) => { const n = reanchor(a, b, { m: k.anchor.m!, b: k.anchor.b ?? 0, note: k.anchor.note, p: k.anchor.p }); if (!n) lost++; return { ...k, version_id: to, anchor: { ...k.anchor, ...n }, state: n ? k.state : "review" }; });
  await api("PUT", `/scores/${scoreId}/annotations`, { put, delete: [] });
  return lost;
}

const toMs = (t: string) => { const p = t.trim().split(":").map(Number); return !t.trim() ? null : p.some((x) => !Number.isFinite(x)) ? NaN : p.reduce((a, x) => a * 60 + x, 0) * 1000; };
export function LinkModal({ link, pieceId, scores, onClose, onSaved }: { link: Partial<LessonLink>; pieceId?: string; scores?: Score[]; onClose: () => void; onSaved: () => void }) {
  const lessons = useGet<Lesson[]>(link.lesson_id ? null : "/progress"), pieces = useGet<{ id: string; title: string }[]>(pieceId ? null : "/pieces");
  const [piece, setPiece] = useState(pieceId ?? link.piece_id ?? ""), detail = useGet<PieceDetail>(pieceId || !piece ? null : `/pieces/${piece}`);
  const list = scores ?? detail.data?.scores ?? [];
  const [lesson, setLesson] = useState(link.lesson_id ?? ""), [score, setScore] = useState(link.score_id ?? ""), [a, setA] = useState(link.start_ms != null ? clock(link.start_ms) : ""), [z, setZ] = useState(link.end_ms != null ? clock(link.end_ms) : ""), [label, setLabel] = useState(link.label ?? ""), [err, setErr] = useState("");
  const [from, setFrom] = useState(link.anchor?.from !== undefined ? link.anchor.from + 1 : 0), [to, setTo] = useState(link.anchor?.to !== undefined ? link.anchor.to + 1 : 0);
  const chosen = list.find((s) => s.id === score), [page, setPage] = useState(link.anchor?.page ?? 0);
  const save = async () => {
    const s = toMs(a), e = toMs(z);
    if (Number.isNaN(s) || Number.isNaN(e)) return setErr("시각은 12:34 처럼 적어 주세요.");
    if (e !== null && (s === null || e <= s)) return setErr("끝 시각은 시작보다 뒤여야 합니다.");
    try { await api(link.id && link.own ? "PUT" : "POST", link.id && link.own ? `/links/${link.id}` : "/links", { lesson_id: lesson, piece_id: piece, score_id: score || null, start_ms: s, end_ms: e, anchor: { ...(from > 0 ? { from: from - 1, to: Math.max(from, to) - 1 } : {}), ...(page > 0 ? { page } : {}) }, label: label.trim() }); onSaved(); } catch (x) { setErr((x as Error).message); }
  };
  const groups = useMemo(() => { const m = new Map<string, Lesson[]>(); for (const l of lessons.data ?? []) m.set(l.course_title, [...(m.get(l.course_title) ?? []), l]); return [...m]; }, [lessons.data]);
  return (
    <Modal title="강의와 악보 잇기" onClose={onClose}>
      <div className="grid gap-3">
        {err && <Failed message={err} />}
        {!link.lesson_id && <label className="grid gap-1 text-sm">강의<select className="field text-base" value={lesson} onChange={(e) => setLesson(e.target.value)}><option value="">고르세요</option>{groups.map(([c, l]) => <optgroup key={c} label={c}>{l.map((x) => <option key={x.id} value={x.id}>{x.lesson_no ? `${x.lesson_no}강 ` : ""}{x.title}</option>)}</optgroup>)}</select></label>}
        {!pieceId && <label className="grid gap-1 text-sm">곡<select className="field text-base" value={piece} onChange={(e) => { setPiece(e.target.value); setScore(""); }}><option value="">고르세요</option>{pieces.data?.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>}
        <label className="grid gap-1 text-sm">악보<select className="field text-base" value={score} onChange={(e) => setScore(e.target.value)}><option value="">곡 전체</option>{list.map((s) => <option key={s.id} value={s.id}>{s.title || editionName(s.edition)}{s.version_id ? " (연주 가능)" : ""}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-sm">강의 시작 시각<input className="field text-base" placeholder="12:34" value={a} onChange={(e) => setA(e.target.value)} /></label><label className="grid gap-1 text-sm">끝 시각<input className="field text-base" placeholder="15:00" value={z} onChange={(e) => setZ(e.target.value)} /></label></div>
        {chosen?.version_id && <><Stepper label="악보 시작 마디 (첫 마디가 1, 0이면 전체)" value={from} min={0} max={2000} onChange={setFrom} />{from > 0 && <Stepper label="끝 마디" value={Math.max(from, to)} min={from} max={2000} onChange={setTo} />}</>}
        {chosen && !chosen.version_id && <Stepper label="교재 쪽 (0이면 처음)" value={page} min={0} max={2000} onChange={setPage} />}
        <label className="grid gap-1 text-sm">이름<input className="field text-base" placeholder="예: 둘째 단 시범" value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        <button className="btn btn-primary" disabled={!lesson || !piece} onClick={() => void save()}>저장</button>
      </div>
    </Modal>
  );
}
