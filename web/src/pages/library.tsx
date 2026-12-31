import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Excerpt } from "../components/excerpt";
import { Desk, Failed, Icon, Loading, Page, Star } from "../components/ui";
import { find, songs, type Song } from "../lib/ask";
import { api, useGet } from "../lib/api";
import { when } from "../lib/format";
import { sortInstruments, useInstruments } from "../lib/instruments";
import { usePhone } from "../lib/phone";
import { midiText, type Facts } from "../lib/shop";
import type { AdminFile, Piece } from "../lib/types";
import { lastUrl } from "../practice/last";

const playedBy = (p: Piece) => (p.instruments ? p.instruments.split(",") : p.jeonggan_count || p.score_count ? ["haegum"] : []);
export function setPiece(list: Piece[], id: string, p: Partial<Piece>) { return list.map((x) => (x.id === id ? { ...x, ...p } : x)); }
const at = (p: Piece) => Math.max(p.practiced_at ?? 0, p.state.last?.at ?? 0);
const views: [string, string, (s: Song) => boolean][] = [
  ["all", "모든 곡", () => true], ["recent", "최근 연습", (s) => at(s.piece) > 0], ["practicing", "연습 중", (s) => s.piece.practicing], ["favorite", "즐겨찾기", (s) => s.piece.favorite],
  ["mine", "내 악보", (s) => !s.piece.shared], ["shared", "교재", (s) => s.piece.shared],
  ["ready", "연주 가능", (s) => s.piece.playable > s.piece.unreviewed || s.piece.jeonggan_count > 0], ["review", "검토 필요", (s) => s.piece.unreviewed > 0], ["symbols", "기호 확인", (s) => s.facts.some((f) => f.unknown_lines > 0)], ["convert", "변환 필요", (s) => s.piece.score_count > 0 && !s.piece.playable && !s.piece.jeonggan_count],
];
export const statusOf = (p: Piece): [string, string] | null => (p.converting ? ["변환 중", "badge"] : p.unreviewed ? ["검토 필요", "badge badge-warn"] : p.playable || p.jeonggan_count ? ["연주 가능", "badge badge-good"] : null);
export const notationName: Record<string, string> = { staff: "오선보", jeonggan: "정간보" };
const melody = (s: Song) => s.main?.analysis.parts[Math.max(0, s.main.analysis.melody)];
const mins = (s?: number) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");
const sorts: Record<string, [string, (a: Song, b: Song) => number]> = {
  title: ["제목", (a, b) => a.piece.title.localeCompare(b.piece.title, "ko")], composer: ["가수, 작곡가", (a, b) => (a.piece.composer || "힣").localeCompare(b.piece.composer || "힣", "ko")], key: ["조", (a, b) => (a.main?.analysis.keys[0]?.text ?? "힣").localeCompare(b.main?.analysis.keys[0]?.text ?? "힣", "ko")], range: ["음역", (a, b) => (melody(a)?.high ?? 999) - (melody(b)?.high ?? 999)], len: ["마디", (a, b) => (a.main?.analysis.measures ?? 9999) - (b.main?.analysis.measures ?? 9999)], hard: ["난이도", (a, b) => (a.hard?.score ?? 99) - (b.hard?.score ?? 99)], last: ["최근 연습", (a, b) => at(b.piece) - at(a.piece)],
};

