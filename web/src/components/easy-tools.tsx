import { useState } from "react";
import { midiText } from "../lib/shop";
import type { Profile } from "../music/arrange";
import { gradeNames, gradeTips, keyText, ruleFor, type Change, type Easy, type Grade, type Own, type OwnRules, type Rule, type Source } from "../music/easy";
import { Check, Chips, Modal, Stepper } from "./ui";

/** 규칙의 근거. 확인하지 못한 값은 그렇게 적는다 */
export const From = ({ s }: { s: Source }) => (s.sure ? <span className="text-muted">근거: {s.url ? <a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.text}</a> : s.text}</span> : <span className="text-warn">확인 안 된 값: {s.text}</span>);
const groups: [string, Change["kind"][]][] = [["곡 전체", ["key", "octave", "single", "hints"]], ["음역에 맞춘 마디", ["fold", "spike"]], ["단순하게 줄인 마디", ["fast", "grace"]]];

/** 규칙이 무엇을 왜 바꿨는지 보고, 하나씩 되돌린다 */
export function EasyPanel({ easy, stale, changes, left, rule, p, at, bars, onEasy, onRules, onGo }: { easy: Easy | null; stale: boolean; changes: Change[]; left: number[]; rule: Rule; p: Profile; at: number; bars: (m: number) => string; onEasy: (e: Easy | null) => void; onRules: () => void; onGo: (m: number) => void }) {
  const on = changes.filter((c) => !c.undone).length, flip = (ids: string[], undo: boolean) => easy && onEasy({ ...easy, off: undo ? [...new Set([...easy.off, ...ids])] : easy.off.filter((x) => !ids.includes(x)) });
  return <>
    <section className="pane-sec grid gap-2"><h2>쉬운 편곡</h2>
      <Chips label="수준" options={(Object.keys(gradeNames) as Grade[]).map((g) => [g, gradeNames[g]] as [Grade, string])} value={easy?.grade ?? ("" as Grade)} onChange={(grade) => onEasy({ grade, off: [] })} />
      <p className="text-sm text-muted">{easy ? gradeTips[easy.grade] : `수준을 고르면 ${p.name}에 맞춰 높이, 조, 리듬을 쉽게 바꾸고 이유를 적어 드립니다.`}</p>
      {easy && <div className="grid gap-0.5 text-sm"><p>{midiText(rule.range[0])}~{midiText(rule.range[1])} 안에서 {rule.fast ? "반 박보다 빠른 음을 줄여" : rule.grace ? "꾸밈음을 빼고" : "리듬은 그대로"} 만듭니다.</p><button className="justify-self-start underline" onClick={onRules}>{p.name} {gradeNames[easy.grade]} 규칙 보기와 고치기</button></div>}
    </section>
    {easy && stale && <section className="pane-sec grid gap-2 text-sm" role="status"><p>높이나 난이도를 직접 고쳐서 아래 목록과 지금 악보가 다릅니다.</p><button className="btn btn-small justify-self-start" onClick={() => onEasy(easy)}>규칙대로 다시 만들기</button></section>}
    {easy && !stale && <>
      <section className="pane-sec"><p className="text-sm" data-testid="easy-count">{changes.length ? <>바꾼 것 <b>{on}</b>개{on < changes.length && <>, 되돌린 것 <b>{changes.length - on}</b>개</>}. 원본은 그대로입니다.</> : "이미 이 수준에 맞아 바꾼 것이 없습니다."}</p>{left.length > 0 && <p className="mt-1 text-sm text-warn">{left.slice(0, 8).map((m) => bars(m)).join(", ")}{left.length > 8 ? " 등" : ""} 마디에는 음역을 벗어난 음이 남아 있습니다.</p>}</section>
      {groups.map(([title, kinds]) => { const l = changes.filter((c) => kinds.includes(c.kind)), all = l.every((c) => c.undone); return l.length > 0 && <section key={title} className="pane-sec"><div className="flex items-center justify-between"><h2>{title}</h2>{l.length > 1 && <button className="text-sm underline" onClick={() => flip(l.map((c) => c.id), !all)}>{all ? "모두 다시 바꾸기" : "모두 되돌리기"}</button>}</div>
        <ul data-testid="easy-changes">{l.map((c) => <li key={c.id} data-change={c.id} data-state={c.undone ? "off" : "on"} className={`border-b border-line py-2 text-sm last:border-0 ${c.measure === at && c.measure > 0 ? "-mx-2 rounded bg-tint px-2" : ""}`}>
          <div className="flex items-start gap-2">{c.measure === undefined ? <b className={`min-w-0 flex-1 font-semibold ${c.undone ? "text-muted line-through" : ""}`}>{c.text}</b> : <button className={`min-w-0 flex-1 text-left font-semibold hover:underline ${c.undone ? "text-muted line-through" : ""}`} onClick={() => onGo(c.measure!)}>{c.text}</button>}<button className="btn btn-small flex-none" aria-label={`${c.text} ${c.undone ? "다시 바꾸기" : "되돌리기"}`} onClick={() => flip([c.id], !c.undone)}>{c.undone ? "다시" : "되돌리기"}</button></div>
          <p className="text-muted">{c.why}.</p>{c.src && (c.measure === undefined || !c.src.sure) && <p className="text-xs"><From s={c.src} /></p>}
        </li>)}</ul></section>; })}
    </>}
  </>;
}

