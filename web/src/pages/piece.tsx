import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { editionName } from "../components/page-sheet";
import { Exporter, KeepOffline, Origins, PartsEditor } from "../components/score-tools";
import { Dock } from "../components/tool";
import { howNames } from "../music/arrange";
import { usePhone } from "../lib/phone";
import { Check, Chips, Confirm, Failed, Icon, Loading, Modal, Page, Star, Stepper } from "../components/ui";
import { api, csrfToken, errorOf, get, getText, useGet } from "../lib/api";
import { bytes, clock, when } from "../lib/format";
import type { Annotation, Doc, Lesson, Link as LessonLink, PieceDetail, PitchRow, Recording, Score, SongFile, Version } from "../lib/types";
import { modeNames, type Mode } from "../practice/phase";
import { fromScore, newJeonggan, type Jeonggan } from "../music/jeonggan";
import { clipPath, isClip } from "../practice/follow";
import { reanchor } from "../music/edit";
import { readScore } from "../music/model";
import { notationName } from "./library";

export const versionXml = (id: string) => getText(`/versions/${id}/xml`);
export const jobText: Record<string, string> = { queued: "변환 차례를 기다리는 중", running: "악보를 읽는 중", review: "변환 끝남, 검토 필요", done: "변환 끝남", failed: "변환하지 못함", cancelled: "변환 취소됨" };
const originName: Record<string, string> = { omr: "자동 변환", import: "가져옴", edit: "교정", restore: "되돌림", midi: "MIDI 변환" };

