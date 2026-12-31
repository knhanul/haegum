import { useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Desk, Failed, Icon, Loading, Page } from "../components/ui";
import { useGet } from "../lib/api";
import { usePhone } from "../lib/phone";
import { usePrefs } from "../lib/prefs";
import { midiText, type Facts } from "../lib/shop";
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
  const songs = useMemo(() => once((data ?? []).filter((f) => !f.instrument)).flatMap((f): Row[] => { const m = f.analysis.parts[f.analysis.melody]; return m && m.high > 0 ? [{ f, low: m.low, high: m.high, fit: fit(m.low, m.high, p), made: (data ?? []).filter((x) => x.piece_id === f.piece_id && x.instrument === p.id) }] : []; }), [data, p]), rows = songs.filter((r) => r.f.title.toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => Number(!!b.made.length) - Number(!!a.made.length) || a.fit.out - b.fit.out || Number(b.fit.easy) - Number(a.fit.easy) || a.f.title.localeCompare(b.f.title, "ko"));
  const go = (r: Row) => `/arrange/${r.f.score_id}?to=${p.id}`, search = <input className="field" type="search" placeholder="곡 이름" aria-label="곡 찾기" value={find} onChange={(e) => put("q", e.target.value)} />;
  const state = error ? <Failed message={error} retry={reload} /> : !data ? <Loading /> : !songs.length ? <p className="py-8 text-muted">음표로 바꾼 악보가 있어야 편곡할 수 있습니다. <Link className="font-semibold text-blue-dark underline" to="/import">악보 등록하기</Link></p> : !rows.length ? <p className="py-8 text-muted">찾는 곡이 없습니다.</p> : null;
  const families = (Object.keys(familyNames) as Family[]).map((f) => ({ f, items: list.filter((x) => x.family === f) })).filter((x) => x.items.length);
  if (phone) return <Page title="편곡" back="/scores"><div className="grid gap-3">
    <select className="field" aria-label="악기" value={p.id} onChange={(e) => put("to", e.target.value)}>{families.map(({ f, items }) => <optgroup key={f} label={familyNames[f]}>{items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</select>
    {songs.length > 8 && search}{state}
    <ul>{rows.map((r) => { const v = verdict(r); return <li key={r.f.score_id} className="border-b border-line"><Link className="flex min-h-[68px] items-center gap-3 active:bg-tint" to={go(r)}><span className="min-w-0 flex-1"><b className="song block truncate text-lg">{r.f.title}</b><span className="text-sm text-muted">{r.made.length ? `${p.name}판 ${r.made.length}개 있음` : octave[r.fit.shift]}</span></span><span className={`badge ${v.tone}`}>{v.word}</span><span className="text-muted"><Icon name="right" size={18} /></span></Link></li>; })}</ul>
  </div></Page>;
  return <Desk title={`${p.name} 편곡`} sub={data && `${rows.length}곡`} tools={<div className="w-72">{search}</div>}
    left={<div className="tree">{families.map(({ f, items }) => <div key={f}><h2>{familyNames[f]}</h2>{items.map((x) => <button key={x.id} aria-pressed={x.id === p.id} onClick={() => put("to", x.id)}><span>{x.name}</span><small>{midiText(x.low)}~{midiText(x.high)}</small></button>)}</div>)}</div>}>
    {state ? <div className="p-6">{state}</div> : <table className="rows"><thead><tr><th>곡</th><th>가락 음역</th><th>{p.name} 자리</th><th>맞는 정도</th><th>만든 악보</th><th className="w-28"><span className="sr-only">편곡</span></th></tr></thead><tbody>{rows.map((r) => { const v = verdict(r); return <tr key={r.f.score_id} onDoubleClick={() => nav(go(r))}><td><Link className="song text-[15px] hover:text-blue-dark" to={go(r)}>{r.f.title}</Link></td><td className="whitespace-nowrap tabular-nums">{midiText(r.low)}~{midiText(r.high)}</td><td className="whitespace-nowrap">{octave[r.fit.shift]}</td><td><span className={`badge ${v.tone}`}>{v.word}</span></td><td>{r.made.map((m) => <span key={m.score_id} className="mr-3 inline-flex items-center gap-1.5"><Link className="underline" to={`/practice/${m.score_id}`}>{m.title}</Link><Link className="btn btn-small" aria-label={`${m.title} 편곡 고치기`} to={`/arrange/${m.score_id}/again`}>고치기</Link></span>)}</td><td><Link className="btn btn-small" to={go(r)}>편곡하기</Link></td></tr>; })}</tbody></table>}
  </Desk>;
}
