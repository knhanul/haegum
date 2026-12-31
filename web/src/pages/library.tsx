import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Failed, Icon, Loading, Page, Star } from "../components/ui";
import { api, useGet } from "../lib/api";
import { usePhone } from "../lib/phone";
import { plain } from "../lib/format";
import { lastUrl } from "../practice/last";
import type { AdminFile, Piece } from "../lib/types";

export function setPiece(list: Piece[], id: string, p: Partial<Piece>) { return list.map((x) => (x.id === id ? { ...x, ...p } : x)); }
const views: [string, string, (p: Piece) => boolean][] = [
  ["all", "전체", () => true], ["recent", "최근", (p) => !!(p.practiced_at ?? p.state.last?.at)], ["practicing", "연습 중", (p) => p.practicing], ["favorite", "즐겨찾기", (p) => p.favorite],
  ["shared", "교재", (p) => p.shared], ["mine", "내 악보", (p) => !p.shared], ["ready", "연주 가능", (p) => p.playable > p.unreviewed || p.jeonggan_count > 0], ["review", "검토 필요", (p) => p.unreviewed > 0], ["convert", "변환 필요", (p) => p.score_count > 0 && !p.playable && !p.jeonggan_count],
];
export const statusOf = (p: Piece): [string, string] | null => (p.converting ? ["변환 중", "badge"] : p.unreviewed ? ["검토 필요", "badge badge-warn"] : p.playable || p.jeonggan_count ? ["연주 가능", "badge badge-good"] : null);
export const notationName: Record<string, string> = { staff: "오선보", jeonggan: "정간보" };