export function PiecePage() {
  const phone = usePhone();
  const { id = "" } = useParams(), nav = useNavigate();
  const { data: p, error, reload, set } = useGet<PieceDetail>(`/pieces/${id}`);
  const docs = useGet<Doc<Jeonggan>[]>(`/docs?kind=jeonggan&piece_id=${id}`), takes = useGet<Recording[]>(`/recordings?piece_id=${id}`), pitch = useGet<PitchRow[]>(`/practice/pitch?piece_id=${id}&limit=10`);
  const [failed, setFailed] = useState(""), [edit, setEdit] = useState(false), [ask, setAsk] = useState<null | "piece" | Score>(null), [open, setOpen] = useState<Score | null>(null), [link, setLink] = useState<Partial<LessonLink> | null>(null);
  const busy = p?.scores.some((s) => ["queued", "running"].includes(s.job?.state ?? "") || (!s.version_id && ["queued", "running"].includes(s.engine?.state ?? "")));
  useEffect(() => { if (!busy) return; const t = setInterval(reload, 5000); return () => clearInterval(t); }, [busy, reload]);
  if (error && !p) return <Page title="곡"><Failed message={error} retry={reload} /></Page>;
  if (!p) return <Page title="곡"><Loading /></Page>;
  const patch = async (v: Record<string, unknown>) => { setFailed(""); try { await api("PATCH", `/pieces/${id}`, v); set({ ...p, ...v } as PieceDetail); } catch (e) { setFailed((e as Error).message); } };
  const run = async (fn: () => Promise<unknown>) => { setFailed(""); try { await fn(); reload(); docs.reload(); } catch (e) { setFailed((e as Error).message); } };
  const last = p.state.last, lastScore = p.scores.find((s) => s.id === last?.score_id), best = lastScore ?? p.scores.find((s) => s.version_id) ?? p.scores.find((s) => s.edition === "fingered") ?? p.scores[0];
  const main = last?.doc_id && docs.data?.some((d) => d.id === last.doc_id) ? `/jeonggan/${last.doc_id}/practice` : best && `/practice/${best.id}`;
  const newJg = async (from?: Score) => {
    let data = newJeonggan(p.title), note = "";
    if (from?.version_id) { const s = readScore(await versionXml(from.version_id)), b = s.measures.find((m) => !m.implicit) ?? s.measures[0], r = fromScore(s, b.beats % 3 === 0 && b.beatType >= 8 ? 12 : b.beats * 2 > 8 ? b.beats : b.beats * 4); data = { ...r.doc, title: p.title }; if (r.loose.length) note = `리듬을 확실히 나누지 못한 정간 ${r.loose.length}곳: ${r.loose.slice(0, 30).map((k) => `${Math.floor(k / data.per) + 1}각 ${(k % data.per) + 1}정간`).join(", ")}`; data.memo = note; }
    const d = await api<Doc>("POST", "/docs", { kind: "jeonggan", name: from ? `${p.title} (오선보에서 옮김)` : p.title, piece_id: id, score_id: from?.id ?? null, data });
    nav(`/jeonggan/${d.id}`);
  };
  return (
    <Page title={p.title} actions={<span className="flex items-center gap-1"><Star on={p.favorite} onClick={() => void patch({ favorite: !p.favorite })} /><button className="btn btn-small" onClick={() => setEdit(true)}>곡 정보</button></span>}>
      <p className="text-muted">{[p.composer, p.genre, p.form, p.level && `난이도 ${p.level}`, p.jangdan, ...p.tags.map((t) => `#${t}`)].filter(Boolean).join(", ") || (p.shared ? "교재 곡" : "내 악보")}</p>
      {failed && <div className="mt-4"><Failed message={failed} /></div>}
      {main && (
        <section className="mt-4 border-y border-line py-4">
          <p className="text-muted">{last ? `지난번: ${[last.label, last.bpm && `${last.bpm}BPM`, last.mode && modeNames[last.mode as Mode]].filter(Boolean).join(", ")} · ${when(last.at)}` : "아직 이 곡을 연습하지 않았습니다."}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2 phone:mt-1">{phone ? <Dock><Link className="btn btn-primary" to={main}><Icon name="play" />{last ? "이어서 연습" : "연습하기"}</Link></Dock> : <Link className="btn btn-primary px-6" to={main}>{last ? "이어서 연습" : "연습하기"}</Link>}<Check label="연습 중인 곡" on={p.practicing} onChange={(practicing) => void patch({ practicing })} /></div>
        </section>
      )}
      {p.sections.length > 0 && <p className="mt-4 text-sm">구성: {p.sections.map((s) => `${s.title}${s.jangdan && s.jangdan !== s.title ? ` (${s.jangdan})` : ""}`).join(", ")}</p>}

      <section className="mt-8">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl">악보</h2><Link className="btn btn-small" to={`/scores/new?piece=${id}`}>악보 더하기</Link></div>
        <ul className="border-t border-line">{p.scores.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 border-b border-line py-3 phone:flex-nowrap">
            <Link to={`/practice/${s.id}`} className="min-w-0 flex-1 basis-60 phone:basis-0 hover:text-blue-dark">
              <span className="flex flex-wrap items-center gap-2 font-semibold">{s.title || editionName(s.edition)}{s.version_id ? s.reviewed ? <span className="badge badge-good">연주 가능</span> : <span className="badge badge-warn">검토 필요</span> : s.job && ["queued", "running"].includes(s.job.state) ? <span className="badge">{jobText[s.job.state]} {s.job.pages_done}/{s.job.pages}</span> : s.engine && s.engine.state !== "done" ? <span className={s.engine.state === "failed" ? "badge badge-bad" : "badge"}>{s.engine.state === "failed" ? "변환하지 못함" : "연주용으로 바꾸는 중"}</span> : null}{s.arranged_from && <span className="badge">편곡본</span>}</span>
              <span className="text-sm text-muted">{[s.shared ? "교재" : "내 악보", notationName[s.notation], s.src_format && s.src_format.startsWith("msc") ? "MuseScore 파일" : editionName(s.edition), s.start_page && `${s.start_page}${s.end_page !== s.start_page ? `~${s.end_page}` : ""}쪽`, s.files.length > 0 && `파일 ${s.files.length}개`, s.version_no && `${s.version_no}판`].filter(Boolean).join(" · ")}</span>
              {s.engine?.state === "failed" && !s.version_id && <span className="block text-sm text-loop">{s.engine.message}</span>}
              {s.job?.state === "failed" && !s.version_id && <span className="block text-sm text-loop">변환하지 못했습니다. {s.job.message}</span>}
            </Link>
            {phone ? <button className="iconbtn text-muted" aria-label={`${s.title || editionName(s.edition)} 더 보기`} onClick={() => setOpen(s)}><Icon name="more" size={26} /></button> : <span className="flex flex-wrap gap-1.5">
              <Link className="btn btn-small btn-primary" to={`/practice/${s.id}`}>연습</Link>
              {s.version_id ? <Link className="btn btn-small" to={`/edit/${s.id}`}>{s.reviewed ? "교정" : "검토하기"}</Link> : s.notation === "staff" && (s.format === "pdf" || s.format === "image") && <Link className="btn btn-small" to={`/convert/${s.id}`}>변환</Link>}
              {s.engine?.state === "failed" && !s.version_id && <button className="btn btn-small" onClick={() => void run(() => api("POST", `/exports/${s.engine!.id}/retry`))}>다시 변환</button>}{s.version_id && <Link className="btn btn-small" to={`/arrange/${s.id}${s.arranged_from ? "/again" : ""}`}>{s.arranged_from ? "편곡 고치기" : "편곡"}</Link>}<Link className="btn btn-small" to={`/stand/${s.id}`}>보면대</Link>
              <button className="btn btn-small" onClick={() => setOpen(s)}>더 보기</button>
            </span>}
          </li>))}</ul>
        {!p.scores.length && <p className="py-4 text-muted">등록한 악보가 없습니다.</p>}
      </section>

      <section className="mt-8" id="jeonggan">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl">정간보</h2><span className="flex flex-wrap gap-2"><button className="btn btn-small" onClick={() => void run(() => newJg())}>새 정간보</button>{p.scores.filter((s) => s.version_id && s.notation === "staff").slice(0, 1).map((s) => <button key={s.id} className="btn btn-small" onClick={() => void run(() => newJg(s))}>오선보에서 옮기기</button>)}</span></div>
        <ul>{docs.data?.map((d) => <li key={d.id} className="flex items-center gap-2 border-b border-line py-2"><Link className="min-w-0 flex-1 font-semibold" to={`/jeonggan/${d.id}/practice`}>{d.name}<span className="block text-sm font-normal text-muted">{d.data.columns.length}각 · {when(d.updated_at)}</span></Link><Link className="btn btn-small btn-primary phone:hidden" to={`/jeonggan/${d.id}/practice`}>연습</Link><Link className="btn btn-small" to={`/jeonggan/${d.id}`}>편집</Link><button className="btn btn-small" onClick={() => void run(() => api("DELETE", `/docs/${d.id}`))}>휴지통</button></li>)}</ul>
        {!docs.data?.length && <p className="text-sm text-muted">종이 정간보를 보고 율명을 적거나, 변환한 오선보에서 옮길 수 있습니다. 정간보 사진을 자동으로 읽지는 않습니다.</p>}
      </section>

      <Songs p={p} />
      <section className="mt-8">
        <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-xl">강의</h2><button className="btn btn-small" onClick={() => setLink({ piece_id: id })}>강의 연결</button></div>
        <ul className="grid gap-2 sm:grid-cols-2">{p.links.map((l) => (
          <li key={l.id} className="flex items-center gap-2 rounded-lg border border-line p-3">
            <Link className="min-w-0 flex-1 hover:text-blue-dark" to={isClip(l) ? clipPath(l, `/pieces/${id}`) : `/learn/${l.lesson_id}?${l.start_ms !== null ? `t=${l.start_ms}&` : ""}${l.end_ms !== null ? `e=${l.end_ms}&` : ""}practice=${encodeURIComponent(l.score_id ? `/practice/${l.score_id}${l.anchor.from !== undefined ? `?from=${l.anchor.from}&to=${l.anchor.to ?? l.anchor.from}` : l.anchor.page ? `?page=${l.anchor.page}` : ""}` : `/pieces/${id}`)}`}><b className="block">{isClip(l) ? `연주 따라 하기${l.label ? `: ${l.label}` : ""}` : l.label || l.lesson_title}</b><span className="text-sm text-muted">{l.course_title}{l.lesson_no ? ` ${l.lesson_no}강` : ""}{l.start_ms !== null && ` · ${clock(l.start_ms)}${l.end_ms !== null ? `~${clock(l.end_ms)}` : ""}`}</span></Link>
            {l.own && <button className="iconbtn text-muted" aria-label="연결 지우기" onClick={() => void run(() => api("DELETE", `/links/${l.id}`))}>×</button>}
          </li>))}</ul>
      </section>

      <section className="mt-8 grid gap-6 sm:grid-cols-2">
        <Goal key={id} p={p} save={patch} />
        <div><h2 className="mb-2 text-xl">최근 녹음과 음정</h2>
          <ul className="text-sm">{takes.data?.slice(0, 5).map((r) => <li key={r.id}><Link className="flex justify-between gap-2 border-b border-line py-2 hover:text-blue-dark" to={`/recordings/${r.id}`}><span className="truncate">{r.title || "녹음"}</span><span className="flex-none text-muted">{clock(r.duration_ms)} · {when(r.created_at)}</span></Link></li>)}
            {pitch.data?.filter((x) => x.data.cents !== null).slice(0, 5).map((x) => <li key={x.id} className="flex justify-between gap-2 border-b border-line py-2"><span>{x.data.range || "음정"} {x.data.bpm ? `${x.data.bpm}BPM` : ""}</span><span className="text-muted">차이 {x.data.cents}센트 · {when(x.created_at)}</span></li>)}</ul>
          {!takes.data?.length && !pitch.data?.length && <p className="text-sm text-muted">연습하면서 녹음하거나 음정을 보면 여기에 모입니다.</p>}</div>
      </section>

      {edit && <EditPiece p={p} onClose={() => setEdit(false)} save={async (v) => { await patch(v); setEdit(false); }} onTrash={p.shared ? undefined : () => setAsk("piece")} />}
      {open && <ScoreModal s={p.scores.find((x) => x.id === open.id) ?? open} piece={p} takes={takes.data ?? []} onClose={() => setOpen(null)} reload={reload} onTrash={() => { setAsk(open); setOpen(null); }} />}
      {ask && <Confirm text={ask === "piece" ? `"${p.title}" 곡을 휴지통으로 옮길까요? 설정의 휴지통에서 되돌릴 수 있습니다.` : `"${ask.title || editionName(ask.edition)}" 악보를 휴지통으로 옮길까요?`} yes="휴지통으로" onClose={() => setAsk(null)} onYes={() => void run(async () => { if (ask === "piece") { await api("DELETE", `/pieces/${id}`); nav("/scores"); } else await api("DELETE", `/scores/${ask.id}`); })} />}
      {link && <LinkModal link={link} scores={p.scores} pieceId={id} onClose={() => setLink(null)} onSaved={() => { setLink(null); reload(); }} />}
    </Page>
  );
}

