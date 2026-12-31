import { useEffect, useState } from "react";
import { get, getText, useGet } from "../lib/api";
import { midiText } from "../lib/shop";
import type { Piece, PieceDetail } from "../lib/types";
import { clefNames, familyNames, type Arranged, type Clef, type Family, type Given, type Profile, type Spec } from "../music/arrange";
import { hintNames, setPick, takeAll, type Hint, type HintKind, type Picks } from "../music/hints";
import { readScore, type Score } from "../music/model";
import { Check, Chips, Failed, Loading, Modal, Stepper } from "./ui";

/** 악기 갈래마다 살필 수 있는 후보 */
export const kindsOf = (p: Profile): HintKind[] => (p.family === "bowed" ? (p.strings?.length ? ["finger", "bow", "slur"] : ["bow", "slur"]) : p.family === "fret" ? ["tab"] : p.family === "wind" || p.family === "voice" ? ["breath"] : []);
export interface HintView { kinds: HintKind[]; all: boolean }
export const shown = (h: Hint, v: HintView) => v.kinds.includes(h.kind) && (v.all || h.main);

function HintRow({ h, picks, label, list, onPicks, onGo }: { h: Hint; picks: Picks; label?: string; list: Hint[]; onPicks: (p: Picks) => void; onGo?: () => void }) {
  const got = picks[h.id], state = got === undefined ? "ask" : got === "" ? "no" : "yes", put = (v: string | null) => onPicks(setPick(list, picks, h, v));
  return <li className="border-b border-line py-2 text-sm" data-state={state}>
    <div className="flex items-baseline gap-2">{label && <button className="flex-none text-muted tabular-nums underline-offset-2 hover:underline" onClick={onGo}>{label}</button>}<b className={`min-w-0 flex-1 font-semibold ${state === "no" ? "text-muted line-through" : ""}`}>{h.name}</b>{state !== "ask" && <span className={`badge ${state === "yes" ? "badge-good" : ""}`}>{state === "yes" ? "넣음" : "뺌"}</span>}</div>
    <p className="text-muted">{h.why}</p>
    <div className="mt-1 flex flex-wrap gap-1.5">{state === "ask" ? <><button className="btn btn-small" onClick={() => put(h.value)}>넣기</button><button className="btn btn-small" onClick={() => put("")}>빼기</button></> : <button className="btn btn-small" onClick={() => put(null)}>되돌리기</button>}
      {h.options.length > 1 && <select className="field field-small min-w-0 flex-1" aria-label={`${h.name} 말고 다른 후보`} value={got || h.value} onChange={(e) => put(e.target.value)}>{h.options.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}</select>}</div>
  </li>;
}

