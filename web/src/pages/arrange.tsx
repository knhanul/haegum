import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { timbreOf } from "../audio/sounds";
import { EditProfile, GivenPanel, HandsPanel, HintPanel, kindsOf, SaveAs, shown, type HintView } from "../components/arrange-tools";
import { Sheet, type Over, type SheetHandle } from "../components/sheet";
import { StripMap } from "../components/strip-map";
import { Check, Chips, Failed, Icon, Loading, Modal, Page, Stepper, useTitle } from "../components/ui";
import { api, get, getText } from "../lib/api";
import { usePhone } from "../lib/phone";
import { setPrefs, usePrefs } from "../lib/prefs";
import { midiText, type SymbolLine } from "../lib/shop";
import type { Score as Row } from "../lib/types";
import { allProfiles, arrange, clefNames, easeNames, familyNames, harmonyNames, howNames, partOnly, profiles, specFor, without, type Arranged, type Clef, type Family, type Ease, type Harmony, type Profile, type Spec } from "../music/arrange";
import { readScore, type Score } from "../music/model";
import { buildTimeline } from "../music/timeline";
import { defaultPlan, planPhases } from "../practice/phase";
import { useTransport } from "../practice/use-transport";

interface Loaded { row: Row; xml: string; score: Score; melody: number; lines: SymbolLine[]; accomp: number[]; hide: number[] }
/** 원본과 새 판을 나란히 놓고, 같은 마디에서 번갈아 들으며 정한다. 원본은 바꾸지 않는다 */
export default function ArrangePage() {
  const { id = "" } = useParams(), [query] = useSearchParams(), [data, setData] = useState<Loaded | null>(null), [err, setErr] = useState("");
  useEffect(() => {
    let live = true; setData(null);
    (async () => {
      const row = await get<Row>(`/scores/${id}`);
      if (!row.version_id) throw new Error("음표로 바꾼 악보가 있어야 편곡할 수 있습니다.");
      const [xml, info] = await Promise.all([getText(`/versions/${row.version_id}/xml`), get<{ analysis: { melody: number; accomp: number[]; parts: { hidden: boolean; duplicate?: number }[] }; lines: SymbolLine[] }>(`/versions/${row.version_id}/info`)]);
      if (live) setData({ row, xml, score: readScore(xml), melody: Math.max(0, info.analysis.melody ?? 0), lines: info.lines ?? [], accomp: info.analysis.accomp ?? [], hide: (info.analysis.parts ?? []).flatMap((p, i) => (i !== info.analysis.melody && (row.parts?.[i]?.hidden ?? (p.hidden || (p.duplicate ?? -1) >= 0)) ? [i] : [])) });
    })().catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [id]);
  if (!data) return <Page title="편곡" back="/arrange">{err ? <Failed message={err} /> : <Loading />}</Page>;
  return <Studio key={id} {...data} to={query.get("to") ?? ""} />;
}

type View = "both" | "new" | "old";
type Tab = "tone" | "parts" | "hints" | "check";
const order: Family[] = ["haegum", "bowed", "wind", "keys", "fret", "voice"];
const later = [["slur", "bow"], ["finger", "tab"]] as const;
function Studio({ row, xml, score, melody, lines, accomp, hide, to }: Loaded & { to: string }) {
  const phone = usePhone(), nav = useNavigate(), pf = usePrefs(), own = (pf.profiles ?? {}) as Record<string, Partial<Profile>>, list = useMemo(() => allProfiles(own), [own]);
  const parts = accomp.length ? accomp : score.parts.map((_, i) => i).filter((i) => i !== melody);
  const start = useCallback((p: Profile): Spec => ({ ...specFor(p, melody, parts, score), dropLines: p.id === "haegum" ? [] : lines.filter((l) => l.part === melody && l.role === "fingering").map((l) => l.line) }), [score, melody]);
  const [spec, setSpec] = useState<Spec>(() => start(list.find((p) => p.id === to) ?? list.find((p) => p.id === "cello")!)), [view, setView] = useState<View>("both"), [side, setSide] = useState<"a" | "b">("b"), [bar, setBar] = useState(0), [zoom, setZoom] = useState(phone ? 0.75 : 0.8), [set2, setSet2] = useState(phone ? false : true), [profile, setProfile] = useState<Profile | null>(null), [saving, setSaving] = useState<null | "ask" | "busy">(null), [err, setErr] = useState(""), [level, setLevel] = useState({ me: 1, back: 0.6 });
  const [tab, setTab] = useState<Tab>("tone"), [sel, setSel] = useState<string | null>(null), [note, setNote] = useState(""), [hv, setHv] = useState<HintView>({ kinds: kindsOf(spec.profile), all: false });
  // 음높이가 바뀌면 짚는 자리가, 박이 바뀌면 활과 숨이 달라진다. 넣었던 후보를 비우고 다시 고르게 한다
  const put = (p: Partial<Spec>) => {
    const tone = ["key", "sound"].some((k) => k in p && p[k as "key"] !== spec[k as "key"]), beat = "ease" in p || "keepBars" in p || "split" in p, gone = Object.keys(spec.picks).filter((k) => (tone && later[1].some((x) => k.startsWith(`${x}:`))) || (beat && later[0].some((x) => k.startsWith(`${x}:`))));
    if (gone.length && !p.picks) { setNote(`${tone ? "음높이" : "박"}가 바뀌어 넣었던 ${tone ? "운지" : "활"} ${gone.filter((k) => spec.picks[k]).length}개를 비웠습니다. 새 후보를 다시 살펴보세요.`); p = { ...p, picks: Object.fromEntries(Object.entries(spec.picks).filter(([k]) => !gone.includes(k))) }; } else if (!p.picks) setNote("");
    setSpec((s) => ({ ...s, ...p }));
  };
  const choose = (p: Profile, keep: Partial<Spec> = {}) => { setSpec({ ...start(p), given: spec.given, ...keep }); setHv((v) => ({ ...v, kinds: kindsOf(p) })); setSel(null); setNote(""); };
  useTitle(`${row.piece_title} 편곡`);
  const made = useMemo(() => { try { const r = arrange(xml, spec); return { ...r, score: readScore(r.xml), error: "" }; } catch (e) { return { error: (e as Error).message } as { error: string } & { [K in keyof Arranged | "score"]?: undefined }; } }, [xml, spec]);
  const plain = useMemo(() => { if (!hide.length) return { xml, score }; const x = without(xml, hide); return { xml: x, score: readScore(x) }; }, [xml, score, hide]);
  const old = useRef<SheetHandle>(null), fresh = useRef<SheetHandle>(null);

  // 두 판은 음표 id 가 같아 같은 마디, 같은 음에 함께 불이 들어온다
  const lineOf = (s: Score) => buildTimeline(s, 0, s.measures.length - 1);
  const a = useMemo(() => lineOf(score), [score]), b = useMemo(() => (made.score ? lineOf(made.score) : a), [made.score, a]);
  const stage = useTransport(), cur = useRef<{ side: "a" | "b" }>({ side: "b" }), playing = stage.state === "playing";
  const go = (s: "a" | "b", from: number) => {
    const line = s === "a" ? a : b, sc = s === "a" ? score : made.score!, first = line.visits.find((v) => v.measure === from)?.sec ?? 0, me = s === "a" ? melody : 0;
    cur.current = { side: s }; setSide(s);
    const vols = Object.fromEntries(sc.parts.map((_, i) => [i, i === me || (s === "b" && i <= (made.made?.filter((m) => m.how !== "move").length ?? 0)) ? level.me : spec.parts.includes(i) || s === "b" ? level.back : 0])), tones = Object.fromEntries(sc.parts.map((p, i) => [i, s === "a" ? timbreOf(i === melody ? p.program ?? 110 : p.program) : timbreOf(i === 0 ? spec.program : p.program)]));
    void stage.start(planPhases(line, { ...defaultPlan, mode: "listen", click: false, bpm: line.baseBpm, parts: vols, tones }, first), new Set(line.notes.map((n) => n.midi)));
  };
  const swap = (s: "a" | "b") => { if (playing) go(s, bar); else setSide(s); };
  const light = (ids: string[], m: number) => { old.current?.light(ids, m); fresh.current?.light(ids, m); };
  useEffect(() => {
    if (!playing) return;
    let raf = 0, lit = "";
    const step = () => { const p = stage.t.position(); if (p?.phase.line) { const s = p.phase.origin + p.t + 0.02, v = p.phase.line.visits.findLast((x) => x.sec <= s) ?? p.phase.line.visits[0], on = p.phase.line.notes.filter((n) => n.sec <= s && n.sec + n.durSec > s).flatMap((n) => n.ids), k = on.join(); if (k !== lit) { lit = k; light(on, v.measure); setBar(v.measure); } } raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, stage.t]);
  useEffect(() => { if (stage.state !== "idle") stage.stop(); }, [spec]); // 설정을 바꾸면 소리와 악보가 어긋나지 않게 멈춘다
  const at = (m: number) => { setBar(m); light([], m); if (playing) go(side, m); };

  const save = async (o: { title: string; what: "score" | number }) => {
    setSaving("busy"); setErr("");
    try {
      const x = o.what === "score" ? made.xml! : partOnly(made.xml!, o.what), semis = spec.key + spec.sound;
      const s = await api<Row>("POST", "/arrangements", { version_id: row.version_id, title: o.title.trim(), instrument: spec.profile.id, shift: semis, xml: x, settings: { profile: spec.profile.id, sound: spec.sound, clef: spec.clef, write: spec.write, timbre: spec.program, key: spec.key, parts: spec.parts, moveAll: spec.moveAll, level: spec.ease, harmony: spec.add.join(","), hands: spec.hands.from, breath: spec.breath, taken: Object.values(spec.picks).filter(Boolean).length, made: made.made } });
      const blank = o.what === "score" && spec.given.some((g) => !g.from);
      nav(blank ? `/edit/${s.id}` : `/practice/${s.id}`);
    } catch (e) { setErr((e as Error).message); setSaving(null); }
  };
  const name = `${spec.profile.name}판${spec.key ? ` ${spec.key > 0 ? "+" : ""}${spec.key}` : ""}`, warns = made.warns ?? [], flagged = useMemo(() => [...new Set(warns.map((w) => w.measure))], [warns]);
  const dirty = JSON.stringify({ ...spec, profile: 0 }) !== JSON.stringify({ ...start(spec.profile), profile: 0 });

  const bars = (m: number) => score.measures[m]?.label ?? String(m + 1), hints = made.hints ?? [], taken = Object.values(spec.picks).filter(Boolean).length, open = hints.filter((h) => shown(h, hv) && spec.picks[h.id] === undefined);
  const over = useMemo(() => { const m = new Map<string, Over>(); for (const h of open) if (h.kind !== "slur" || !m.has(h.note)) m.set(h.note, { text: m.has(h.note) ? `${h.mark} ${m.get(h.note)!.text}` : h.mark, tone: "ask", note: h.name }); return m; }, [made, hv]);
  const heard = useMemo(() => new Map((made.score?.notes ?? []).filter((n) => n.midi !== null).map((n) => [n.id, { midi: n.midi!, measure: n.measure }])), [made.score]);
  const instrument = <>
    <section className="pane-sec grid gap-2"><h2>악기</h2>
      <select className="field" aria-label="악기" value={spec.profile.id} onChange={(e) => (e.target.value === "+" ? setProfile({ ...spec.profile, id: `own-${Date.now().toString(36)}`, name: "", own: true, family: spec.profile.family === "haegum" ? "bowed" : spec.profile.family, strings: spec.profile.strings }) : choose(list.find((p) => p.id === e.target.value)!))}>{order.map((f) => { const l = list.filter((p) => p.family === f); return l.length > 0 && <optgroup key={f} label={familyNames[f]}>{l.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>; })}<option value="+">목록에 없는 악기 더하기</option></select>
      <p className="flex items-center justify-between text-sm text-muted"><span>편한 음역 {midiText(spec.profile.low)}~{midiText(spec.profile.high)}</span><button className="underline" onClick={() => setProfile(spec.profile)}>고치기</button></p>
      {made.low != null && <p className="text-sm">이 판의 음역 <b>{midiText(made.low)}~{midiText(made.high!)}</b></p>}
      <Check label="처음 배우는 범위로 살피기" hint={`${midiText(spec.profile.easy[0])}~${midiText(spec.profile.easy[1])}`} on={spec.easy} onChange={(easy) => put({ easy })} />
    </section>
    <section className="pane-sec grid gap-2"><h2>소리 높이</h2>
      <Stepper label="선율 옥타브" value={spec.sound / 12} min={-3} max={3} onChange={(v) => put({ sound: Math.round(v) * 12 })} />
      <Stepper label="조옮김" value={spec.key} min={-11} max={11} unit="반음" onChange={(v) => put({ key: Math.round(v) })} />
      {spec.key !== 0 && <Check label="반주와 코드도 함께 옮기기" on={spec.moveAll} onChange={(moveAll) => put({ moveAll })} />}
    </section>
    <section className="pane-sec grid gap-2"><h2>적는 방법</h2>
      <label className="grid gap-1 text-sm">음자리표<select className="field" value={spec.clef} onChange={(e) => put({ clef: e.target.value as Clef })}>{Object.entries(clefNames).filter(([k]) => k !== "TAB" || spec.profile.family === "fret").map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
      {spec.clef !== "TAB" && <Stepper label="소리보다 높게 적기" value={spec.write} min={-24} max={24} unit="반음" onChange={(v) => put({ write: Math.round(v) })} />}
      <label className="grid gap-1 text-sm">들려주는 소리<select className="field" value={spec.program} onChange={(e) => put({ program: Number(e.target.value) })}>{list.filter((p, i) => list.findIndex((x) => x.program === p.program) === i).map((p) => <option key={p.id} value={p.program}>{p.name}</option>)}</select></label>
      <p className="text-sm text-muted">여기를 바꿔도 실제 음높이는 그대로입니다.</p>
    </section>
  </>;
  const voices = <>
    <section className="pane-sec grid gap-2"><h2>난이도</h2>
      <select className="field" aria-label="난이도" value={spec.ease} onChange={(e) => put({ ease: e.target.value as Ease, keepBars: [] })}>{Object.entries(easeNames).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
      {spec.ease !== "same" && (made.eased?.length || spec.keepBars.length ? <><p className="text-sm">쉽게 바꾼 마디 {made.eased?.length ?? 0}개. 원래대로 둘 마디는 되돌리세요.</p><ul className="max-h-48 overflow-auto border-t border-line text-sm" data-testid="eased">{[...(made.eased ?? []), ...spec.keepBars].sort((x, y) => x - y).map((m) => { const kept = spec.keepBars.includes(m); return <li key={m} className="flex items-center justify-between border-b border-line py-1"><button className="hover:underline" onClick={() => at(m)}>{bars(m)}마디</button><button className="btn btn-small" onClick={() => put({ keepBars: kept ? spec.keepBars.filter((x) => x !== m) : [...spec.keepBars, m] })}>{kept ? "쉽게" : "원래대로"}</button></li>; })}</ul></> : <p className="text-sm text-muted">이 곡에는 줄일 음이 없습니다.</p>)}
    </section>
    {spec.profile.family === "keys" && <HandsPanel made={made.hints && (made as Arranged)} spec={spec} score={score} sel={sel} notes={heard} melody={melody} bars={bars} onPut={put} onGo={(m) => at(m)} />}
    <section className="pane-sec grid gap-2"><h2>성부</h2>
      <Check label="화음을 두 파트로 나누기" on={spec.split} onChange={(split) => put({ split })} />
      {score.notes.some((n) => n.part === melody && n.staff > 1) && spec.profile.family !== "keys" && <Check label="아랫줄을 반주로 남기기" on={spec.lower} onChange={(lower) => put({ lower })} />}
      {score.parts.length > 1 && <><p className="mt-1 text-sm">함께 남길 파트</p>{score.parts.map((p, i) => i !== melody && <Check key={i} label={p.name} on={spec.parts.includes(i)} onChange={(v) => put({ parts: v ? [...spec.parts, i].sort((x, y) => x - y) : spec.parts.filter((x) => x !== i) })} />)}</>}
      <p className="text-sm">새 성부 더하기</p>
      {(Object.keys(harmonyNames) as Harmony[]).map((h) => <Check key={h} label={harmonyNames[h]} on={spec.add.includes(h)} onChange={(v) => put({ add: v ? [...spec.add, h] : spec.add.filter((x) => x !== h) })} />)}
    </section>
    <GivenPanel given={spec.given} onChange={(given) => put({ given })} />
    {made.made && made.made.length > 1 && <section className="pane-sec"><h2>이 판의 파트</h2><ul className="grid gap-1 text-sm" data-testid="made">{made.made.map((m) => <li key={m.part} className="flex justify-between gap-2"><span>{m.part}</span><span className={`badge ${m.how === "new" || m.how === "blank" ? "badge-warn" : ""}`}>{howNames[m.how]}</span></li>)}</ul></section>}
  </>;
  const settings = <div className="flex min-h-full flex-col">
    <div className="tabs sticky top-0 z-10" role="tablist" aria-label="편곡 설정">{([["tone", "악기와 높이"], ["parts", "성부"], ["hints", "연주 후보"], ["check", `확인 ${flagged.length}`]] as const).map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className="!px-2" onClick={() => setTab(k)}>{n}</button>)}</div>
    {note && <p className="m-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="status">{note}</p>}
    {tab === "tone" && instrument}{tab === "parts" && voices}
    {tab === "hints" && (made.hints ? <HintPanel made={made as Arranged} spec={spec} view={hv} onView={setHv} sel={sel} at={bar} bars={bars} onPut={put} onGo={(m) => at(m)} /> : <div className="p-4"><Failed message={made.error} /></div>)}
    {tab === "check" && <section className="pane-sec grid gap-1"><h2>확인할 마디 {flagged.length || "없음"}</h2><ul className="text-sm" data-testid="warns">{warns.slice(0, 120).map((w, i) => <li key={i}><button className="w-full rounded px-1 py-1 text-left hover:bg-tint" onClick={() => at(w.measure)}>{w.text}</button></li>)}</ul></section>}
    {dirty && <div className="p-4"><button className="btn w-full" onClick={() => choose(spec.profile, { given: [] })}><Icon name="undo" size={18} />이 악기의 처음 설정으로</button></div>}
  </div>;
  const sheet = (k: "a" | "b") => { const x = k === "a" ? plain.xml : made.xml, s = k === "a" ? plain.score : made.score; return <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={k === "a" ? "원본" : name}><h2 className="flex h-8 flex-none items-center justify-between gap-2 border-b border-line bg-side px-3 text-sm"><span>{k === "a" ? `원본: ${row.title}` : name}</span><button className={`rounded px-2 text-xs ${side === k ? "bg-blue text-white" : "text-muted"}`} aria-pressed={side === k} onClick={() => swap(k)}>{side === k ? "이 판 듣기" : "듣기로"}</button></h2><div className="min-h-0 flex-1">{x && s ? <Sheet ref={k === "a" ? old : fresh} xml={x} score={s} zoom={zoom} show={[]} marks={[]} hwang={pf.hwang} follow flagged={k === "b" ? flagged : undefined} over={k === "b" && tab === "hints" ? over : undefined} selected={k === "b" && sel ? [sel] : undefined} range={{ from: bar, to: bar }} onMeasure={at} onNote={(n) => { const m = s.notes.find((q) => q.id === n)?.measure; if (m !== undefined) at(m); if (k === "b") setSel(n); }} /> : <div className="p-4"><Failed message={made.error} /></div>}</div></section>; };
  const player = <>
    <button className="playbtn" aria-label={playing ? "일시정지" : "듣기"} disabled={!made.score} onClick={() => { if (playing) stage.pause(); else go(side, bar); }}><Icon name={playing ? "pause" : "play"} size={24} /></button>
    <div className="flex overflow-hidden rounded-lg border border-edge" role="group" aria-label="번갈아 듣기">{(["a", "b"] as const).map((k) => <button key={k} className="min-h-9 px-3 text-sm font-semibold aria-pressed:bg-blue aria-pressed:text-white phone:min-h-11" aria-pressed={side === k} onClick={() => swap(k)}>{k === "a" ? "원본" : phone ? "새 판" : name}</button>)}</div>
  </>;
  const modals = <>
    {profile && <EditProfile p={profile} fresh={!list.some((p) => p.id === profile.id)} onClose={() => setProfile(null)} onSave={(p) => { setPrefs({ profiles: { ...own, [p.id]: p } }); setProfile(null); choose(p, { key: spec.key }); }} onReset={() => { const { [profile.id]: _, ...rest } = own; setPrefs({ profiles: rest }); setProfile(null); choose(profiles.find((x) => x.id === profile.id) ?? profiles.find((x) => x.id === "cello")!); }} />}
    {saving && made.score && <SaveAs busy={saving === "busy"} err={err} open={kindsOf(spec.profile).length && taken ? open.length : 0} blank={spec.given.some((g) => !g.from)} name={`${row.piece_title} ${name}`} parts={made.score.parts.map((p) => p.name)} onSave={(o) => void save(o)} onClose={() => setSaving(null)} />}
  </>;
  if (phone) return (
    <div className="bench" data-panel="closed">
      <header className="bench-top"><button className="iconbtn" aria-label="돌아가기" onClick={() => nav(`/pieces/${row.piece_id}`)}><Icon name="back" /></button><h1 className="song min-w-0 flex-1 truncate text-base">{row.piece_title}</h1><button className="iconbtn" aria-label="편곡 설정" onClick={() => setSet2(true)}><Icon name="tools" /></button><button className="btn btn-small btn-primary" disabled={!made.score} onClick={() => setSaving("ask")}>저장</button></header>
      <section className="bench-sheet flex flex-col">{sheet(side)}</section>
      <footer className="bench-bar gap-2 px-3">{player}<StripMap score={side === "a" ? score : made.score ?? score} part={side === "a" ? melody : 0} now={bar} onPick={at} /></footer>
      {set2 && <Modal title="편곡 설정" onClose={() => setSet2(false)}><div className="-mx-5">{settings}</div></Modal>}{modals}
    </div>
  );
  return (
    <main className="desk">
      <header className="desk-bar"><Link className="iconbtn" aria-label="곡으로" to={`/pieces/${row.piece_id}`}><Icon name="back" size={20} /></Link><h1 className="song">{row.piece_title}</h1><span className="text-sm text-muted">{spec.profile.name} 편곡</span><span className="flex-1" />
        <Chips label="보기" options={[["both", "나란히"], ["old", "원본만"], ["new", "새 판만"]]} value={view} onChange={setView} />
        <button className="iconbtn" aria-label="악보 작게" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}>−</button><button className="iconbtn" aria-label="악보 크게" onClick={() => setZoom((z) => Math.min(2, z + 0.1))}>＋</button>
        <button className="iconbtn" aria-label="편곡 설정 칸" title="편곡 설정 칸" aria-pressed={set2} onClick={() => setSet2(!set2)}><Icon name="tools" size={18} /></button><button className="btn btn-primary" disabled={!made.score} onClick={() => setSaving("ask")}>새 악보로 저장</button></header>
      <div className="desk-panes" style={{ "--right": "312px" } as React.CSSProperties}>
        <div className="flex min-w-0 flex-1">{view !== "new" && sheet("a")}{view === "both" && <i className="w-px flex-none bg-edge" />}{view !== "old" && sheet("b")}</div>
        {set2 && <aside className="pane pane-right" aria-label="편곡 설정">{settings}</aside>}
      </div>
      <footer className="desk-foot">{player}<StripMap score={side === "a" ? score : made.score ?? score} part={side === "a" ? melody : 0} now={bar} weak={side === "b" ? flagged : undefined} onPick={at} /><span className="w-20 text-right text-sm tabular-nums">{score.measures[bar]?.label}마디</span>
        <label className="flex items-center gap-2 text-sm">반주<input type="range" className="w-24 accent-blue" aria-label="반주 음량" min={0} max={1} step={0.1} value={level.back} onChange={(e) => setLevel({ ...level, back: Number(e.target.value) })} /></label></footer>
      {stage.notice && <p className="fixed bottom-16 left-1/2 -translate-x-1/2 rounded-lg bg-warn-soft px-4 py-2 text-sm text-warn" role="status">{stage.notice}</p>}
      {modals}
    </main>
  );
}
