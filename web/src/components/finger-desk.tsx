import { useState } from "react";
import { Link } from "react-router";
import { useGet } from "../lib/api";
import { statusName, type Candidate, type Facts, type PNote } from "../lib/shop";
import type { Score } from "../music/model";
import { noteName } from "../music/names";
import type { Fingers } from "../practice/use-fingers";
import { Check, Failed, Icon, Loading } from "./ui";

const tone: Record<PNote["status"], string> = { sufficient: "badge badge-good", review: "badge badge-warn", weak: "badge badge-warn", held: "badge" };
const why: Record<string, string> = { original: "원본에 적힌 운지", locked: "잠근 운지", manual: "직접 적은 운지", applied: "추천에서 넣은 운지" };
const levels: Record<Candidate["level"], string> = { personal: "내가 직접 정한 사례", same: "앞뒤 음이 같은 자리", similar: "비슷한 진행", pitch: "같은 높이만 일치", chart: "내 운지표의 기본 운지", chart_alt: "내 운지표의 다른 자리" };

/** 악보 옆에 붙는 운지 칸. 구간을 미리 보고, 음마다 근거를 읽고, 고른 것만 넣는다 */
export function FingerDesk({ f, score, selected, range, rangeLabel, here, locked, onGo }: { f: Fingers; score: Score; selected: string[]; range: { from: number; to: number }; rangeLabel: string; here: string; locked: boolean; onGo: (m: number, id: string) => void }) {
  const facts = useGet<Facts[]>("/facts"), [text, setText] = useState(""), [learn, setLearn] = useState(true), [compare, setCompare] = useState(false), [overwrite, setOverwrite] = useState(false);
  if (locked) return <p className="text-muted">조옮김한 채로는 운지를 정하지 않습니다. 원래 조로 돌리거나, 편곡에서 새 악보로 만든 뒤 정해 주세요.</p>;
  if (!f.layer || !f.systems) return f.err ? <Failed message={f.err} retry={() => void f.reload()} /> : <Loading />;
  const id = selected.at(-1), note = score.notes.find((n) => n.id === id && n.midi !== null), mine = id ? f.fingers.get(id) : undefined, p = id ? f.asks.get(id) : undefined, orig = f.layer.original.filter((o) => o.note_id === id), written = orig.find((o) => o.role === "fingering");
  const sys = f.systems.find((s) => s.id === f.system), unknown = new Set(f.layer.original.filter((o) => o.role === "unknown" || !o.confirmed).map((o) => o.line)), last = f.layer.batches.find((b) => !b.undone), v = f.preview, live = p?.candidates.filter((c) => !c.rejected) ?? [], gone = p?.candidates.filter((c) => c.rejected) ?? [];
  const basis = !!sys?.cases || f.chart > 0;
  const target = selected.length ? selected : [];
  const source = (s: Candidate["sources"][0]) => { const x = facts.data?.find((q) => q.version_id === s.version_id); return x ? `/practice/${x.score_id}?note=${encodeURIComponent(s.note_id)}&back=${encodeURIComponent(`${here}&tab=finger${id ? `&note=${encodeURIComponent(id)}` : ""}`)}` : null; };
  const write = () => { const raw = text.trim(); if (!raw || !target.length) return; void f.edit(target.map((n) => ({ note_id: n, raw, learned: learn })), `${raw}을(를) 적었습니다.`).then((ok) => ok && setText("")); };
  const next = (d: number) => { const l = v?.notes.filter((n) => n.state === "open" && n.status !== "sufficient" && !f.fingers.get(n.note_id)?.raw) ?? []; if (!l.length) return; const i = l.findIndex((n) => n.note_id === id), n = l[(i + d + l.length) % l.length]; onGo(n.measure, n.note_id); };
  return (
    <div className="grid gap-4" data-testid="finger-desk">
      {f.err && <Failed message={f.err} />}
      {f.clash.length > 0 && <button className="btn btn-small" onClick={() => onGo(score.notes.find((n) => n.id === f.clash[0])?.measure ?? 0, f.clash[0])}>고쳐진 음 {f.clash.length}개 보기</button>}
      {unknown.size > 0 && f.layer.original.some((o) => o.role === "unknown" && o.hint === "symbol") && <div className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">이 악보에 뜻을 정하지 않은 글자 줄이 있습니다. 숫자나 화살표가 운지인지 먼저 알려 주세요. <Link className="font-semibold underline" to={`/dictionary?tab=lines&v=${f.layer.version_id}`}>글자 줄 정하기</Link></div>}
      {f.systems.length === 0 ? <div className="rounded-lg bg-tint p-3"><p className="font-semibold">아직 운지 사전이 없습니다</p><p className="mt-1 text-sm text-muted">음마다 어느 운지로 잡는지 운지표에 한 번 적어 두면, 새 악보에 초안을 넣어 드립니다. 운지가 적힌 악보가 있으면 그것도 근거로 씁니다.</p><Link className="btn btn-small mt-2" to="/dictionary?tab=chart">운지표 만들기</Link></div> : (
        <section className="grid gap-2">
          <label className="grid gap-1 text-sm">표기 체계<select className="field" value={f.system} onChange={(e) => f.setSystem(e.target.value)}>{f.systems.map((s) => <option key={s.id} value={s.id}>{s.name} (곡 {s.songs}, 사례 {s.cases})</option>)}</select></label>
          <button className="btn btn-primary" disabled={f.busy || !basis} onClick={() => void f.look({ from: range.from, to: range.to, compare, overwrite })}>{rangeLabel === "전체" ? "곡 전체 미리보기" : `선택 구간 미리보기 (${rangeLabel})`}</button>
          {sys && !basis && <p className="text-sm text-muted">이 체계에는 근거가 없습니다. <Link className="font-semibold text-blue-dark underline" to={`/dictionary?tab=chart&s=${sys.id}`}>운지표</Link>에 음마다 운지를 한 번 적거나, 운지가 적힌 악보의 글자 줄을 이 체계로 정해 주세요.</p>}{sys && f.chart > 0 && <p className="text-sm text-muted">운지표에 적은 음 {f.chart}개를 함께 봅니다. <Link className="underline" to={`/dictionary?tab=chart&s=${sys.id}`}>운지표 고치기</Link></p>}
          <details className="text-sm"><summary className="cursor-pointer text-muted">미리보기 방식</summary><Check label="원본과 다른 운지도 견주어 보기" hint="바꾸지는 않습니다" on={compare} onChange={setCompare} /><Check label="전에 추천으로 넣은 운지도 다시 고르기" hint="원본과 잠근 운지는 언제나 그대로 둡니다" on={overwrite} onChange={setOverwrite} /></details>
        </section>
      )}
      {v && (
        <section className="grid gap-2 border-t border-line pt-3" aria-label="미리보기 결과">
          <dl className="props" data-testid="preview-counts"><dt>바로 넣을 수 있음</dt><dd><b>{v.changes}</b></dd><dt>직접 골라야 함</dt><dd>{v.candidates - v.changes}</dd><dt>보류</dt><dd>{v.held}</dd><dt>그대로 둠</dt><dd>{v.protected} <span className="text-muted">(원본, 잠금, 직접 적은 것)</span></dd></dl>
          {v.unknown.length > 0 && <p className="text-sm text-warn">뜻을 적지 않은 기호: {v.unknown.join(" ")}. 추천은 적힌 모양 그대로 보여 줍니다.</p>}
          <button className="btn btn-primary" disabled={f.busy || !v.changes} onClick={() => void f.apply({ enough: true })}>충분한 근거만 일괄 적용 ({v.changes})</button>
          {v.drafts > v.changes && <><button className="btn" disabled={f.busy} onClick={() => void f.apply({ draft: true })}>운지표까지 써서 초안 넣기 ({v.drafts})</button><p className="text-sm text-muted">음마다 첫째 후보를 넣습니다. 고친 음만 다음 추천의 근거가 됩니다.</p></>}
          <div className="flex gap-1.5"><button className="btn btn-small flex-1" onClick={() => next(-1)}>이전 확인할 음</button><button className="btn btn-small flex-1" onClick={() => next(1)}>다음 확인할 음</button></div>
          <button className="btn btn-small" onClick={f.clear}>미리보기 닫기</button>
        </section>
      )}
      {f.said && <p className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good" role="status">{f.said}</p>}
      {last && <button className="btn btn-small" disabled={f.busy} onClick={() => void f.undo(last.id)}><Icon name="undo" size={16} />방금 넣은 {last.count}개 되돌리기</button>}

      <section className={`grid gap-3 border-line ${note ? "order-first border-b pb-4" : "border-t pt-3"}`} aria-label="고른 음">
        {!note ? <p className="text-sm text-muted">악보에서 음을 누르면 근거와 다른 후보를 봅니다.</p> : <>
          <div className="flex items-baseline justify-between gap-2"><h3>{score.measures[note.measure].label}마디 {noteName(note.midi!)}{target.length > 1 && ` 외 ${target.length - 1}개`}</h3>{p?.state === "open" && <span className={tone[p.status]}>{statusName[p.status]}</span>}</div>
          {(written || mine?.raw) && <p className="flex items-center gap-2 text-sm"><b className="text-xl">{mine?.raw || written?.raw}</b>{mine?.raw ? why[mine.locked ? "locked" : mine.source === "manual" ? "manual" : "applied"] : why.original}{mine?.state === "review" && <span className="badge badge-warn">판이 바뀌어 확인 필요</span>}</p>}
          {p?.hold && p.state === "open" && <p className="text-sm text-muted">{p.hold}</p>}
          {!!live.length && <ul className="grid gap-2">{live.map((c, i) => <li key={c.raw} className={`rounded-lg border p-2.5 ${i === 0 ? "border-blue" : "border-line"}`}>
            <div className="flex items-start gap-3"><b className="min-w-8 text-center text-2xl leading-tight">{c.raw}</b><div className="min-w-0 flex-1 text-sm">{c.level === "chart" || c.level === "chart_alt" ? <b>운지표</b> : <><b>{c.out_of}곡 가운데 {c.songs}곡</b><span className="text-muted">, {c.count}번</span></>}<span className="block text-muted">{levels[c.level]}</span>{c.reasons.slice(0, 3).map((r) => <span key={r} className="block">{r}</span>)}</div></div>
            {c.sources.length > 0 && <p className="mt-1.5 flex flex-wrap gap-x-3 text-sm">{c.sources.slice(0, 4).map((s) => { const to = source(s), t = `${s.title} ${s.measure + 1}마디`; return to ? <Link key={s.note_id + s.version_id} className="text-blue-dark underline" to={to}>{t}</Link> : <span key={s.note_id}>{t}</span>; })}</p>}
            {p!.state === "open" && !mine?.raw && <div className="mt-2 flex gap-1.5"><button className={`btn btn-small ${i === 0 ? "btn-primary" : ""}`} disabled={f.busy} onClick={() => void f.apply({ picks: { [p!.note_id]: c.raw } })}>이 음만 적용</button><button className="btn btn-small" disabled={f.busy} onClick={() => void f.reject(p!.note_id, c.raw)}>거절</button></div>}
          </li>)}</ul>}
          {gone.length > 0 && <p className="text-sm text-muted">거절한 후보: {gone.map((c) => <button key={c.raw} className="mr-2 underline" onClick={() => void f.reject(p!.note_id, c.raw, true)}>{c.raw} 되살리기</button>)}</p>}
          {!p && f.systems.length > 0 && <button className="btn btn-small" disabled={f.busy || !basis} onClick={() => void f.look({ note_ids: target, compare: true })}>이 음의 근거 찾기</button>}
          <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); write(); }}>
            <label className="grid gap-1 text-sm">직접 수정<span className="flex gap-2"><input className="field" value={text} maxLength={16} placeholder={mine?.raw || written?.raw || "적을 기호"} onChange={(e) => setText(e.target.value)} /><button className="btn" disabled={!text.trim() || f.busy}>적기</button></span></label>
            <Check label="내 사전에 반영" hint="켜면 다음 추천의 근거로 씁니다. 추천에서 넣은 것은 저절로 근거가 되지 않습니다" on={mine?.raw && !text ? mine.learned : learn} onChange={(v) => { if (mine?.raw && !text) void f.edit([{ note_id: mine.note_id, learned: v }], v ? "내 사전에 넣었습니다." : "내 사전에서 뺐습니다."); else setLearn(v); }} />
          </form>
          {mine?.raw && <div className="flex flex-wrap gap-1.5"><button className="btn btn-small" aria-pressed={mine.locked} onClick={() => void f.edit([{ note_id: mine.note_id, locked: !mine.locked }], mine.locked ? "잠금을 풀었습니다." : "잠갔습니다. 추천이 바꾸지 않습니다.")}><Icon name="lock" size={16} />{mine.locked ? "잠금 풀기" : "잠금"}</button><button className="btn btn-small" disabled={mine.locked} onClick={() => void f.edit([{ note_id: mine.note_id, raw: "" }], "운지를 지웠습니다.")}>운지 지우기</button></div>}
        </>}
      </section>
    </div>
  );
}