const fifths = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];
/** 규칙 고치기. 고친 값은 내 것으로 남고, 처음 값은 언제든 되찾는다 */
export function EasyRules({ p, grade, own, onSave, onClose }: { p: Profile; grade: Grade; own: OwnRules; onSave: (o: OwnRules) => void; onClose: () => void }) {
  const [mine, setMine] = useState<Own>(own[p.id]?.[grade] ?? {}), r = ruleFor(p, grade, { [p.id]: { [grade]: mine } }), put = (v: Own) => setMine((o) => ({ ...o, ...v }));
  const keys = (k: number) => put({ keys: r.keys.includes(k) ? r.keys.filter((x) => x !== k) : [...r.keys, k].sort((a, b) => a - b) });
  return <Modal title={`${p.name} ${gradeNames[grade]} 규칙`} onClose={onClose}><div className="grid gap-5">
    <section className="grid gap-2"><h3 className="font-semibold">쓰는 음역</h3>
      <Stepper label={`가장 낮은 음 ${midiText(r.range[0])}`} value={r.range[0]} min={21} max={r.range[1] - 11} onChange={(v) => put({ range: [Math.round(v), r.range[1]] })} />
      <Stepper label={`가장 높은 음 ${midiText(r.range[1])}`} value={r.range[1]} min={r.range[0] + 11} max={108} onChange={(v) => put({ range: [r.range[0], Math.round(v)] })} />
      <p className="text-sm"><From s={r.src.range} /></p><Check label="벗어난 곳은 옥타브로 접기" on={r.fold} onChange={(fold) => put({ fold })} /></section>
    <section className="grid gap-2"><h3 className="font-semibold">쉬운 조</h3><p className="text-sm text-muted">{r.keys.length ? "실제로 들리는 조입니다. 단조 곡은 나란한 단조로 맞춥니다." : "고른 조가 없으면 원래 조를 그대로 둡니다."}</p>
      <div className="flex flex-wrap gap-1.5">{fifths.map((k) => <button key={k} type="button" className="chip chip-small" aria-pressed={r.keys.includes(k)} onClick={() => keys(k)}>{keyText(k)}</button>)}</div><p className="text-sm"><From s={r.src.keys} /></p></section>
    <section className="grid gap-2"><h3 className="font-semibold">리듬과 음</h3>
      <Check label="반 박보다 빠른 음 줄이기" on={r.fast} onChange={(fast) => put({ fast })} /><Check label="꾸밈음 빼기" on={r.grace || r.fast} onChange={(grace) => put({ grace, fast: grace && r.fast })} />
      <p className="text-sm"><From s={r.src.rhythm} /></p>
      <Check label="겹친 음은 맨 위 음만" on={r.single} onChange={(single) => put({ single })} />
      {["bowed", "wind", "voice"].includes(p.family) && <Check label={p.family === "bowed" ? "꼭 필요한 운지와 활 표시 넣기" : "숨표 넣기"} on={r.hints} onChange={(hints) => put({ hints })} />}</section>
    <div className="flex justify-end gap-2"><button className="btn" disabled={!Object.keys(mine).length} onClick={() => setMine({})}>처음 값으로</button><button className="btn btn-primary" onClick={() => { const { [grade]: _, ...rest } = own[p.id] ?? {}; onSave({ ...own, [p.id]: Object.keys(mine).length ? { ...rest, [grade]: mine } : rest }); }}>이 규칙으로 다시 만들기</button></div>
  </div></Modal>;
}
