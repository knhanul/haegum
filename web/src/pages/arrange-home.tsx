import { useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { PieceWork } from "../components/piece-work";
import { Chips, Desk, Failed, Icon, Loading, Page } from "../components/ui";
import { useGet } from "../lib/api";
import { usePhone } from "../lib/phone";
import { setPrefs, usePrefs } from "../lib/prefs";
import { midiText, type Facts } from "../lib/shop";
import { gradeNames, gradeTips, isGrade, type Grade } from "../music/easy";
import { allProfiles, familyNames, fit, type Family, type Profile } from "../music/arrange";

const octave: Record<number, string> = { 0: "원래 높이", [-12]: "한 옥타브 아래", 12: "한 옥타브 위", [-24]: "두 옥타브 아래", 24: "두 옥타브 위" };
interface Row { f: Facts; low: number; high: number; fit: ReturnType<typeof fit>; made: Facts[] }
const verdict = (r: Row) => (r.fit.out ? { word: `${r.fit.out}반음 벗어남`, tone: "badge-warn" } : r.fit.easy ? { word: "처음 배울 때도 맞음", tone: "badge-good" } : { word: "음역에 맞음", tone: "" });

/** 같은 곡을 MSCZ 와 MusicXML 두 파일로 넣었으면 한 번만 보인다. 마디 수나 음역이 다르면 다른 판으로 본다 */
const once = (l: Facts[]) => { const seen = new Set<string>(); return l.filter((f) => { const m = f.analysis.parts[f.analysis.melody], k = [f.piece_id, f.analysis.measures, m?.low, m?.high, m?.notes].join(); return !seen.has(k) && seen.add(k); }); };

/** 악기를 먼저 고르고, 그 악기에 맞는 곡을 고른다. 음역이 맞는지는 옥타브만 옮겨 본 결과다 */
export default function ArrangeHome() {
  const phone = usePhone(), nav = useNavigate(), pf = usePrefs(), [q, setQ] = useSearchParams(), { data, error, reload } = useGet<Facts[]>("/facts"), list = useMemo(() => allProfiles((pf.profiles ?? {}) as Record<string, Partial<Profile>>), [pf.profiles]), p = list.find((x) => x.id === q.get("to")) ?? list.find((x) => x.id === "cello")!, find = q.get("q") ?? "";
  const put = (k: string, v: string) => setQ((s) => { if (v) s.set(k, v); else s.delete(k); return s; }, { replace: true });
  const piece = q.get("piece") ?? "";
  const songs = useMemo(() => once((data ?? []).filter((f) => !f.arranged)).flatMap((f): Row[] => { const m = f.analysis.parts[f.analysis.melody]; return m && m.high > 0 ? [{ f, low: m.low, high: m.high, fit: fit(m.low, m.high, p), made: (data ?? []).filter((x) => x.piece_id === f.piece_id && x.arranged && x.instrument === p.id) }] : []; }), [data, p]), rows = songs.filter((r) => r.f.title.toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => Number(!!b.made.length) - Number(!!a.made.length) || a.fit.out - b.fit.out || Number(b.fit.easy) - Number(a.fit.easy) || a.f.title.localeCompare(b.f.title, "ko"));
  const grade: Grade = isGrade(pf.grade) ? pf.grade : "first", go = (r: Row) => `/arrange/${r.f.score_id}?to=${p.id}`, easy = (r: Row) => `${go(r)}&easy=${grade}`, search = <input className="field" type="search" placeholder="곡 이름" aria-label="곡 찾기" value={find} onChange={(e) => put("q", e.target.value)} />;
  const state = error ? <Failed message={error} retry={reload} /> : !data ? <Loading /> : !songs.length ? <p className="py-8 text-muted">음표로 바꾼 악보가 있어야 편곡할 수 있습니다. <Link className="font-semibold text-blue-dark underline" to="/import">악보 등록하기</Link></p> : !rows.length ? <p className="py-8 text-muted">찾는 곡이 없습니다.</p> : null;
  const levels = <Chips label="수준" options={(Object.keys(gradeNames) as Grade[]).map((g) => [g, gradeNames[g]] as const)} value={grade} onChange={(g) => setPrefs({ grade: g })} />;
  const families = (Object.keys(familyNames) as Family[]).map((f) => ({ f, items: list.filter((x) => x.family === f) })).filter((x) => x.items.length);
  const instrument = <select className="field" aria-label="악기" value={p.id} onChange={(e) => put("to", e.target.value)}>{families.map(({ f, items }) => <optgroup key={f} label={familyNames[f]}>{items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</select>;
  const work = piece && <PieceWork key={piece} id={piece} p={p} easy={grade} />;
  if (phone && work) return <Page title="편곡" back={`/pieces/${piece}`}><div className="mb-5 grid gap-3">{instrument}{levels}</div>{work}</Page>;
  if (phone) return <Page title="편곡" back="/scores"><div className="grid gap-3">
    {instrument}
    {levels}<p className="text-sm text-muted">{gradeTips[grade]}. 곡을 고르면 이 수준에 맞춘 편곡과 바꾼 이유를 보여 줍니다.</p>
    {songs.length > 8 && search}{state}
    <ul>{rows.map((r) => { const v = verdict(r); return <li key={r.f.score_id} className="border-b border-line"><Link className="flex min-h-[68px] items-center gap-3 active:bg-tint" to={easy(r)}><span className="min-w-0 flex-1"><b className="song block truncate text-lg">{r.f.title}</b><span className="text-sm text-muted">{r.made.length ? `${p.name}판 ${r.made.length}개 있음` : octave[r.fit.shift]}</span></span><span className={`badge ${v.tone}`}>{v.word}</span><span className="text-muted"><Icon name="right" size={18} /></span></Link></li>; })}</ul>
  </div></Page>;
  return <Desk title={`${p.name} 편곡`} sub={work ? undefined : data && `${rows.length}곡`} tools={<>{levels}{!work && <div className="w-60">{search}</div>}</>}
    left={<div className="tree">{families.map(({ f, items }) => <div key={f}><h2>{familyNames[f]}</h2>{items.map((x) => <button key={x.id} aria-pressed={x.id === p.id} onClick={() => put("to", x.id)}><span>{x.name}</span><small>{midiText(x.low)}~{midiText(x.high)}</small></button>)}</div>)}</div>}>
    {work ? <div className="p-6">{work}</div> : state ? <div className="p-6">{state}</div> : <table className="rows"><thead><tr><th>곡</th><th>가락 음역</th><th>{p.name} 자리</th><th>맞는 정도</th><th>만든 악보</th><th className="w-60"><span className="sr-only">편곡</span></th></tr></thead><tbody>{rows.map((r) => { const v = verdict(r); return <tr key={r.f.score_id} onDoubleClick={() => nav(easy(r))}><td><Link className="song text-[15px] hover:text-blue-dark" to={easy(r)}>{r.f.title}</Link></td><td className="whitespace-nowrap tabular-nums">{midiText(r.low)}~{midiText(r.high)}</td><td className="whitespace-nowrap">{octave[r.fit.shift]}</td><td><span className={`badge ${v.tone}`}>{v.word}</span></td><td>{r.made.map((m) => <span key={m.score_id} className="mr-3 inline-flex items-center gap-1.5"><Link className="underline" to={`/practice/${m.score_id}`}>{m.title}</Link><Link className="btn btn-small" aria-label={`${m.title} 편곡 고치기`} to={`/arrange/${m.score_id}/again`}>고치기</Link></span>)}</td><td><span className="flex gap-1.5"><Link className="btn btn-small btn-primary" to={easy(r)}>쉬운 편곡</Link><Link className="btn btn-small" to={go(r)}>직접 편곡</Link><Link className="btn btn-small" aria-label={`${r.f.title} 교정과 정간보`} to={`/arrange?piece=${r.f.piece_id}&to=${p.id}`}>더 보기</Link></span></td></tr>; })}</tbody></table>}
  </Desk>;
}