/** 운지, 활, 숨 후보를 하나씩 또는 한꺼번에 넣고 뺀다. 넣은 것만 새 악보에 적힌다 */
export function HintPanel({ made, spec, view, onView, sel, at, bars, onPut, onGo }: { made: Arranged; spec: Spec; view: HintView; onView: (v: HintView) => void; sel: string | null; at: number; bars: (m: number) => string; onPut: (p: Partial<Spec>) => void; onGo: (m: number) => void }) {
  const mine = kindsOf(spec.profile), { hints } = made, { picks } = spec, put = (p: Picks) => onPut({ picks: p });
  if (!mine.length) return <section className="pane-sec text-sm"><h2>연주 후보</h2><p className="text-muted">{spec.profile.family === "haegum" ? "해금 운지는 저장한 뒤 연습 화면에서 운지 사전의 추천으로 넣습니다. 선생님이나 교재의 표시를 그대로 따르기 위해 여기서 따로 계산하지 않습니다." : "피아노는 성부 탭의 양손 나누기를 쓰세요. 손가락 번호는 계산하지 않습니다."}</p></section>;
  const list = hints.filter((h) => shown(h, view)), open = list.filter((h) => picks[h.id] === undefined), taken = hints.filter((h) => picks[h.id]).length, here = sel ? hints.filter((h) => h.note === sel && view.kinds.includes(h.kind)) : [], from = list.filter((h) => h.measure >= at), rows = (from.length ? from : list).slice(0, 40);
  return <>
    <section className="pane-sec grid gap-2"><h2>연주 후보</h2>
      {mine.length > 1 && <div className="flex flex-wrap gap-1.5" role="group" aria-label="볼 후보">{mine.map((k) => <button key={k} className="chip chip-small" aria-pressed={view.kinds.includes(k)} onClick={() => onView({ ...view, kinds: view.kinds.includes(k) ? view.kinds.filter((x) => x !== k) : [...view.kinds, k] })}>{hintNames[k]}</button>)}</div>}
      {mine.some((k) => k === "finger" || k === "tab" || k === "bow") && <Chips label="후보를 보이는 곳" options={[["main", "꼭 필요한 곳"], ["all", "모든 음"]]} value={view.all ? "all" : "main"} onChange={(v) => onView({ ...view, all: v === "all" })} />}
      {mine.includes("breath") && <Stepper label="한 숨에 부는 길이" value={spec.breath} min={2} max={20} step={0.5} unit="초" onChange={(breath) => onPut({ breath })} />}
      <p className="text-sm text-muted">{mine.includes("breath") ? "빠르기와 프레이즈로 계산한 후보입니다. 악보에 숨표가 있으면 그것을 먼저 따르세요." : "조율과 손 간격으로 계산한 후보입니다. 선생님이나 교재의 표시와 다를 수 있습니다."}</p>
      <p className="text-sm" data-testid="hint-count">넣은 것 <b>{taken}</b>개, 남은 후보 <b>{open.length}</b>개</p>
      <div className="flex flex-wrap gap-1.5"><button className="btn btn-small" disabled={!open.length} onClick={() => put(takeAll(made.again, picks, (h) => shown(h, view)))}>보이는 후보 모두 넣기</button><button className="btn btn-small" disabled={!Object.keys(picks).length} onClick={() => put({})}>모두 되돌리기</button></div>
    </section>
    {here.length > 0 && <section className="pane-sec"><h2>누른 음</h2><ul>{here.map((h) => <HintRow key={h.id} h={h} picks={picks} list={hints} onPicks={put} />)}</ul></section>}
    <section className="pane-sec"><h2>{at > 0 ? `${bars(at)}마디부터` : "처음부터"}</h2>{rows.length ? <ul data-testid="hints">{rows.map((h) => <HintRow key={h.id} h={h} picks={picks} list={hints} label={`${bars(h.measure)}마디`} onPicks={put} onGo={() => onGo(h.measure)} />)}</ul> : <p className="text-sm text-muted">{mine.includes("breath") && !list.length ? `쉼표 사이가 모두 ${spec.breath}초 안에 들어와 따로 숨 쉴 곳이 필요하지 않습니다. 숨이 짧으면 위에서 길이를 줄이세요.` : "보일 후보가 없습니다."}</p>}{(from.length || list.length) > rows.length && <p className="pt-2 text-sm text-muted">나머지는 악보에서 뒤 마디를 누르면 이어서 나옵니다.</p>}</section>
  </>;
}

/** 피아노 양손 나누기 */
export function HandsPanel({ made, spec, score, sel, notes, melody, bars, onPut, onGo }: { made?: Arranged; spec: Spec; score: Score; sel: string | null; notes: Map<string, { midi: number; measure: number }>; melody: number; bars: (m: number) => string; onPut: (p: Partial<Spec>) => void; onGo: (m: number) => void }) {
  const h = spec.hands, put = (v: Partial<Spec["hands"]>) => onPut({ hands: { ...h, ...v } }), backs = score.parts.map((p, i) => ({ i, name: p.name })).filter((p) => p.i !== melody), near = h.from === "self" ? made?.near ?? [] : [], list = [...(sel && h.from === "self" && notes.has(sel) ? [sel] : []), ...near.filter((x) => x !== sel)].slice(0, 30);
  return <section className="pane-sec grid gap-2"><h2>양손 나누기</h2>
    <select className="field" aria-label="양손 나누기" value={h.from} onChange={(e) => { const from = e.target.value as "none" | "self" | "back"; put({ from, part: h.part >= 0 && h.part !== melody ? h.part : backs[0]?.i ?? -1 }); }}><option value="none">나누지 않기</option>{backs.length > 0 && <option value="back">오른손 가락, 왼손 반주</option>}<option value="self">한 파트를 높이로 나누기</option></select>
    {h.from === "back" && backs.length > 1 && <label className="grid gap-1 text-sm">왼손이 칠 파트<select className="field" value={h.part} onChange={(e) => { const part = Number(e.target.value); onPut({ hands: { ...h, part }, parts: spec.parts.includes(part) ? spec.parts : [...spec.parts, part].sort((a, b) => a - b) }); }}>{backs.map((b) => <option key={b.i} value={b.i}>{b.name}</option>)}</select></label>}
    {h.from === "self" && <div className="flex items-center justify-between gap-2" role="group" aria-label="오른손이 시작하는 음"><span className="font-medium">오른손이 시작하는 음</span><span className="flex items-center gap-1"><button className="step" aria-label="오른손이 시작하는 음 내리기" disabled={h.split <= 36} onClick={() => put({ split: h.split - 1 })}>−</button><b className="w-12 text-center tabular-nums">{midiText(h.split)}</b><button className="step" aria-label="오른손이 시작하는 음 올리기" disabled={h.split >= 84} onClick={() => put({ split: h.split + 1 })}>+</button></span></div>}
    {h.from !== "none" && <Check label="큰보표 하나로 묶기" hint={h.grand ? undefined : "오른손과 왼손을 따로 켜고 끌 수 있는 두 파트로 둡니다."} on={h.grand} onChange={(grand) => put({ grand })} />}
    {list.length > 0 && <><p className="text-sm">나누는 자리 가까운 음 {near.length}개를 확인하세요. 악보에서 음을 눌러 바꿀 수도 있습니다.</p><ul className="max-h-60 overflow-auto border-t border-line text-sm" data-testid="near">{list.map((id) => { const n = notes.get(id); if (!n) return null; const v = h.move[id] ?? (n.midi < h.split ? "L" : "R"); return <li key={id} className="flex items-center gap-2 border-b border-line py-1"><button className="flex-1 text-left hover:underline" onClick={() => onGo(n.measure)}>{bars(n.measure)}마디 {midiText(n.midi)}</button>{(["L", "R"] as const).map((k) => <button key={k} className="chip chip-small" aria-pressed={v === k} onClick={() => put({ move: { ...h.move, [id]: k } })}>{k === "L" ? "왼손" : "오른손"}</button>)}</li>; })}</ul></>}
  </section>;
}