/** 이 곡에 넣은 반주 음원. 곡의 여러 악보가 함께 쓴다 */
function Songs({ p }: { p: PieceDetail }) {
  const base = p.scores.find((s) => s.version_id && !s.arranged_from) ?? p.scores.find((s) => s.version_id), { data } = useGet<SongFile[]>(base ? `/backings?score_id=${base.id}` : null), to = (s: string, id = "") => `/song/${s}?${id ? `id=${id}&` : ""}back=${encodeURIComponent(`/pieces/${p.id}`)}`;
  if (!base) return null;
  return <section className="mt-8" id="songs">
    <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-xl">반주 음원</h2><Link className="btn btn-small" to={to(base.id)}>{data?.length ? "더 넣기" : "음원 넣기"}</Link></div>
    <ul>{data?.map((s) => <li key={s.id} className="flex items-center gap-2 border-b border-line py-2"><span className="min-w-0 flex-1"><b className="block truncate">{s.name}</b><span className="text-sm text-muted">{clock(s.duration_ms)}, {s.state !== "ready" ? "파일을 찾을 수 없음" : s.sync.length ? `마디 ${s.sync.length}곳 맞춤` : "아직 맞추지 않음"}</span></span><Link className="btn btn-small" to={to(s.score_id, s.id)}>마디 맞추기</Link></li>)}</ul>
    {data?.length === 0 && <p className="text-sm text-muted">따로 받은 반주 파일을 넣고 마디에 맞추면 연습 속도에 맞춰 함께 울립니다.</p>}
  </section>;
}
function Goal({ p, save }: { p: PieceDetail; save: (v: Record<string, unknown>) => Promise<void> }) {
  const [goal, setGoal] = useState(p.goal), [practiced, setPracticed] = useState("");
  return (
    <div className="grid content-start gap-3">
      <h2 className="text-xl">숙련도와 다음 목표</h2>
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

function ScoreModal({ s, piece, takes, onClose, reload, onTrash }: { s: Score; piece: PieceDetail; takes: Recording[]; onClose: () => void; reload: () => void; onTrash: () => void }) {
  const phone = usePhone(), versions = useGet<Version[]>(`/scores/${s.id}/versions`);
  const [title, setTitle] = useState(s.title), [edition, setEdition] = useState(s.edition), [msg, setMsg] = useState(""), [err, setErr] = useState(""), [split, setSplit] = useState<string[]>([]), [splitTitle, setSplitTitle] = useState("");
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
        {phone && <div className="grid grid-cols-2 gap-2">{s.version_id ? <Link className="btn" to={`/edit/${s.id}`}>{s.reviewed ? "교정하기" : "검토하기"}</Link> : s.notation === "staff" && (s.format === "pdf" || s.format === "image") && <Link className="btn" to={`/convert/${s.id}`}>연주용으로 변환</Link>}<Link className="btn btn-primary" to={`/practice/${s.id}`}>연습하기</Link>{s.arranged_from && <Link className="btn" to={`/arrange/${s.id}/again`}>편곡 고치기</Link>}{s.version_id && <Link className="btn" to={`/arrange/${s.id}`}>다른 악기로 편곡</Link>}<Link className="btn" to={`/stand/${s.id}`}>보면대</Link></div>}
        <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api("PATCH", `/scores/${s.id}`, { title, edition }), "저장했습니다."); }}>
          <label className="grid gap-1 text-sm">이름<input className="field text-base" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="grid gap-1 text-sm">판본<select className="field text-base" value={edition} onChange={(e) => setEdition(e.target.value)}>{["original", "plain", "fingered", "performance", "guide"].map((x) => <option key={x} value={x}>{editionName(x)}</option>)}</select></label>
          <button className="btn btn-small justify-self-start">저장</button>
        </form>
        <section><h3 className="mb-1">변환본</h3>
          <ul className="text-sm">{versions.data?.map((v) => <li key={v.id} className="flex items-center gap-2 border-b border-line py-2"><span className="min-w-0 flex-1"><b>{v.no}판</b> {originName[v.origin]}{v.label && ` · ${v.label}`}{!v.reviewed && <span className="badge badge-warn ml-1">검토 전</span>}<span className="block text-muted">{when(v.created_at)}</span></span>{v.current ? <span className="badge badge-good">쓰는 중</span> : <button className="btn btn-small" onClick={() => void use(v)}>이 판 쓰기</button>}<a className="btn btn-small" href={`/api/v1/versions/${v.id}/xml?download=${encodeURIComponent(`${name} ${v.no}판.musicxml`)}`}>받기</a></li>)}</ul>
          {versions.data?.length === 0 && <p className="text-sm text-muted">아직 연주용으로 바꾸지 않았습니다.</p>}
          <div className="mt-2 flex flex-wrap gap-2">{!phone && s.arranged_from && s.version_id && <Link className="btn btn-small" to={`/arrange/${s.id}`}>이 편곡본을 다시 편곡</Link>}{s.version_id && (s.format === "pdf" || s.format === "image") && <Link className="btn btn-small" to={`/convert/${s.id}`}>다시 변환</Link>}</div>
        </section>
        {s.version_id && <Exporter s={s} name={name} />}
        {s.version_id && !s.shared && <PartsEditor s={s} onSaved={reload} />}
        {"made" in s.arrange && !!s.arrange.made?.length && <section><h3 className="mb-1">편곡한 파트</h3><ul className="text-sm">{s.arrange.made.map((m) => <li key={m.part} className="flex justify-between gap-2 border-b border-line py-1.5"><span>{m.part}</span><span className={`badge ${m.how === "new" || m.how === "blank" ? "badge-warn" : ""}`}>{howNames[m.how]}</span></li>)}</ul></section>}
        <KeepOffline s={s} takes={takes} />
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
