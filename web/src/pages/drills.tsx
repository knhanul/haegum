import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { leaveStage, now, takeStage, wake } from "../audio/engine";
import { loadPiano, piano } from "../audio/sounds";
import { cachedXml, Excerpt } from "../components/excerpt";
import { Engraving } from "../components/engraving";
import { Chips, Failed, Icon, Loading, Page } from "../components/ui";
import { useGet } from "../lib/api";
import { prefs, setPrefs, usePrefs } from "../lib/prefs";
import type { Facts } from "../lib/shop";
import { blankQuestion, drillNames, judgeTaps, leapQuestion, memoryQuestion, mineQuestion, readQuestion, rhythmQuestion, shuffle, tapQuestion, within, type Kind, type Question } from "../music/drill";
import { melodyFirst, partOnly } from "../music/arrange";
import { readScore } from "../music/model";
import { solfege } from "../music/names";
import { useLog } from "../practice/log";

const own: Kind[] = ["mine", "blank", "leap", "memory"];
const about: Record<Kind, string> = { read: "높은음자리표의 음 이름을 바로 읽습니다", clef: "첼로 악보에 쓰는 낮은음자리표와 가온음자리표를 읽습니다", mine: "고른 악보의 음을 계이름으로 읽습니다", rhythm: "들은 리듬을 악보에서 찾습니다", tap: "리듬을 듣고 단추나 스페이스 키로 똑같이 두드립니다", blank: "내 악보에서 가린 음을 맞힙니다", leap: "내 악보에서 멀리 뛰는 두 음의 사이를 읽습니다", memory: "내 악보 두 마디를 외워서 켭니다" };
export default function DrillsPage() {
  const [params, setParams] = useSearchParams(), kind = (Object.keys(drillNames).includes(params.get("kind") ?? "") ? params.get("kind") : "read") as Kind, only = params.get("score") ?? "", num = (k: string) => { const v = Number(params.get(k)); return params.get(k) !== null && Number.isInteger(v) && v >= 0 ? v : null; }, from = num("from"), to = num("to");
  const facts = useGet<Facts[]>("/facts"), pf = usePrefs(), [q, setQ] = useState<Question | null>(null), [err, setErr] = useState(""), [chosen, setChosen] = useState<number | null>(null), [hidden, setHidden] = useState(false), [run, setRun] = useState({ n: 0, ok: 0 }), [tapped, setTapped] = useState<ReturnType<typeof judgeTaps> | null>(null);
  const tally = pf.drills?.[kind] ?? { right: 0, wrong: 0, miss: {} }, list = useMemo(() => (facts.data ?? []).filter((f) => !only || f.score_id === only), [facts.data, only]), ticket = useRef(0), key = useRef({});
  const next = useCallback(async () => {
    const t = ++ticket.current; setChosen(null); setTapped(null); setHidden(false); setErr(""); setQ(null);
    try {
      const miss = prefs().drills?.[kind]?.miss ?? {}, fixed = !!prefs().fixedDo;
      let r: Question | null = kind === "read" || kind === "clef" ? readQuestion(kind, miss) : kind === "rhythm" ? rhythmQuestion() : kind === "tap" && !only ? tapQuestion() : null;
      if (own.includes(kind) || (kind === "tap" && only)) for (const f of shuffle(list).slice(0, 6)) {
        const whole = readScore(partOnly(melodyFirst(await cachedXml(f.version_id), f.analysis.melody), 0)), s = only && (from !== null || to !== null) ? within(whole, from ?? 0, to ?? whole.measures.length - 1) : whole, src = { version: f.version_id, score: f.score_id, title: f.title }, k = s.measures[0]?.fifths ?? 0, name = (m: number) => solfege(m, fixed ? 0 : k);
        r = kind === "mine" ? mineQuestion(s, src, name, miss) : kind === "tap" ? tapQuestion(s, src) : kind === "blank" ? blankQuestion(s, src, name) : kind === "leap" ? leapQuestion(s, src) : memoryQuestion(s, src);
        if (r?.source) r.source.part = -1; // 원래 악보에서 이 음이 든 성부를 찾는다
        if (r) { if (r.source && !r.source.note) r.source.part = f.analysis.melody; break; }
      }
      if (t === ticket.current) { setQ(r); if (!r) setErr(only ? "고른 구간에는 이 문제로 낼 만한 마디가 없습니다. 구간을 넓혀 보세요." : "문제로 낼 만한 마디가 없습니다."); }
    } catch (e) { if (t === ticket.current) setErr((e as Error).message); }
  }, [kind, list, only, from, to, pf.fixedDo]);
  useEffect(() => { setRun({ n: 0, ok: 0 }); }, [kind]);
  useEffect(() => { if (kind === "tap" && only ? list.length : !own.includes(kind) || list.length) void next(); else setQ(null); }, [next, kind, list.length]);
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
  const put = (o: Record<string, string>) => setParams((p) => { for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true }), picked = (facts.data ?? []).find((f) => f.score_id === only), last = Math.max(0, (picked?.analysis.measures ?? 1) - 1);
  const grade = (g: number[]) => { if (!q?.taps || chosen !== null) return; const v = judgeTaps(q.taps, g); setTapped(v); setChosen(v.ok ? 0 : 1); setRun((x) => ({ n: x.n + 1, ok: x.ok + (v.ok ? 1 : 0) })); setPrefs({ drills: { ...pf.drills, tap: { right: tally.right + (v.ok ? 1 : 0), wrong: tally.wrong + (v.ok ? 0 : 1), miss: {} } } }); };
  const src = q?.source, mask = chosen === null ? src?.hide : undefined;
  return (
    <Page title="악보 읽기 문제" back="/basics">
      <div className="strip flex gap-1 overflow-x-auto border-b border-line phone:-mx-4 phone:px-4" role="tablist" aria-label="문제 종류">{(Object.keys(drillNames) as Kind[]).map((k) => <button key={k} role="tab" className="tab flex-none" aria-selected={k === kind} onClick={() => setParams((p) => { p.set("kind", k); return p; }, { replace: true })}>{drillNames[k]}</button>)}</div>
      <div className="mx-auto mt-5 grid max-w-2xl gap-5">
        {kind !== "read" && kind !== "clef" && kind !== "rhythm" && <div className="flex flex-wrap items-center gap-2 text-sm">
          <select className="field w-auto max-w-56 flex-1" aria-label="문제를 낼 악보" value={only} onChange={(e) => put({ score: e.target.value, from: "", to: "" })}><option value="">{kind === "tap" ? "만든 리듬" : "내 악보 모두"}</option>{facts.data?.map((f) => <option key={f.score_id} value={f.score_id}>{f.title}</option>)}</select>
          {picked && <span className="flex items-center gap-1"><input className="field w-16 text-center" inputMode="numeric" aria-label="첫 마디" key={`f${from}`} defaultValue={(from ?? 0) + 1} onBlur={(e) => { const v = Math.min(last, Math.max(0, (parseInt(e.target.value) || 1) - 1)); put({ from: String(v), to: String(Math.max(v, to ?? last)) }); }} />부터<input className="field w-16 text-center" inputMode="numeric" aria-label="끝 마디" key={`t${to}`} defaultValue={(to ?? last) + 1} onBlur={(e) => { const v = Math.min(last, Math.max(0, (parseInt(e.target.value) || last + 1) - 1)); put({ to: String(v), from: String(Math.min(v, from ?? 0)) }); }} />마디</span>}
          {(kind === "mine" || kind === "blank") && <Chips label="도를 읽는 방법" options={[["move", "이동도"], ["fix", "고정도"]]} value={pf.fixedDo ? "fix" : "move"} onChange={(v) => setPrefs({ fixedDo: v === "fix" })} />}
        </div>}
        <div className="flex items-baseline justify-between gap-3 text-sm text-muted"><p>{about[kind]}</p><p className="flex-none tabular-nums" role="status">{run.n > 0 && `${run.n}문제 중 ${run.ok}개`}</p></div>
        {(err || facts.error) && <Failed message={err || facts.error} retry={() => void next()} />}
        {own.includes(kind) && facts.data && !list.length && <p className="py-8 text-center text-muted">연주할 수 있는 악보가 있어야 문제를 냅니다. <Link className="font-semibold text-blue-dark underline" to="/import">악보 등록하기</Link></p>}
        {!q && !err && (!own.includes(kind) || !facts.data || list.length > 0) && <Loading what="문제를 고르는 중입니다" />}
        {q && <section aria-label="문제" className="grid gap-5">
          <h2 className="text-center text-xl">{q.ask}</h2>
          {q.xml && <Snip xml={q.xml} />}
          {src && <div>{hidden ? <div className="grid h-52 place-items-center rounded-lg border border-dashed border-line text-muted">가렸습니다. 외운 대로 켜 보세요.</div> : <Excerpt key={`${src.version}${src.measure}${src.note}`} version={src.version} part={src.part} measure={src.measure} note={src.note} span={src.to !== undefined && !src.note ? 1 : src.to !== undefined && src.to > src.measure ? 1 : 0} mask={mask} className="h-52" />}</div>}
          <div className="flex flex-wrap justify-center gap-2"><button className="btn" onClick={() => void play()} disabled={(kind === "blank" || kind === "mine") && chosen === null}><Icon name="play" size={18} />{(kind === "blank" || kind === "mine") && chosen === null ? "답한 뒤 듣기" : "들어 보기"}</button>{kind === "memory" && <button className="btn" aria-pressed={hidden} onClick={() => setHidden(!hidden)}>{hidden ? "다시 보기" : "가리기"}</button>}</div>
          {q.taps && <TapPad key={q.key + run.n} want={q.taps} result={tapped} onDone={grade} />}
          <div className={`grid gap-2 ${kind === "rhythm" ? "" : q.options.length > 4 ? "grid-cols-4 sm:grid-cols-7" : "grid-cols-2"}`} role="group" aria-label="답 고르기">{q.options.map((o, i) => <button key={i} className="answer" data-state={chosen === null ? undefined : i === q.answer ? "right" : i === chosen ? "wrong" : "rest"} aria-label={o.label} disabled={chosen !== null} onClick={() => answer(i)}>{o.xml ? <Snip xml={o.xml} small /> : o.label}</button>)}</div>
          <div className="flex min-h-14 flex-wrap items-center justify-center gap-3" aria-live="polite">{chosen !== null && <>{kind === "tap" && tapped ? <b className={tapped.ok ? "text-good" : "text-loop"}>{tapped.ok ? "박이 맞았습니다" : tapWord(tapped)}</b> : kind !== "memory" && <b className={chosen === q.answer ? "text-good" : "text-loop"}>{chosen === q.answer ? "맞았습니다" : `답은 ${q.options[q.answer]?.label}입니다`}</b>}<button className="btn btn-primary" autoFocus onClick={() => void next()}>다음 문제</button></>}</div>
          {src && <p className="text-center text-sm text-muted"><Link className="underline" to={`/practice/${src.score}?from=${src.measure}&to=${src.to ?? src.measure}`}>{src.title} {src.measure + 1}마디</Link>에서 낸 문제입니다.</p>}
        </section>}
        {tally.right + tally.wrong > 0 && <p className="text-center text-sm text-muted">지금까지 {tally.right + tally.wrong}문제를 풀어 {Math.round((tally.right * 100) / (tally.right + tally.wrong))}%를 맞혔습니다. 틀린 것은 더 자주 나옵니다.</p>}
      </div>
    </Page>
  );
}
const tapWord = (v: ReturnType<typeof judgeTaps>) => { const lost = v.off.filter((x) => x === null).length, i = v.off.findIndex((x) => x !== null && Math.abs(x) > 0.07); return lost ? `${lost}개를 놓쳤습니다` : v.extra ? `${v.extra}번 더 두드렸습니다` : i >= 0 ? `${i + 1}번째 음이 ${v.off[i]! > 0 ? "늦었습니다" : "빨랐습니다"}` : "조금 어긋났습니다"; };
/** 두드리는 판. 첫 번에 시각이 시작되고, 다 두드렸거나 잠깐 쉬면 견준다 */
function TapPad({ want, result, onDone }: { want: number[]; result: ReturnType<typeof judgeTaps> | null; onDone: (g: number[]) => void }) {
  const got = useRef<number[]>([]), timer = useRef<ReturnType<typeof setTimeout>>(undefined), [n, setN] = useState(0), len = Math.max(want.at(-1) ?? 1, 1), done = useRef(onDone); done.current = onDone;
  const hit = (t: number) => { if (result) return; got.current.push(t / 1000); setN(got.current.length); clearTimeout(timer.current); const left = Math.max(0, len - (got.current.at(-1)! - got.current[0])); timer.current = setTimeout(() => done.current(got.current), (got.current.length >= want.length ? 450 : left * 1000 + 900)); };
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.code !== "Space" || (e.target as HTMLElement).closest?.("input, select")) return; e.preventDefault(); if (!e.repeat) hit(e.timeStamp); }; addEventListener("keydown", f, true); return () => removeEventListener("keydown", f, true); });
  useEffect(() => () => clearTimeout(timer.current), []);
  return <div className="grid gap-3"><button type="button" className="min-h-32 touch-none rounded-lg bg-solid text-lg font-bold text-white select-none active:brightness-125 disabled:opacity-60" disabled={!!result} aria-label="두드리기" onPointerDown={(e) => hit(e.timeStamp)}>{n ? `${n}번 두드림` : "여기를 두드리세요"}</button>
    {result && <svg viewBox="-3 0 106 26" className="h-16 w-full" role="img" aria-label="악보의 박과 두드린 박">{want.map((w, i) => { const x = (w / len) * 100, d = result.off[i]; return <g key={i}><path d={`M${x} 2v9`} stroke="var(--c-ink)" strokeWidth="1" />{d !== null && <path d={`M${x + (d / len) * 100} 14v9`} stroke={Math.abs(d) > 0.07 ? "var(--c-loop)" : "var(--c-good)"} strokeWidth="1" />}</g>; })}</svg>}</div>;
}
function Snip({ xml, small }: { xml: string; small?: boolean }) { return <Engraving xml={xml} className={small ? "pointer-events-none h-16 w-full" : "mx-auto h-36 w-full max-w-xs rounded-lg border border-line bg-paper p-3"} />; }