/** 다른 악보의 파트를 가져오거나 직접 적을 빈 성부를 둔다. 원본에 없던 것임을 이름과 함께 밝힌다 */
export function GivenPanel({ given, onChange }: { given: Given[]; onChange: (g: Given[]) => void }) {
  const [open, setOpen] = useState(false), id = () => Date.now().toString(36), free = `새 성부 ${given.filter((g) => !g.from).length + 1}`;
  return <section className="pane-sec grid gap-2"><h2>내 성부 넣기</h2>
    <p className="text-sm text-muted">이중주나 합주의 다른 성부가 따로 있으면 가져오고, 없으면 빈 성부를 두고 저장한 뒤 직접 적습니다.</p>
    {given.length > 0 && <ul className="min-w-0 border-t border-line">{given.map((g) => <li key={g.id} className="flex items-start gap-2 border-b border-line py-1.5 text-sm"><label className="min-w-0 flex-1"><input className="field field-small" aria-label="성부 이름" value={g.name} maxLength={40} onChange={(e) => onChange(given.map((x) => (x.id === g.id ? { ...x, name: e.target.value } : x)))} /><span className="block truncate pt-0.5 text-muted">{g.from ? `${g.from.title}에서 가져옴` : "저장한 뒤 직접 적을 성부"}</span></label><select className="field field-small !w-20 flex-none" aria-label={`${g.name} 음자리표`} value={g.clef} onChange={(e) => onChange(given.map((x) => (x.id === g.id ? { ...x, clef: e.target.value as "G" | "F" } : x)))}><option value="G">높은</option><option value="F">낮은</option></select><button className="btn btn-small" onClick={() => onChange(given.filter((x) => x.id !== g.id))}>빼기</button></li>)}</ul>}
    <div className="flex flex-wrap gap-1.5"><button className="btn btn-small" onClick={() => setOpen(true)}>다른 악보에서 가져오기</button><button className="btn btn-small" onClick={() => onChange([...given, { id: id(), name: free, program: 0, clef: "G" }])}>빈 성부 두기</button></div>
    {open && <PickPart onClose={() => setOpen(false)} onPick={(g) => { onChange([...given, { ...g, id: id() }]); setOpen(false); }} />}
  </section>;
}
function PickPart({ onPick, onClose }: { onPick: (g: Omit<Given, "id">) => void; onClose: () => void }) {
  const pieces = useGet<Piece[]>("/pieces"), [q, setQ] = useState(""), [piece, setPiece] = useState<PieceDetail | null>(null), [got, setGot] = useState<{ xml: string; score: Score; title: string; version: string } | null>(null), [err, setErr] = useState("");
  const list = (pieces.data ?? []).filter((p) => p.playable > 0 && p.title.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60), fail = (e: Error) => setErr(e.message);
  return <Modal title="성부 가져오기" onClose={onClose}><div className="grid gap-3">
    {(err || pieces.error) && <Failed message={err || pieces.error} />}
    {got ? <><p className="text-sm text-muted">{got.title}에서 가져올 파트를 고르세요.</p><ul className="border-t border-line">{got.score.parts.map((p, i) => { const l = got.score.notes.filter((n) => n.part === i && n.midi !== null).map((n) => n.midi!); return <li key={i} className="border-b border-line"><button className="flex min-h-12 w-full items-center justify-between gap-3 text-left hover:text-blue-dark" disabled={!l.length} onClick={() => onPick({ name: p.name, program: p.program ?? 0, clef: l.length && l.reduce((a, b) => a + b, 0) / l.length < 59 ? "F" : "G", from: { xml: got.xml, part: i, title: got.title, version: got.version } })}><span className="font-semibold">{p.name}</span><span className="text-sm text-muted">음 {l.length}개</span></button></li>; })}</ul><button className="btn" onClick={() => setGot(null)}>다른 악보 고르기</button></>
      : piece ? <><p className="song">{piece.title}</p><ul className="border-t border-line">{piece.scores.filter((s) => s.version_id).map((s) => <li key={s.id} className="border-b border-line"><button className="min-h-12 w-full text-left font-semibold hover:text-blue-dark" onClick={() => void getText(`/versions/${s.version_id}/xml`).then((xml) => setGot({ xml, version: s.version_id!, score: readScore(xml), title: s.title.includes(piece.title) ? s.title : `${piece.title} ${s.title}` }), fail)}>{s.title}</button></li>)}</ul><button className="btn" onClick={() => setPiece(null)}>다른 곡 고르기</button></>
      : <><input className="field" type="search" placeholder="곡 이름" aria-label="곡 이름으로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />{!pieces.data ? <Loading /> : <ul className="max-h-[50dvh] overflow-auto border-t border-line">{list.map((p) => <li key={p.id} className="border-b border-line"><button className="song min-h-12 w-full text-left hover:text-blue-dark" onClick={() => void get<PieceDetail>(`/pieces/${p.id}`).then(setPiece, fail)}>{p.title}</button></li>)}{!list.length && <li className="py-4 text-sm text-muted">연주할 수 있는 악보가 있는 곡이 없습니다.</li>}</ul>}</>}
  </div></Modal>;
}

export function SaveAs({ name, was, parts, open, blank, busy, err, onSave, onClose }: { name: string; was?: { title: string; what: "score" | number; edited: boolean }; parts: string[]; open: number; blank: boolean; busy: boolean; err: string; onSave: (o: { title: string; what: "score" | number; over: boolean }) => void; onClose: () => void }) {
  const [title, setTitle] = useState(was?.title ?? name), [what, setWhat] = useState(was && (was.what === "score" || was.what < parts.length) ? String(was.what) : "score"), [over, setOver] = useState(!!was);
  return <Modal title={was ? "고친 편곡 저장" : "새 악보로 저장"} onClose={onClose}><form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); onSave({ title, what: what === "score" ? "score" : Number(what), over }); }}>
    {err && <Failed message={err} />}
    {was && <Chips label="저장할 곳" options={[["over", "이 편곡을 고침"], ["new", "따로 새 악보로"]]} value={over ? "over" : "new"} onChange={(v) => { setOver(v === "over"); setTitle(v === "over" ? was.title : `${was.title} 2`); }} />}
    <label className="grid gap-1 text-sm">이름<input className="field text-base" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
    {parts.length > 1 && <label className="grid gap-1 text-sm">무엇을 저장할까요?<select className="field" value={what} onChange={(e) => setWhat(e.target.value)}><option value="score">총보 (모든 파트)</option>{parts.map((p, i) => <option key={i} value={i}>{p} 파트보</option>)}</select></label>}
    {open > 0 && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">아직 고르지 않은 연주 후보 {open}개는 악보에 적히지 않습니다.</p>}
    {over && was?.edited && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">편곡을 저장한 뒤 악보에서 직접 고친 음이 있습니다. 새 판에는 들어가지 않고, 고친 악보는 앞의 판에 남습니다.</p>}
    {over ? <p className="text-sm text-muted">같은 악보에 새 판으로 쌓입니다. 앞의 판은 그대로 남아 악보의 변환본에서 되돌릴 수 있고, 적어 둔 메모와 운지는 같은 자리로 옮깁니다.</p> : <p className="text-sm text-muted">같은 곡 아래에 새 악보로 들어갑니다. 원본은 그대로이고, 저장한 뒤에도 악보 화면에서 음을 고칠 수 있습니다.{blank && what === "score" ? " 저장하면 빈 성부를 적을 수 있게 교정 화면이 열립니다." : ""}</p>}
    <button className="btn btn-primary" disabled={busy || !title.trim()}>{busy ? "저장하는 중" : "저장"}</button>
  </form></Modal>;
}

/** 악기 고치기와 더하기. 처음 값은 흔히 쓰는 범위일 뿐이라 모두 고칠 수 있다 */
export function EditProfile({ p, fresh, onSave, onReset, onClose }: { p: Profile; fresh: boolean; onSave: (p: Profile) => void; onReset: () => void; onClose: () => void }) {
  const [v, setV] = useState(p), put = (x: Partial<Profile>) => setV((o) => ({ ...o, ...x })), stringed = v.family === "bowed" || v.family === "fret", bad = !v.name.trim() || v.low > v.high || v.easy[0] > v.easy[1];
  useEffect(() => { if (stringed && !v.strings?.length) put({ strings: v.family === "fret" ? [40, 45, 50, 55, 59, 64] : [55, 62, 69, 76] }); }, [v.family]);
  return <Modal title={fresh ? "악기 더하기" : `${p.name} 고치기`} onClose={onClose}><div className="grid gap-3">
    <p className="text-sm text-muted">{fresh ? "목록에 없는 악기의 소리 범위와 적는 방법을 넣습니다. 값은 악기 설명서나 선생님께 확인하세요." : "사람과 악기마다 편한 범위가 다릅니다. 이 범위로 확인할 마디를 찾습니다."}</p>
    {(fresh || v.own) && <><label className="grid gap-1 text-sm">악기 이름<input className="field text-base" value={v.name} maxLength={30} onChange={(e) => put({ name: e.target.value })} /></label>
      <label className="grid gap-1 text-sm">갈래<select className="field" value={v.family} onChange={(e) => put({ family: e.target.value as Family, breath: ["wind", "voice"].includes(e.target.value) ? v.breath ?? 6 : undefined })}>{(Object.keys(familyNames) as Family[]).filter((f) => f !== "haegum").map((f) => <option key={f} value={f}>{familyNames[f]}</option>)}</select></label></>}
    <Stepper label={`가장 낮은 음 ${midiText(v.low)}`} value={v.low} min={21} max={v.high} onChange={(low) => put({ low, easy: [Math.max(low, v.easy[0]), v.easy[1]] })} />
    <Stepper label={`가장 높은 음 ${midiText(v.high)}`} value={v.high} min={v.low} max={108} onChange={(high) => put({ high, easy: [v.easy[0], Math.min(high, v.easy[1])] })} />
    <Stepper label={`처음 배우는 낮은 음 ${midiText(v.easy[0])}`} value={v.easy[0]} min={v.low} max={v.easy[1]} onChange={(x) => put({ easy: [x, v.easy[1]] })} />
    <Stepper label={`처음 배우는 높은 음 ${midiText(v.easy[1])}`} value={v.easy[1]} min={v.easy[0]} max={v.high} onChange={(x) => put({ easy: [v.easy[0], x] })} />
    <Stepper label="소리보다 높게 적기" value={v.write} min={-24} max={24} unit="반음" onChange={(write) => put({ write })} />
    <label className="grid gap-1 text-sm">음자리표<select className="field" value={v.clef} onChange={(e) => put({ clef: e.target.value as Clef })}>{Object.entries(clefNames).filter(([k]) => k !== "TAB" || v.family === "fret").map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
    {stringed && v.strings && <div className="grid gap-2"><span className="text-sm">줄 조율, 낮은 줄부터</span>{v.strings.map((m, i) => <Stepper key={i} label={`${i + 1}. ${midiText(m)}`} value={m} min={24} max={88} onChange={(x) => put({ strings: v.strings!.map((o, k) => (k === i ? Math.round(x) : o)) })} />)}<span className="flex gap-2"><button type="button" className="btn btn-small" disabled={v.strings.length >= 8} onClick={() => put({ strings: [...v.strings!, v.strings!.at(-1)! + 5] })}>줄 더하기</button><button type="button" className="btn btn-small" disabled={v.strings.length < 2} onClick={() => put({ strings: v.strings!.slice(0, -1) })}>높은 줄 빼기</button></span></div>}
    {v.breath !== undefined && <Stepper label="한 숨에 부는 길이" value={v.breath} min={2} max={20} step={0.5} unit="초" onChange={(breath) => put({ breath })} />}
    <div className="flex justify-end gap-2">{!fresh && <button className="btn" onClick={onReset}>{v.own ? "이 악기 지우기" : "처음 값으로"}</button>}<button className="btn btn-primary" disabled={bad} onClick={() => onSave({ ...v, name: v.name.trim() })}>저장</button></div>
  </div></Modal>;
}