export function Library() {
  const phone = usePhone(), nav = useNavigate(), { data, error, reload, set } = useGet<Piece[]>("/pieces"), facts = useGet<Facts[]>("/facts"), books = useGet<AdminFile[]>("/admin/storage/files?kind=document");
  const [params, setParams] = useSearchParams(), view = params.get("view") ?? "all", q = params.get("q") ?? "", tag = params.get("tag") ?? "", order = params.get("sort") ?? "", inst = params.get("inst") ?? "", names = useInstruments(), cur = params.get("at") ?? "", [failed, setFailed] = useState("");
  const put = (k: string, v: string) => setParams((p) => { if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const whole = useMemo(() => songs(data ?? [], facts.data ?? [], inst), [data, facts.data, inst]), kinds = useMemo(() => sortInstruments(["haegum", ...(inst ? [inst] : []), ...(data ?? []).flatMap(playedBy)]), [data, inst]), all = useMemo(() => (inst ? whole.filter((s) => playedBy(s.piece).includes(inst)) : whole), [whole, inst]);
  const count = (k: string) => whole.filter((s) => playedBy(s.piece).includes(k)).length, url = (p: Piece) => `/pieces/${p.id}${inst ? `?inst=${inst}` : ""}`, others = (p: Piece) => (inst ? "" : playedBy(p).filter((k) => k !== "haegum").map(names.name).join(", "));
  const tags = useMemo(() => { const m = new Map<string, number>(); for (const s of all) for (const t of new Set([...s.piece.tags, s.piece.genre].filter(Boolean))) m.set(t, (m.get(t) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 40); }, [all]);
  const base = useMemo(() => all.filter((s) => (views.find((v) => v[0] === view)?.[2](s) ?? true) && (!tag || s.piece.genre === tag || s.piece.tags.includes(tag))), [all, view, tag]);
  const r = useMemo(() => { const f = find(base, q), k = sorts[order.replace("-", "")]?.[1]; return { conds: f.conds, list: k ? [...f.list].sort((a, b) => (order[0] === "-" ? -1 : 1) * k(a, b)) : view === "recent" ? [...f.list].sort((a, b) => at(b.piece) - at(a.piece)) : f.list }; }, [base, q, order, view]);
  const fav = async (p: Piece) => { setFailed(""); set(setPiece(data!, p.id, { favorite: !p.favorite })); try { await api("PATCH", `/pieces/${p.id}`, { favorite: !p.favorite }); } catch (e) { setFailed((e as Error).message); reload(); } };
  const search = <input className="field" type="search" placeholder={phone ? "제목이나 조건으로 찾기" : "제목, 가수, 태그, 또는 “쉬운 3/4박자 60마디 이하”"} aria-label="곡 찾기" value={q} onChange={(e) => put("q", e.target.value)} />;
  const read = r.conds.length > 0 && <p className="text-sm text-muted" role="status">조건: {r.conds.map((c) => c.label).join(", ")}{!facts.data?.length && ". 연주용 악보가 있는 곡에서만 찾습니다"}</p>;
  const empty = data && !r.list.length && <div className="p-10 text-center text-muted"><p>{q || view !== "all" || tag ? "조건에 맞는 곡이 없습니다." : "아직 등록한 악보가 없습니다."}</p>{!data.length && <Link className="btn btn-primary mt-4" to="/import">악보 등록하기</Link>}</div>;
  const bad = (error || failed) && <div className="p-3"><Failed message={error || failed} retry={reload} /></div>;
  const shelf = !!books.data?.length && books.data.map((b) => [b.id, b.name] as const);

  if (phone) return (
    <Page title="악보" actions={<><Link className="iconbtn" aria-label="종이 악보 촬영" to="/capture"><Icon name="camera" /></Link><Link className="iconbtn" aria-label="파일로 등록" to="/scores/new"><Icon name="plus" /></Link></>}>
      {search}
      <div className="strip -mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4" role="group" aria-label="악기">{["", ...kinds].map((k) => <button key={k} className="chip chip-small flex-none" aria-pressed={inst === k} onClick={() => put("inst", k)}>{k ? names.name(k) : "모든 악기"} <span className="font-medium opacity-70">{k ? count(k) : whole.length}</span></button>)}</div>
      <div className="strip -mx-4 mt-1.5 flex gap-1.5 overflow-x-auto px-4 pb-1" role="group" aria-label="보기">{views.map(([k, name, f]) => { const n = all.filter(f).length; return (n > 0 || k === view || ["all", "mine"].includes(k)) && <button key={k} className="chip chip-small flex-none" aria-pressed={view === k} onClick={() => put("view", k === "all" ? "" : k)}>{name} <span className="font-medium opacity-70">{n}</span></button>; })}</div>
      <div className="mt-2">{read}</div>{bad}{!data && !error && <Loading />}
      <ul className="mt-2 border-t border-line">{r.list.map((s) => { const p = s.piece, st = statusOf(p); return (
        <li key={p.id} className="flex items-center gap-2 border-b border-line">
          <Link className="min-w-0 flex-1 py-3" to={url(p)}><span className="flex items-center gap-1.5">{p.favorite && <span className="text-star" aria-label="즐겨찾기">★</span>}<span className="song truncate text-[17px]">{p.title}</span>{st && st[0] !== "연주 가능" && <span className={st[1]}>{st[0]}</span>}</span><span className="block truncate text-sm text-muted">{[others(p) && playedBy(p).map(names.name).join(", "), p.practicing && "연습 중", p.composer, s.main && `${s.main.analysis.measures}마디`, s.hard?.name, p.genre].filter(Boolean).join(", ") || (p.shared ? "교재" : "내 악보")}</span></Link>
          {p.state.last && <Link className="iconbtn size-12 text-blue-dark" aria-label={`${p.title} 이어서 연습`} to={lastUrl(p)}><Icon name="play" size={24} /></Link>}
        </li>); })}</ul>
      {empty}
      {shelf && <section className="mt-8"><h2 className="mb-1 text-lg">교재 전체 보기</h2><ul className="border-t border-line">{shelf.map(([id, n]) => <li key={id} className="border-b border-line"><Link className="flex min-h-12 items-center" to={`/scores/book-${id}`}>{n}</Link></li>)}</ul></section>}
    </Page>
  );

  const sel = r.list.find((s) => s.piece.id === cur) ?? r.list[0];
  const head = (k: string, cls = "") => <th key={k} className={cls} aria-sort={order === k ? "ascending" : order === `-${k}` ? "descending" : undefined}><button onClick={() => put("sort", order === k ? `-${k}` : order === `-${k}` ? "" : k)}>{sorts[k][0]}{order === k ? " ↑" : order === `-${k}` ? " ↓" : ""}</button></th>;
  return (
    <div className="contents library"><Desk title="악보실" sub={data && `${r.list.length}곡`} tools={<><div className="w-90 max-w-[40vw]">{search}</div><Link className="btn" to="/setlists">공연 순서</Link><Link className="btn" to="/scores/new">한 곡 추가</Link><Link className="btn btn-primary" to="/import"><Icon name="import" size={16} />악보 등록</Link></>}
      left={<div className="tree"><h2 className="!mt-0">악기</h2><div role="group" aria-label="악기">{["", ...kinds].map((k) => <button key={k} aria-pressed={inst === k} onClick={() => put("inst", k)}><span>{k ? names.name(k) : "모든 악기"}</span><small>{k ? count(k) : whole.length}</small></button>)}</div><h2>보기</h2>{views.map(([k, name, f]) => { const n = all.filter(f).length; return (n > 0 || k === view || ["all", "mine"].includes(k)) && <button key={k} aria-pressed={view === k} onClick={() => put("view", k === "all" ? "" : k)}><span>{name}</span><small>{n}</small></button>; })}
        {tags.length > 0 && <><h2>분류와 태그</h2>{tags.map(([t, n]) => <button key={t} aria-pressed={tag === t} onClick={() => put("tag", tag === t ? "" : t)}><span className="truncate">{t}</span><small>{n}</small></button>)}</>}
        {shelf && <><h2>교재 전체 보기</h2>{shelf.map(([id, n]) => <button key={id} onClick={() => nav(`/scores/book-${id}`)}><span className="truncate">{n}</span></button>)}</>}</div>}
      right={sel ? <Side key={sel.piece.id + inst} s={sel} to={url(sel.piece)} /> : <p className="p-6 text-sm text-muted">곡을 고르면 악보와 정보를 보여 줍니다.</p>}>
      {bad}{read && <div className="border-b border-line px-3 py-1.5">{read}</div>}{!data && !error && <div className="p-4"><Loading /></div>}
      {r.list.length > 0 && <table className="rows" onKeyDown={(e) => { const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0; if (d) { e.preventDefault(); const i = r.list.indexOf(sel!) + d; if (r.list[i]) { put("at", r.list[i].piece.id); (e.currentTarget.querySelectorAll<HTMLElement>(".song")[i])?.focus(); } } }}>
        <thead><tr><th className="w-9"><span className="sr-only">즐겨찾기</span></th>{head("title")}{head("composer")}{head("key")}{head("range")}{head("len", "num")}{head("hard")}{head("last")}</tr></thead>
        <tbody>{r.list.map((s) => { const p = s.piece, st = statusOf(p), ml = melody(s); return (
          <tr key={p.id} aria-selected={sel === s} onClick={() => put("at", p.id)} onDoubleClick={() => nav(url(p))}>
            <td className="pr-0"><Star on={p.favorite} onClick={() => void fav(p)} /></td>
            <td><span className="flex min-w-0 items-center gap-1.5"><Link className="song truncate text-[15px] hover:text-blue-dark" to={url(p)} onClick={(e) => { if (!e.metaKey && !e.ctrlKey && sel !== s) { e.preventDefault(); } }}>{p.title}</Link>{others(p) && <span className="badge">{others(p)}</span>}{st && st[0] !== "연주 가능" && <span className={st[1]}>{st[0]}</span>}</span></td>
            <td className="max-w-32 truncate text-muted">{p.composer}</td><td className="whitespace-nowrap">{s.main?.analysis.keys[0]?.text}</td><td className="whitespace-nowrap tabular-nums">{ml && ml.high > 0 && `${midiText(ml.low)}~${midiText(ml.high)}`}</td><td className="num">{s.main?.analysis.measures}</td><td>{s.hard?.name || p.level}</td><td className="whitespace-nowrap text-muted">{at(p) ? when(at(p)) : ""}</td>
          </tr>); })}</tbody></table>}
      {empty}
    </Desk></div>
  );
}

/** 고른 곡. 첫머리 악보와 분석한 값을 보고 바로 열 수 있다 */
function Side({ s, to }: { s: Song; to: string }) {
  const p = s.piece, a = s.main?.analysis, m = melody(s), tonic = a?.tonic;
  return (
    <div>
      <section className="pane-sec"><h2 className="song text-xl leading-snug" style={{ fontSize: 21 }}>{p.title}</h2><p className="text-sm text-muted">{[p.composer, p.genre, p.jangdan].filter(Boolean).join(", ") || (p.shared ? "교재 곡" : "내 악보")}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">{p.state.last && (!s.main || p.state.last.score_id === s.main.score_id || !p.state.last.score_id) ? <Link className="btn btn-primary" to={lastUrl(p)}><Icon name="play" size={16} />이어서 연습</Link> : s.main && <Link className="btn btn-primary" to={`/practice/${s.main.score_id}`}><Icon name="play" size={16} />연습하기</Link>}<Link className="btn" to={to}>곡 열기</Link>{s.main && <Link className="btn" to={`/stand/${s.main.score_id}`}>보면대</Link>}</div></section>
      {s.main && a ? <>
        <section className="pane-sec"><Excerpt version={s.main.version_id} part={a.melody} measure={0} span={3} className="h-56" /></section>
        <section className="pane-sec"><h3>악보 정보</h3><dl className="props">
          <dt>조</dt><dd>{a.keys[0]?.text || "조표 없음"}{a.keys.length > 1 && ` 외 ${a.keys.length - 1}번 바뀜`}{tonic && <span className="text-muted"> 으뜸음 {tonic.name} (추정)</span>}</dd>
          <dt>박자</dt><dd>{a.meters.map((x) => x.text).slice(0, 3).join(", ")}</dd><dt>길이</dt><dd>{a.measures}마디{a.seconds > 0 && `, 약 ${mins(a.seconds)}`}</dd>
          {m && m.high > 0 && <><dt>가락 음역</dt><dd>{midiText(m.low)}~{midiText(m.high)}</dd></>}<dt>성부</dt><dd>{a.parts.filter((x) => !x.hidden).map((x) => x.name || "이름 없음").join(", ")}</dd>{a.chords > 0 && <><dt>코드</dt><dd>{a.chords}개</dd></>}
        </dl></section>
        {s.hard?.name && <section className="pane-sec"><h3>난이도: {s.hard.name}</h3><ul className="grid gap-1 text-sm text-muted">{s.hard.why.map((w) => <li key={w}>{w}</li>)}</ul><p className="mt-1.5 text-xs text-muted">악보에서 센 값으로 낸 추정입니다.</p></section>}
        <section className="pane-sec"><h3>{s.main.instrument === "haegum" ? "운지와 편곡" : "편곡"}</h3><div className="grid gap-1.5 text-sm">{s.facts.some((f) => f.unknown_lines > 0) && <Link className="text-warn underline" to={`/dictionary?tab=symbols&v=${s.main.version_id}`}>뜻을 확인하지 않은 기호 줄이 있습니다</Link>}{s.main.instrument === "haegum" && <p>{s.main.marked ? `내 운지 ${s.main.marked}개` : "정한 운지가 없습니다"}</p>}<div className="flex flex-wrap gap-1.5">{s.main.instrument === "haegum" && <Link className="btn btn-small" to={`/practice/${s.main.score_id}?tab=finger`}>운지 추천</Link>}<Link className="btn btn-small" to={`/arrange?piece=${p.id}`}>편곡과 교정</Link></div>{s.facts.filter((f) => f.arranged && f !== s.main).map((f) => <Link key={f.score_id} className="underline" to={`/practice/${f.score_id}`}>{f.title}</Link>)}</div></section>
      </> : <section className="pane-sec text-sm text-muted">{p.converting ? "연주용으로 바꾸는 중입니다." : p.score_count ? "아직 음표로 바꾸지 않아 악보 정보를 낼 수 없습니다. 곡을 열어 변환할 수 있습니다." : "등록한 악보가 없습니다."}</section>}
      {p.goal && <section className="pane-sec"><h3>다음 목표</h3><p className="text-sm">{p.goal}</p></section>}
    </div>
  );
}
