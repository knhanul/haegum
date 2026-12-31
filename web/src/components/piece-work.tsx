import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, getText, useGet } from "../lib/api";
import { when } from "../lib/format";
import { useInstruments } from "../lib/instruments";
import type { Doc, PieceDetail, Score } from "../lib/types";
import type { Profile } from "../music/arrange";
import { fromScore, newJeonggan, type Jeonggan } from "../music/jeonggan";
import { readScore } from "../music/model";
import { editionName } from "./page-sheet";
import { Failed, Loading } from "./ui";

/** 한 곡을 고치고 바꾸는 일은 모두 여기에서 한다: 편곡, 교정, 음표로 바꾸기, 정간보 */
export function PieceWork({ id, p, easy }: { id: string; p: Profile; easy: string }) {
  const { data: d, error, reload } = useGet<PieceDetail>(`/pieces/${id}`), docs = useGet<Doc<Jeonggan>[]>(`/docs?kind=jeonggan&piece_id=${id}`), inst = useInstruments(), nav = useNavigate(), [err, setErr] = useState("");
  useEffect(() => { if (d && docs.data && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, [d, docs.data]);
  if (!d) return error ? <Failed message={error} retry={reload} /> : <Loading />;
  const run = async (fn: () => Promise<unknown>) => { setErr(""); try { await fn(); docs.reload(); } catch (e) { setErr((e as Error).message); } };
  const newJg = async (from?: Score) => {
    let data = newJeonggan(d.title), note = "";
    if (from?.version_id) { const s = readScore(await getText(`/versions/${from.version_id}/xml`)), b = s.measures.find((m) => !m.implicit) ?? s.measures[0], r = fromScore(s, b.beats % 3 === 0 && b.beatType >= 8 ? 12 : b.beats * 2 > 8 ? b.beats : b.beats * 4); data = { ...r.doc, title: d.title }; if (r.loose.length) note = `리듬을 확실히 나누지 못한 정간 ${r.loose.length}곳: ${r.loose.slice(0, 30).map((k) => `${Math.floor(k / data.per) + 1}각 ${(k % data.per) + 1}정간`).join(", ")}`; data.memo = note; }
    const doc = await api<Doc>("POST", "/docs", { kind: "jeonggan", name: from ? `${d.title} (오선보에서 옮김)` : d.title, piece_id: id, score_id: from?.id ?? null, data });
    nav(`/jeonggan/${doc.id}`);
  };
  const notes = d.scores.filter((s) => s.version_id), src = notes.filter((s) => !s.arranged_from), made = notes.filter((s) => s.arranged_from), pages = d.scores.filter((s) => !s.version_id && s.notation === "staff" && s.edition !== "guide" && ["pdf", "image", "textbook"].includes(s.format)), staff = src.find((s) => s.notation === "staff");
  const row = "flex flex-wrap items-center gap-2 border-b border-line py-3", name = (s: Score) => <span className="min-w-0 flex-1 basis-48"><b className="block truncate">{s.title || `${editionName(s.edition)} 악보`}</b><span className="text-sm text-muted">{inst.name(s.instrument)}{s.start_page ? `, 교재 ${s.start_page}쪽` : ""}{s.version_no ? `, ${s.version_no}판` : ""}{s.version_id && !s.reviewed ? ", 검토 전" : ""}</span></span>;
  return <div className="grid max-w-3xl gap-8" data-testid="piece-work">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="song text-2xl">{d.title}</h2><span className="flex gap-3 text-sm"><Link className="underline" to={`/pieces/${id}`}>악보 보기</Link><Link className="underline" to={`/arrange?to=${p.id}`}>다른 곡 고르기</Link></span></div>
    {err && <Failed message={err} />}
    <section><h3 className="mb-1 text-lg">{p.name}용으로 편곡</h3>{src.length ? <ul className="border-t border-line">{src.map((s) => <li key={s.id} className={row}>{name(s)}<span className="flex flex-wrap gap-1.5"><Link className="btn btn-small btn-primary" to={`/arrange/${s.id}?to=${p.id}&easy=${easy}`}>쉬운 편곡</Link><Link className="btn btn-small" to={`/arrange/${s.id}?to=${p.id}`}>직접 편곡</Link><Link className="btn btn-small" to={`/edit/${s.id}`}>{s.reviewed ? "교정" : "검토하기"}</Link></span></li>)}</ul> : <p className="text-sm text-muted">편곡하려면 음표로 바꾼 악보가 있어야 합니다. MusicXML 이나 MuseScore 파일을 추가하거나, 아래에서 그림 악보를 음표로 바꾸세요. <Link className="font-semibold text-blue-dark underline" to={`/scores/new?piece=${id}`}>악보 파일 추가</Link></p>}</section>
    {made.length > 0 && <section><h3 className="mb-1 text-lg">만든 편곡</h3><ul className="border-t border-line">{made.map((s) => <li key={s.id} className={row}>{name(s)}<span className="flex flex-wrap gap-1.5"><Link className="btn btn-small" to={`/arrange/${s.id}/again`}>편곡 고치기</Link><Link className="btn btn-small" to={`/edit/${s.id}`}>교정</Link><Link className="btn btn-small" to={`/arrange/${s.id}?to=${p.id}`}>다시 편곡</Link></span></li>)}</ul></section>}
    {pages.length > 0 && <section><h3 className="mb-1 text-lg">그림 악보를 음표로 바꾸기</h3><ul className="border-t border-line">{pages.map((s) => <li key={s.id} className={row}>{name(s)}<Link className="btn btn-small" to={`/convert/${s.id}`}>변환</Link></li>)}</ul></section>}
    <section id="jeonggan"><div className="mb-1 flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg">정간보</h3><span className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={() => void run(() => newJg())}>새 정간보</button>{staff && <button className="btn btn-small" onClick={() => void run(() => newJg(staff))}>오선보에서 옮기기</button>}</span></div>
      <ul className="border-t border-line">{docs.data?.map((j) => <li key={j.id} className={row}><Link className="min-w-0 flex-1 basis-48 font-semibold" to={`/jeonggan/${j.id}/practice`}>{j.name}<span className="block text-sm font-normal text-muted">{j.data.columns.length}각, {when(j.updated_at)}</span></Link><span className="flex gap-1.5"><Link className="btn btn-small" to={`/jeonggan/${j.id}/practice`}>연습</Link><Link className="btn btn-small" to={`/jeonggan/${j.id}`}>편집</Link><button className="btn btn-small" onClick={() => void run(() => api("DELETE", `/docs/${j.id}`))}>휴지통</button></span></li>)}</ul>
      {!docs.data?.length && <p className="pt-2 text-sm text-muted">종이 정간보를 보고 율명을 적거나, 음표로 바꾼 오선보에서 옮길 수 있습니다. 정간보 사진을 자동으로 읽지는 않습니다.</p>}</section>
  </div>;
}