export function Library() {
  const phone = usePhone();
  const { data, error, reload, set } = useGet<Piece[]>("/pieces");
  const books = useGet<AdminFile[]>("/admin/storage/files?kind=document");
  const [params, setParams] = useSearchParams();
  const view = params.get("view") ?? "all", q = params.get("q") ?? "";
  const [more, setMore] = useState(false), [failed, setFailed] = useState("");
  const put = (k: string, v: string) => setParams((p) => { if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const pickers = [["notation", "악보 형식", (p: Piece) => p.notations.split(",").filter(Boolean).map((x) => notationName[x] ?? x)], ["genre", "장르", (p: Piece) => [p.genre].filter(Boolean)], ["level", "난이도", (p: Piece) => [p.level].filter(Boolean)], ["jangdan", "장단", (p: Piece) => [...new Set([p.jangdan, ...p.section_jang.split(",")].flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean))]], ["tag", "태그", (p: Piece) => p.tags]] as const;
  const shown = useMemo(() => {
    const needle = plain(q), list = (data ?? []).filter((p) => (!needle || plain([p.title, p.composer, p.genre, p.form, p.jangdan, ...p.tags].join(" ")).includes(needle)) && (views.find((v) => v[0] === view)?.[2](p) ?? true) && pickers.every(([k, , f]) => !params.get(k) || f(p).includes(params.get(k)!)));
    const at = (p: Piece) => Math.max(p.practiced_at ?? 0, p.state.last?.at ?? 0);
    return view === "recent" ? list.sort((a, b) => at(b) - at(a)) : list;
  }, [data, q, view, params]);
  const fav = async (p: Piece) => { setFailed(""); set(setPiece(data!, p.id, { favorite: !p.favorite })); try { await api("PATCH", `/pieces/${p.id}`, { favorite: !p.favorite }); } catch (e) { setFailed((e as Error).message); reload(); } };
  const used = pickers.filter(([k]) => params.get(k)).length;
  return (
    <Page title="악보실" actions={phone ? <Link className="btn btn-small btn-primary" to="/scores/new"><Icon name="plus" size={18} />등록</Link> : <Link className="btn btn-primary" to="/scores/new">악보 등록</Link>}>
      <input className="field" type="search" placeholder="곡명, 작곡가, 태그로 찾기" aria-label="곡 찾기" value={q} onChange={(e) => put("q", e.target.value)} />
      <div className="strip mt-3 flex gap-2 overflow-x-auto pb-1 phone:-mx-4 phone:px-4" role="group" aria-label="보기">
        {views.map(([k, name, f]) => { const n = data?.filter(f).length ?? 0; return (n > 0 || k === view || ["all", "mine"].includes(k)) && <button key={k} className="chip flex-none" aria-pressed={view === k} onClick={() => put("view", k === "all" ? "" : k)}>{name} <span className="font-medium opacity-70">{n}</span></button>; })}
        <button className="btn btn-small flex-none" aria-expanded={more} onClick={() => setMore(!more)}>자세히{used ? ` ${used}` : ""}</button>
      </div>
      {more && <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">{pickers.map(([k, name, f]) => { const opts = [...new Set((data ?? []).flatMap(f))].sort(); return <select key={k} className="field field-small" aria-label={name} value={params.get(k) ?? ""} onChange={(e) => put(k, e.target.value)}><option value="">{name} 모두</option>{opts.map((o) => <option key={o}>{o}</option>)}</select>; })}</div>}
      {(error || failed) && <div className="mt-4"><Failed message={error || failed} retry={reload} /></div>}
      {!data && !error && <div className="mt-4"><Loading /></div>}
      {data && (
        <ul className="mt-4 border-t border-line">
          {shown.map((p) => { const st = statusOf(p); return phone ? (
            <li key={p.id} className="flex items-center gap-2 border-b border-line">
              <Link className="min-w-0 flex-1 py-3.5" to={`/pieces/${p.id}`}>
                <span className="flex items-center gap-1.5">{p.favorite && <span className="text-[#f59f00]" aria-label="즐겨찾기">★</span>}<span className="truncate text-[17px] font-semibold">{p.title}</span>{st && st[0] !== "연주 가능" && <span className={st[1]}>{st[0]}</span>}</span>
                <span className="block truncate text-sm text-muted">{[p.practicing && "연습 중", p.composer, p.genre, p.notations.split(",").map((x) => notationName[x]).filter(Boolean).join("·"), p.lesson_count && `강의 ${p.lesson_count}개`, !p.shared && "내 악보"].filter(Boolean).join(" · ")}</span>
              </Link>
              {p.state.last && <Link className="grid size-12 flex-none place-items-center rounded-full bg-blue-soft text-blue-dark" aria-label={`${p.title} 이어서 연습`} to={lastUrl(p)}><Icon name="play" size={22} /></Link>}
            </li>) : (
            <li key={p.id} className="flex items-center gap-1 border-b border-line">
              <Star on={p.favorite} onClick={() => void fav(p)} />
              <Link className="min-w-0 flex-1 rounded-xl py-3 hover:bg-tint" to={`/pieces/${p.id}`}>
                <span className="flex flex-wrap items-center gap-x-2"><span className="text-lg font-semibold">{p.title}</span>{st && <span className={st[1]}>{st[0]}</span>}{p.practicing && <span className="badge">연습 중</span>}</span>
                <span className="text-sm text-muted">{[p.composer, p.genre, p.notations.split(",").map((x) => notationName[x]).filter(Boolean).join("·"), p.level && `난이도 ${p.level}`, p.score_count && `악보 ${p.score_count}개`, p.lesson_count && `강의 ${p.lesson_count}개`, !p.shared && "내 악보"].filter(Boolean).join(" · ")}</span>
              </Link>
            </li>); })}
        </ul>
      )}
      {data && !shown.length && <div className="py-10 text-center text-muted"><p>{q || view !== "all" || used ? "조건에 맞는 곡이 없습니다." : "아직 등록한 악보가 없습니다."}</p>{!data.length && <Link className="btn mt-4" to="/scores/new">첫 악보 등록하기</Link>}</div>}
      {!!books.data?.length && (
        <section className="mt-10"><h2 className="mb-2 text-xl">교재 전체 보기</h2><ul className="flex flex-wrap gap-2">{books.data.map((b) => <li key={b.id}><Link className="btn" to={`/scores/book-${b.id}`}>{b.name}</Link></li>)}</ul></section>
      )}
    </Page>
  );
}
