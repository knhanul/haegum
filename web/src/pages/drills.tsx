import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { leaveStage, now, takeStage, wake } from "../audio/engine";
import { loadPiano, piano } from "../audio/sounds";
import { cachedXml, Excerpt } from "../components/excerpt";
import { Sheet } from "../components/sheet";
import { Failed, Icon, Loading, Page } from "../components/ui";
import { useGet } from "../lib/api";
import { prefs, setPrefs, usePrefs } from "../lib/prefs";
import type { Facts } from "../lib/shop";
import { blankQuestion, drillNames, leapQuestion, memoryQuestion, readQuestion, rhythmQuestion, shuffle, type Kind, type Question } from "../music/drill";
import { melodyFirst, partOnly } from "../music/arrange";
import { readScore } from "../music/model";
import { solfege } from "../music/names";
import { useLog } from "../practice/log";

const own: Kind[] = ["blank", "leap", "memory"];
const about: Record<Kind, string> = { read: "높은음자리표의 음 이름을 바로 읽습니다", clef: "첼로 악보에 쓰는 낮은음자리표와 가온음자리표를 읽습니다", rhythm: "들은 리듬을 악보에서 찾습니다", blank: "내 악보에서 가린 음을 맞힙니다", leap: "내 악보에서 멀리 뛰는 두 음의 사이를 읽습니다", memory: "내 악보 두 마디를 외워서 켭니다" };
export default function DrillsPage() {
  const [params, setParams] = useSearchParams(), kind = (Object.keys(drillNames).includes(params.get("kind") ?? "") ? params.get("kind") : "read") as Kind, only = params.get("score");
  const facts = useGet<Facts[]>("/facts"), pf = usePrefs(), [q, setQ] = useState<Question | null>(null), [err, setErr] = useState(""), [chosen, setChosen] = useState<number | null>(null), [hidden, setHidden] = useState(false), [run, setRun] = useState({ n: 0, ok: 0 });
  const tally = pf.drills?.[kind] ?? { right: 0, wrong: 0, miss: {} }, list = useMemo(() => (facts.data ?? []).filter((f) => !only || f.score_id === only), [facts.data, only]), ticket = useRef(0), key = useRef({});
  const next = useCallback(async () => {
    const t = ++ticket.current; setChosen(null); setHidden(false); setErr(""); setQ(null);
    try {
      const miss = prefs().drills?.[kind]?.miss ?? {};
      let r: Question | null = kind === "read" || kind === "clef" ? readQuestion(kind, miss) : kind === "rhythm" ? rhythmQuestion() : null;
      if (own.includes(kind)) for (const f of shuffle(list).slice(0, 6)) {
        const s = readScore(partOnly(melodyFirst(await cachedXml(f.version_id), f.analysis.melody), 0)), src = { version: f.version_id, score: f.score_id, title: f.title }, k = s.measures[0]?.fifths ?? 0;
        r = kind === "blank" ? blankQuestion(s, src, (m) => solfege(m, k)) : kind === "leap" ? leapQuestion(s, src) : memoryQuestion(s, src);
        if (r?.source) r.source.part = -1; // 원래 악보에서 이 음이 든 성부를 찾는다
        if (r) { if (r.source && !r.source.note) r.source.part = f.analysis.melody; break; }
      }
      if (t === ticket.current) { setQ(r); if (!r) setErr("문제로 낼 만한 마디가 없습니다."); }
    } catch (e) { if (t === ticket.current) setErr((e as Error).message); }
  }, [kind, list]);
  useEffect(() => { setRun({ n: 0, ok: 0 }); }, [kind]);
  useEffect(() => { if (!own.includes(kind) || list.length) void next(); else setQ(null); }, [next, kind, list.length]);
  const play = async (x = q) => { if (!x) return; const ctx = await wake(); await loadPiano(x.play.map((n) => n.midi)); const t = now() + 0.08, vs = x.play.map((n) => piano(n.midi, t + n.at, n.dur)); void ctx; takeStage(key.current, () => vs.forEach((v) => v.stop(now()))); };
  useEffect(() => { const k = key.current; return () => leaveStage(k); }, []);
  useEffect(() => { if (q?.kind === "rhythm" && run.n > 0) void play(q); }, [q]);
  useLog({ activity: "ear", mode: `drill-${kind}` }, run.n > 0);
  const answer = (i: number) => {
    if (!q || chosen !== null) return; const ok = i === q.answer; setChosen(i); setRun((v) => ({ n: v.n + 1, ok: v.ok + (ok ? 1 : 0) }));
    const miss = { ...tally.miss }, m = (miss[q.key] ?? 0) + (ok ? -1 : 1); if (m > 0) miss[q.key] = Math.min(m, 5); else delete miss[q.key];
    for (const k of Object.keys(miss).slice(0, -80)) delete miss[k];
    setPrefs({ drills: { ...pf.drills, [kind]: { right: tally.right + (ok ? 1 : 0), wrong: tally.wrong + (ok ? 0 : 1), miss } } });
    if (!ok || q.kind !== "rhythm") void play();
  };
  useEffect(() => { const f = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest?.("input, select, dialog")) return; const n = Number(e.key); if (n >= 1 && q && n <= q.options.length && chosen === null) answer(n - 1); else if (e.key === "Enter" && chosen !== null && !(e.target as HTMLElement).closest?.("button, a")) void next(); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); });
  const src = q?.source, mask = chosen === null ? src?.hide : undefined;
  return (
    <Page title="문제 풀기" back="/basics">
      <div className="strip flex gap-1 overflow-x-auto border-b border-line phone:-mx-4 phone:px-4" role="tablist" aria-label="문제 종류">{(Object.keys(drillNames) as Kind[]).map((k) => <button key={k} role="tab" className="tab flex-none" aria-selected={k === kind} onClick={() => setParams((p) => { p.set("kind", k); return p; }, { replace: true })}>{drillNames[k]}</button>)}</div>
      <div className="mx-auto mt-5 grid max-w-2xl gap-5">
        <div className="flex items-baseline justify-between gap-3 text-sm text-muted"><p>{about[kind]}</p><p className="flex-none tabular-nums" role="status">{run.n > 0 && `${run.n}문제 중 ${run.ok}개`}</p></div>
        {(err || facts.error) && <Failed message={err || facts.error} retry={() => void next()} />}
        {own.includes(kind) && facts.data && !list.length && <p className="py-8 text-center text-muted">연주할 수 있는 악보가 있어야 문제를 냅니다. <Link className="font-semibold text-blue-dark underline" to="/import">악보 등록하기</Link></p>}
        {!q && !err && (!own.includes(kind) || !facts.data || list.length > 0) && <Loading what="문제를 고르는 중입니다" />}
        {q && <section aria-label="문제" className="grid gap-5">
          <h2 className="text-center text-xl">{q.ask}</h2>
          {q.xml && <Snip xml={q.xml} />}
          {src && <div>{hidden ? <div className="grid h-52 place-items-center rounded-lg border border-dashed border-line text-muted">가렸습니다. 외운 대로 켜 보세요.</div> : <Excerpt key={`${src.version}${src.measure}${src.note}`} version={src.version} part={src.part} measure={src.measure} note={src.note} span={src.to !== undefined && !src.note ? 1 : src.to !== undefined && src.to > src.measure ? 1 : 0} mask={mask} className="h-52" />}</div>}
          <div className="flex flex-wrap justify-center gap-2"><button className="btn" onClick={() => void play()} disabled={kind === "blank" && chosen === null}><Icon name="play" size={18} />{kind === "blank" && chosen === null ? "답한 뒤 듣기" : "들어 보기"}</button>{kind === "memory" && <button className="btn" aria-pressed={hidden} onClick={() => setHidden(!hidden)}>{hidden ? "다시 보기" : "가리기"}</button>}</div>
          <div className={`grid gap-2 ${kind === "rhythm" ? "" : q.options.length > 4 ? "grid-cols-4 sm:grid-cols-7" : "grid-cols-2"}`} role="group" aria-label="답 고르기">{q.options.map((o, i) => <button key={i} className="answer" data-state={chosen === null ? undefined : i === q.answer ? "right" : i === chosen ? "wrong" : "rest"} aria-label={o.label} disabled={chosen !== null} onClick={() => answer(i)}>{o.xml ? <Snip xml={o.xml} small /> : o.label}</button>)}</div>
          <div className="flex min-h-14 flex-wrap items-center justify-center gap-3" aria-live="polite">{chosen !== null && <>{kind !== "memory" && <b className={chosen === q.answer ? "text-good" : "text-loop"}>{chosen === q.answer ? "맞았습니다" : `답은 ${q.options[q.answer].label}입니다`}</b>}<button className="btn btn-primary" autoFocus onClick={() => void next()}>다음 문제</button></>}</div>
          {src && <p className="text-center text-sm text-muted"><Link className="underline" to={`/practice/${src.score}?from=${src.measure}&to=${src.to ?? src.measure}`}>{src.title} {src.measure + 1}마디</Link>에서 낸 문제입니다.</p>}
        </section>}
        {tally.right + tally.wrong > 0 && <p className="text-center text-sm text-muted">지금까지 {tally.right + tally.wrong}문제를 풀어 {Math.round((tally.right * 100) / (tally.right + tally.wrong))}%를 맞혔습니다. 틀린 것은 더 자주 나옵니다.</p>}
      </div>
    </Page>
  );
}
function Snip({ xml, small }: { xml: string; small?: boolean }) { const score = useMemo(() => readScore(xml), [xml]); return <div className={`overflow-hidden rounded-lg bg-paper ${small ? "pointer-events-none h-24 w-full" : "mx-auto h-40 w-full max-w-xs border border-line"}`}><Sheet xml={xml} score={score} zoom={small ? 0.8 : 1.3} show={[]} marks={[]} hwang={63} follow={false} flow /></div>; }
