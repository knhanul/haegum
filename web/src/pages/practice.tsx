import { timbreOf, timbreNames, type Timbre } from "../audio/sounds";
import { FingerDesk } from "../components/finger-desk";
import { StripMap } from "../components/strip-map";
import { useRemote, useStand, type Stand } from "../lib/link";
import type { Analysis, SymbolLine } from "../lib/shop";
import { melodyFirst, partOnly, without, wordless, transposeAll as transpose } from "../music/arrange";
import { SongSection } from "../components/song-row";
import { useSongs } from "../lib/use-songs";
import { useFingers } from "../practice/use-fingers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { micText } from "../audio/mic";
import { fingText, Fingerboard, nameOf } from "../components/fingerboard";
import { JeongganView } from "../components/jeonggan-view";
import { PageSheet } from "../components/page-sheet";
import { PitchMeter } from "../components/pitch-meter";
import { Sheet, type SheetHandle } from "../components/sheet";
import { BenchPanel, Pill } from "../components/tool";
import { usePhone } from "../lib/phone";
import { Check, Chips, Failed, Icon, Loading, Modal, Stepper, useTitle } from "../components/ui";
import { api, get, getText, useGet } from "../lib/api";
import { clock } from "../lib/format";
import { useKeys, useWakeLock } from "../lib/keys";
import { latency, presets, setPrefs, showNames, usePrefs, type Show } from "../lib/prefs";
import type { Annotation, Doc, PieceDetail, Score as ScoreRow } from "../lib/types";
import { fingerings } from "../music/haegum";
import { jangdans, sobak, type Jangdan } from "../music/jangdan";
import { jeongganTimeline, type Jeonggan } from "../music/jeonggan";
import { readScore, type Score } from "../music/model";
import { noteName } from "../music/names";
import { buildTimeline, type Timeline } from "../music/timeline";
import { defaultPlan, modeNames, roundBpm, roundPiano, roundsOf, type Mode, type Plan } from "../practice/phase";
import { useBench, type Accompany, type Bench } from "../practice/use-bench";
import { clipPath, isClip } from "../practice/follow";
import { useMarks, type Marks } from "../practice/use-marks";

const modeTips: Record<Mode, string> = {
  listen: "피아노 시범을 한 번 듣습니다.", together: "피아노와 함께 켭니다.", answer: "시범을 듣고, 피아노가 멈추면 혼자 따라 켭니다.",
  single: "한 음을 듣고 맞게 켜면 다음 음으로 갑니다.", alone: "피아노 없이 메트로놈에 맞춰 켭니다.", perform: "악보를 가리고 처음부터 끝까지 한 번에 켭니다.",
};
type Tab = "play" | "pitch" | "jangdan" | "finger" | "lesson" | "memo";
/** 해금 악보에만 뜻이 있는 표시. 다른 악기 악보에서는 숨긴다 */
const only: Show[] = ["finger", "string", "bow", "yul", "position", "ornament"];
const tabs: [Tab, string][] = [["play", "연주"], ["pitch", "음정"], ["jangdan", "장단"], ["finger", "운지"], ["lesson", "강의"], ["memo", "메모"]];

export default function PracticePage({ jeonggan }: { jeonggan?: boolean }) {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const [data, setData] = useState<{ piece: PieceDetail | null; row: ScoreRow | null; doc: Doc<Jeonggan> | null; xml: string | null; mute: number[]; hide: number[]; words: string[] } | null>(null);
  const [error, setError] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null); setError("");
    (async () => {
      const doc = jeonggan ? await get<Doc<Jeonggan>>(`/docs/${id}`) : null, row = jeonggan ? null : await get<ScoreRow>(`/scores/${id}`), pid = doc?.piece_id ?? row?.piece_id;
      const [piece, raw, info] = await Promise.all([pid ? get<PieceDetail>(`/pieces/${pid}`) : null, row?.version_id ? getText(`/versions/${row.version_id}/xml`) : null, row?.version_id ? get<{ analysis: Analysis; lines?: SymbolLine[] }>(`/versions/${row.version_id}/info`).catch(() => null) : null]);
      const melody = info?.analysis?.melody ?? 0, words = (info?.lines ?? []).filter((l) => l.part === melody && (l.role === "lyric" || (l.role === "unknown" && l.hint === "lyric"))).map((l) => l.line.replace("lyric:", "")), xml = raw && melodyFirst(raw, melody), order = [melody, ...(info?.analysis?.parts ?? []).map((_, i) => i).filter((i) => i !== melody)];
      // 같은 가락을 겹쳐 적은 파트처럼 기본으로 끄는 반주는 처음부터 소리 내지 않는다
      const mute = info?.analysis?.accomp ? order.flatMap((p, i) => (i > 0 && (row?.parts?.[p]?.mute ?? !info.analysis.accomp.includes(p)) ? [i] : [])) : [], hide = order.flatMap((p, i) => (i > 0 && (row?.parts?.[p]?.hidden ?? spare(info?.analysis?.parts[p])) ? [i] : []));
      if (live) setData({ piece, row, doc, xml, mute, hide, words });
    })().catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [id, jeonggan, n]);
  if (error) return <main className="p-6"><Failed message={error} retry={() => setN((v) => v + 1)} /><Link className="btn mt-4" to="/scores">악보실</Link></main>;
  if (!data) return <main className="p-6"><Loading what="연습 화면을 여는 중입니다" /></main>;
  if (data.row && !data.xml) return <PageSheet key={id} row={data.row} piece={data.piece!} />;
  return <BenchPage key={id} {...data} params={params} />;
}

/** 원본에서 숨겼거나 다른 파트와 똑같은 파트는 처음에 보이지 않는다. 곡의 성부 설정에서 다시 켤 수 있다 */
const spare = (p?: { hidden: boolean; duplicate?: number }) => !!p && (p.hidden || (p.duplicate ?? -1) >= 0);
interface Data { piece: PieceDetail | null; row: ScoreRow | null; doc: Doc<Jeonggan> | null; xml: string | null; mute: number[]; hide: number[]; words: string[] }
function BenchPage({ piece, row, doc, xml, mute, hide, words, params }: Data & { params: URLSearchParams }) {
  const pf = usePrefs(), phone = usePhone(), [sheetOpen, setSheetOpen] = useState<null | PlayPart>(null);
  const nav = useNavigate();
  const [semis, setSemis] = useState(0);
  const parsed = useMemo<{ xml: string; score: Score } | { error: string } | null>(() => { if (!xml) return null; try { const x = transpose(xml, semis); return { xml: x, score: readScore(x) }; } catch (e) { return { error: (e as Error).message }; } }, [xml, semis]);
  const score = parsed && "score" in parsed ? parsed.score : null;
  const unit = doc ? "각" : "마디", count = doc ? doc.data.columns.length : score?.measures.length ?? 0;
  const label = useCallback((i: number) => (doc ? String(i + 1) : score?.measures[i]?.label ?? String(i + 1)), [doc, score]);
  const q = (k: string) => { const v = params.get(k); return v !== null && /^\d+$/.test(v) ? Math.min(count - 1, Number(v)) : null; };
  const last = piece?.state.last && (piece.state.last.score_id === row?.id || piece.state.last.doc_id === doc?.id) ? piece.state.last : null;
  const [range, setRangeState] = useState<{ from: number; to: number }>(() => { const from = q("from"), to = q("to"); return from !== null ? { from, to: Math.max(from, to ?? from) } : last?.from !== undefined && last.to !== undefined && last.to < count ? { from: last.from, to: last.to } : { from: 0, to: Math.max(0, count - 1) }; });
  const whole = range.from === 0 && range.to === count - 1;
  const rangeLabel = whole ? "전체" : range.from === range.to ? `${label(range.from)}${unit}` : `${label(range.from)}~${label(range.to)}${unit}`;
  const [line, lineError] = useMemo<[Timeline | null, string]>(() => { try { return [doc ? jeongganTimeline(doc.data, range.from, range.to) : score ? buildTimeline(score, range.from, range.to) : null, ""]; } catch (e) { return [null, (e as Error).message]; } }, [doc, score, range]);
  const [plan, setPlanState] = useState<Plan>(() => { const s = piece?.state.plan as Partial<Plan> | undefined; return { ...defaultPlan, ...s, parts: s?.parts && Object.keys(s.parts).length ? s.parts : Object.fromEntries(mute.map((i) => [i, 0])) }; });
  const setPlan = useCallback((p: Partial<Plan>) => setPlanState((v) => ({ ...v, ...p })), []);
  const base = Math.round(line?.baseBpm ?? 80), full = useMemo<Plan>(() => ({ ...plan, bpm: plan.bpm || last?.bpm || base, ramp: { ...plan.ramp, target: plan.ramp.target || base }, tones: score && (pf.tones || Object.keys(plan.voices ?? {}).length) ? Object.fromEntries(score.parts.map((p, i) => [i, plan.voices?.[i] ?? (pf.tones ? timbreOf(p.program) : "piano")])) : undefined }), [plan, base, last, pf.tones, score]);
  const bowed = !row?.instrument || row.instrument === "haegum";
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) || "play");
  const [panel, setPanel] = useState(() => innerWidth >= 900);
  const [picking, setPicking] = useState<null | "from" | "to">(null);
  const noteId = params.get("note") ?? "", [selected, setSelected] = useState<string[]>(noteId ? [noteId] : []);
  const solo = !!score && score.parts.length > 1 && (pf.solo ?? phone), seen = useMemo(() => { if (!parsed || !("score" in parsed)) return null; if (!solo && !hide.length && pf.lyrics !== false) return parsed; let x = solo ? partOnly(parsed.xml, 0) : without(parsed.xml, hide); if (pf.lyrics === false) x = wordless(x, words); return { xml: x, score: readScore(x) }; }, [parsed, solo, hide, pf.lyrics]);
  const wideLow = phone && matchMedia("(orientation: landscape)").matches, fingers = useFingers(row?.version_id ?? null, !!row && !doc);
  const [multi, setMulti] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [hangul, setHangul] = useState(false);
  const [acc, setAcc] = useState<Accompany | null>(null);
  const sheet = useRef<SheetHandle>(null), root = useRef<HTMLDivElement>(null);
  const marks = useMarks(row?.id ?? null, row?.version_id ?? null);
  const title = piece?.title ?? doc?.name ?? row?.title ?? "";
  useTitle(`${title} 연습`);
  // 근거에서 넘어왔으면 그 음이 있는 마디를 펼쳐 보인다
  useEffect(() => { const m = score?.notes.find((n) => n.id === noteId)?.measure; if (m === undefined) return; const t = setTimeout(() => sheet.current?.light([noteId], m), 900); return () => clearTimeout(t); }, [noteId, !!score]);

  const songs = useSongs(row, score, line, semis);
  const style = doc ? "gugak" : piece?.genre.includes("산조") || piece?.form.includes("산조") ? "gugak" : piece ? "song" : "basic";
  const b = useBench({
    song: songs.play, line, plan: full, setPlan, view: sheet, accompany: acc, analyze: tab === "pitch" || full.record !== "none", title: `${title} ${rangeLabel}`, style,
    log: { activity: doc ? "jeonggan" : "score", piece_id: piece?.id ?? null, score_id: row?.id ?? null, mode: full.mode, range: { from: range.from, to: range.to, label: rangeLabel } },
    backing: (bpm) => (row?.version_id && score && score.parts.length > 1 ? { version_id: row.version_id, bpm, from: range.from, to: range.to, parts: score.parts.map((_, i) => i).filter((i) => i > 0 && (full.parts[i] ?? 1) > 0) } : undefined),
    rangeInfo: { from: range.from, to: range.to, label: rangeLabel }, measureOf: (nid) => score?.notes.find((n) => n.id === nid)?.measure,
  });
  const { stage } = b;
  const active = stage.state !== "idle";
  useWakeLock(stage.state === "playing" || b.recording);

  const setRange = (from: number, to: number) => { b.stop(); b.setStartAt(0); setRangeState({ from: Math.min(from, to), to: Math.max(from, to) }); };
  // 마지막 연습 상태를 곡에 남겨 홈에서 이어 연습한다
  const state = useRef(piece?.state ?? {});
  useEffect(() => {
    if (!piece) return;
    const t = setTimeout(() => {
      state.current = { ...state.current, plan: { ...plan, bpm: full.bpm }, last: { ...(row ? { score_id: row.id } : { doc_id: doc!.id }), from: range.from, to: range.to, label: rangeLabel, bpm: full.bpm, mode: full.mode, at: Date.now() } };
      api("PATCH", `/pieces/${piece.id}`, { state: state.current, ...(stage.state === "playing" && !piece.practicing ? { practicing: true } : {}) }).catch(() => {});
    }, 1200);
    return () => clearTimeout(t);
  }, [range, plan, stage.state === "playing"]);

  const pick = (m: number) => {
    if (picking === "from") { setRange(m, Math.max(m, range.to)); setPicking("to"); return true; }
    if (picking === "to") { setRange(range.from, m); setPicking(null); return true; }
    return false;
  };
  const toMeasure = (m: number) => { const v = line?.visits.find((x) => x.measure === m); if (v) { b.jump(v.sec); if (!active) sheet.current?.light([], m); } };
  const hideNow = pf.preset === "memory" || full.mode === "perform";
  const onNote = (nid: string, e: React.MouseEvent) => {
    const n = score?.notes.find((x) => x.id === nid);
    if (!n || pick(n.measure)) return;
    setSelected((s) => (multi || e.shiftKey ? (s.includes(nid) ? s.filter((x) => x !== nid) : [...s, nid]) : [nid]));
    const p = line?.notes.find((x) => x.ids.includes(nid));
    if (p) b.jump(p.sec); else toMeasure(n.measure);
  };
  const enterFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void root.current?.requestFullscreen?.().catch(() => {}); };
  const hold = (nid: string) => { const n = score?.notes.find((x) => x.id === nid); if (!n || n.midi === null) return; setSelected([nid]); setTab(bowed ? "finger" : "memo"); setPanel(true); };
  const toggleRepeat = () => setPlan({ rounds: full.rounds === 0 ? 3 : 0 });
  const reveal = () => { const m = b.measure >= 0 ? b.measure : range.from; sheet.current?.reveal(m); };
  const bpmNow = active && b.shown ? b.shown : full.bpm;
  useKeys(pf.keys, {
    play: () => void b.play(), stop: () => { if (active) b.stop(); }, prev: () => b.move(-1), next: () => b.move(1), repeat: toggleRepeat, slower: () => b.setBpm(bpmNow - 2), faster: () => b.setBpm(bpmNow + 2),
    record: () => void b.toggleRec(), full: enterFull, reveal, metronome: () => setPlan({ click: !full.click }),
  });

  // 연결한 휴대폰에 지금 상태를 알리고, 휴대폰의 단추를 그대로 받는다
  const far = useRemote(), pos = stage.state === "playing" ? stage.t.position() : null;
  const backs = score ? score.parts.map((_, i) => i).filter((i) => i > 0 && !mute.includes(i)) : []; // 휴대폰의 반주 크기는 끈 파트를 되살리지 않는다
  const stand: Stand | null = far.room?.host ? { page: "practice", title, piece_id: piece?.id ?? null, score_id: row?.id ?? null, version_id: row?.version_id ?? null, label: rangeLabel, from: range.from, to: range.to, bpm: bpmNow, base, playing: stage.state, mode: modeNames[full.mode], rounds: roundsOf(full), round: stage.phase?.round ?? 0, measure: stage.state === "playing" ? -1 : b.measure, click: full.click, recording: b.recording, last: (score?.measures.length ?? 1) - 1, accomp: backs.length ? Math.max(...backs.map((i) => plan.parts[i] ?? 1)) : songs.on ? pf.volumes.song : null, melody: (plan.parts[0] ?? 1) > 0, sec: pos?.phase.cursor ? pos.phase.origin + pos.t : 0, rate: pos?.phase.cursor ? pos.phase.rate * stage.t.rate : 0 } : null;
  useStand(stand, stage.phase?.round ?? 0, (c) => { switch (c.do) {
    case "play": if (stage.state !== "playing") void b.play(); break; case "pause": if (stage.state === "playing") void b.play(); break; case "stop": b.stop(); break; case "prev": b.move(-1); break; case "next": b.move(1); break;
    case "bpm": b.setBpm(Number(c.v)); break; case "repeat": toggleRepeat(); break; case "click": setPlan({ click: !full.click }); break; case "record": void b.toggleRec(); break;
    case "volume": if (songs.on) setPrefs({ volumes: { ...pf.volumes, song: Math.min(1, Math.max(0, Number(c.v) || 0)) } }); setPlan({ parts: { ...plan.parts, ...Object.fromEntries(backs.map((i) => [i, Math.min(1, Math.max(0, Number(c.v) || 0))])) } }); break;
    case "melody": setPlan({ parts: { ...plan.parts, 0: (plan.parts[0] ?? 1) > 0 ? 0 : 1 } }); break;
    case "page": sheet.current?.turn?.(Number(c.v) < 0 ? -1 : 1); break;
    case "range": if (Array.isArray(c.v) && score) { const top = score.measures.length - 1, [x, y] = c.v.map((n) => Math.min(top, Math.max(0, Math.round(Number(n) || 0)))); setRange(x, y); } break;
  } });
  const live = !b.mic.active && far.room?.host && far.pitch ? { hz: far.pitch.hz, midi: far.pitch.midi, cents: far.pitch.cents } : null, heard = live ? { ...b, live, mic: { ...b.mic, active: true } } : b;

  if (parsed && "error" in parsed) return <main className="p-6"><Failed message={parsed.error} /><Link className="btn mt-4" to={`/pieces/${piece?.id}`}>곡으로 돌아가기</Link></main>;
  if (!line) return <main className="p-6"><Failed message={lineError || "연주할 음이 없습니다."} /></main>;
  const here = `/${doc ? "jeonggan" : "practice"}/${doc?.id ?? row!.id}${doc ? "/practice" : ""}?from=${range.from}&to=${range.to}`;
  const p = stage.phase;
  const hint = picking ? `악보에서 ${picking === "from" ? "시작" : "끝"} ${unit}를 눌러 주세요.` : stage.notice || (row?.reviewed === false ? "자동 변환본입니다. 음과 박을 아직 확인하지 않았습니다." : semis ? `${Math.abs(semis)}반음 ${semis > 0 ? "올려" : "내려"} 연습 중입니다. 원본에 적은 운지와 줄은 맞지 않을 수 있습니다.` : "");
  return (
    <div ref={root} className="bench" data-panel={panel ? "open" : "closed"} data-playing={phone && stage.state === "playing" ? "yes" : undefined}>
      <header className="bench-top">
        <button className="iconbtn text-xl" aria-label="돌아가기" onClick={() => { const back = params.get("back"); nav(back?.startsWith("/") && !back.startsWith("//") ? back : piece ? `/pieces/${piece.id}` : "/scores"); }}>{phone ? <Icon name="back" /> : "←"}</button>
        <h1 className="song min-w-0 flex-1 truncate text-base sm:text-lg">{title}{row?.arranged_from && <span className="ml-2 font-sans text-sm font-semibold text-muted">{row.title.replace(title, "").trim() || row.title}</span>}</h1>{far.room?.host && far.phones > 0 && <span className="badge badge-good">휴대폰 연결됨</span>}
        {phone ? <button className="iconbtn" aria-label="악보 보기 설정" onClick={() => setViewOpen(true)}><Icon name="view" /></button> : <>
        <button className="btn btn-small max-w-36 truncate" aria-label={`연습 구간 ${rangeLabel}`} onClick={() => setRangeOpen(true)}>{rangeLabel}</button>
        <span className="hidden px-1 text-sm font-semibold text-muted tabular-nums sm:inline" data-testid="bpm">{bpmNow}BPM</span>
        <button className="btn btn-small" onClick={() => setViewOpen(true)}>{presets[pf.preset]?.name ?? "보기"}</button>
        <button className="iconbtn max-sm:hidden" aria-label="전체화면" title="전체화면" onClick={enterFull}><Icon name="full" /></button>
        <button className="iconbtn" aria-label="연습 도구" aria-pressed={panel} title="연습 도구" onClick={() => setPanel(!panel)}><Icon name="tools" /></button>
        </>}
      </header>

      {phone && <nav className="bench-chips strip" aria-label="연습 설정">
        <Pill name="구간" on={!whole} onClick={() => setRangeOpen(true)}>{rangeLabel}</Pill>
        <Pill name="빠르기" on={full.ramp.on} onClick={() => setSheetOpen("tempo")}>{String(full.bpm)}</Pill>
        <Pill name="방법" onClick={() => setSheetOpen("mode")}>{modeNames[full.mode]}</Pill>
        <Pill name="반복" onClick={() => setSheetOpen("repeat")}>{full.rounds === 0 ? "계속" : `${roundsOf(full)}회`}</Pill>
      </nav>}

      <section className="bench-sheet" aria-label="악보">
        {phone && active && <p className="pointer-events-none absolute right-2 bottom-2 z-10 rounded-full bg-solid/85 px-3 py-1 text-sm font-semibold text-white tabular-nums" role="status">{bpmNow}BPM{p?.round ? ` · ${p.round}${p.rounds ? `/${p.rounds}` : ""}회` : ""}{p?.label && ` · ${p.label}`}</p>}
        {doc ? <JeongganView ref={sheet} doc={doc.data} zoom={pf.zoom} hangul={hangul} range={whole ? null : range} hide={hideNow} follow={pf.follow} sol={pf.show.includes("solfege")} onCell={(c, k) => { if (pick(c)) return; const v = line.visits.find((x) => x.measure === c); if (v) b.jump(v.sec + line.toSec(k)); if (hideNow) sheet.current?.reveal(c); }} />
          : seen && <Sheet ref={sheet} xml={seen.xml} score={seen.score} flow={wideLow} over={semis || !bowed || !pf.show.includes("finger") ? undefined : fingers.over} onHold={hold} zoom={pf.zoom} show={bowed ? pf.show : pf.show.filter((x) => !only.includes(x))} marks={marks.marks} hwang={pf.hwang} follow={pf.follow} range={whole ? null : range} hide={hideNow ? range : null} selected={selected} onNote={onNote}
            onMeasure={(m) => { if (pick(m)) return; if (hideNow) sheet.current?.reveal(m); toMeasure(m); }} />}
        {hint && <p className="absolute inset-x-3 top-2 z-10 mx-auto w-fit max-w-[92%] rounded-xl bg-warn-soft px-4 py-2 text-sm font-semibold text-warn" role="status">{hint}{picking && <button className="ml-3 underline" onClick={() => setPicking(null)}>그만두기</button>}{!picking && !stage.notice && row?.reviewed === false && <Link className="ml-3 underline" to={`/edit/${row.id}`}>교정하기</Link>}</p>}
        {p && (p.kind === "count" || p.kind === "rest") && stage.state === "playing" && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center" role="status"><div className="pointer-events-auto rounded-3xl bg-solid/90 px-10 py-6 text-center text-white"><p className="text-lg font-semibold">{p.kind === "count" ? "예비 박" : "쉬는 시간"}</p><p className="text-6xl font-bold tabular-nums">{b.beat}</p><button className="mt-3 text-sm underline" onClick={b.stop}>멈추기</button></div></div>
        )}
        {b.summary && stage.state === "idle" && <SummaryCard b={b} onWeak={score ? () => { marks.add("weak", { m: range.from, to: range.to, b: 0 }, "취약"); } : undefined} />}
      </section>

      {panel && (
        <BenchPanel onClose={() => setPanel(false)}>
          <div className="flex flex-none overflow-x-auto border-b border-line px-1" role="tablist">{tabs.filter(([k]) => k !== "finger" || bowed).map(([k, name]) => <button key={k} role="tab" aria-selected={tab === k} className="tab flex-1 px-1.5 text-sm" onClick={() => setTab(k)}>{name}</button>)}</div>
          <div className="bench-panel-body" role="tabpanel">
            {tab === "play" && <PlayPanel song={row?.version_id && !doc ? <SongSection kit={songs} row={row} here={here} parts={score?.parts.length ?? 0} plan={full} setPlan={setPlan} onStop={() => { if (active) b.stop(); }} /> : undefined} part={phone ? "rest" : undefined} plan={full} setPlan={setPlan} base={base} parts={score?.parts ?? []} active={active} semis={semis} setSemis={score ? (v) => { b.stop(); setSemis(v); } : undefined} micState={b.mic.state} />}
            {tab === "pitch" && live && <p className="mb-3 rounded-lg bg-tint px-3 py-2 text-sm" role="status">연결한 휴대폰이 듣고 있습니다. 음정만 보이고, 박자는 판단하지 않습니다.</p>}
            {tab === "pitch" && <PitchPanel b={heard} plan={full} score={score} onGo={toMeasure} />}
            {tab === "jangdan" && <JangdanPanel acc={acc} setAcc={(v) => { setAcc(v); if (active) b.stop(); }} line={line} meter={score ? `${score.measures[range.from].beats}/${score.measures[range.from].beatType}` : `${doc!.data.per}정간`} suggested={piece?.jangdan || piece?.section_jang || ""} />}
            {tab === "finger" && bowed && score && row && <FingerDesk f={fingers} score={score} selected={selected} range={range} rangeLabel={rangeLabel} here={here} locked={!!semis} onGo={(m, i) => { setSelected([i]); sheet.current?.light([i], m); }} />}
            {tab === "finger" && bowed && <FingerPanel score={score} selected={selected} marks={marks} current={b.live?.midi ?? null} fifths={score?.measures[range.from]?.fifths ?? -2} locked={!!semis} />}
            {tab === "lesson" && <LessonPanel piece={piece} scoreId={row?.id ?? null} here={here} range={range} label={rangeLabel} />}
            {tab === "memo" && (score ? <MemoPanel score={score} marks={marks} selected={selected} setSelected={setSelected} multi={multi} setMulti={setMulti} range={range} rangeLabel={rangeLabel} go={toMeasure} setRange={setRange} /> : <p className="text-muted">정간보의 메모와 시김새는 <Link className="font-semibold text-blue-dark underline" to={`/jeonggan/${doc!.id}`}>정간보 편집</Link>에서 적습니다.</p>)}
          </div>
        </BenchPanel>
      )}

      {phone ? <footer className="bench-bar phone-bar">
        {active ? <button className="barbtn" aria-label="멈춤" onClick={b.stop}><Icon name="stop" />멈춤</button> : <button className="barbtn" aria-label={`이전 ${unit}`} onClick={() => b.move(-1)}><Icon name="prev" />이전</button>}
        <button className="barbtn rec" aria-pressed={b.recording} onClick={() => void b.toggleRec()}><Icon name="rec" fill={b.recording} />{b.recording ? "녹음 중" : "녹음"}</button>
        <button className="playbtn" aria-label={stage.state === "playing" ? "일시정지" : active ? "이어서 재생" : "연습 시작"} onClick={() => void b.play()} disabled={full.mode === "single"}><Icon name={stage.state === "playing" ? "pause" : "play"} size={32} /></button>
        {active ? <><button className="barbtn text-2xl!" aria-label="느리게" onClick={() => b.setBpm(bpmNow - 2)}>−</button><button className="barbtn text-2xl!" aria-label="빠르게" onClick={() => b.setBpm(bpmNow + 2)}>＋</button></>
          : <><button className="barbtn" aria-label={`다음 ${unit}`} onClick={() => b.move(1)}><Icon name="next" />다음</button><button className="barbtn" aria-label="연습 도구" aria-pressed={panel} onClick={() => setPanel(!panel)}><Icon name="tools" />도구</button></>}
      </footer> : <footer className="bench-bar">
        <button className="barbtn" aria-label={`이전 ${unit}`} onClick={() => b.move(-1)}><Icon name="prev" />이전</button>
        <button className="playbtn" aria-label={stage.state === "playing" ? "일시정지" : active ? "이어서 재생" : "연습 시작"} onClick={() => void b.play()} disabled={full.mode === "single"}><Icon name={stage.state === "playing" ? "pause" : "play"} size={30} /></button>
        <button className="barbtn" aria-label="멈춤" disabled={!active} onClick={b.stop}><Icon name="stop" />멈춤</button>
        <button className="barbtn" aria-pressed={full.rounds === 0} onClick={toggleRepeat} title="멈출 때까지 반복"><Icon name="repeat" />{roundsOf(full) === 0 ? "계속" : `${p?.round && active ? `${p.round}/` : ""}${roundsOf(full)}회`}</button>
        <span className="flex items-center gap-1 rounded-xl bg-tint px-1" role="group" aria-label="연습 속도">
          <button className="step border-0 bg-transparent" aria-label="느리게" onClick={() => b.setBpm(bpmNow - 2)}>−</button>
          <span className="w-10 text-center font-bold tabular-nums" aria-live="polite">{bpmNow}</span>
          <button className="step border-0 bg-transparent" aria-label="빠르게" onClick={() => b.setBpm(bpmNow + 2)}>＋</button>
        </span>
        <button className="barbtn rec" aria-pressed={b.recording} onClick={() => void b.toggleRec()}><Icon name="rec" fill={b.recording} />{b.recording ? "녹음 중" : "녹음"}</button>
        {score && <StripMap className="max-lg:hidden" score={score} range={whole ? null : range} now={b.measure >= 0 ? b.measure : undefined} tone={fingers.over.size || fingers.layer?.original.some((o) => o.role === "fingering") ? fingers.tone : undefined} weak={marks.marks.flatMap((a) => (a.kind === "weak" && a.anchor.m !== undefined ? [a.anchor.m] : []))} onPick={toMeasure} onRange={active ? undefined : setRange} />}
        <span className="hidden min-w-32 text-sm text-muted lg:block" role="status">{p ? `${p.label}${p.round ? ` · ${p.round}${p.rounds ? `/${p.rounds}` : ""}회` : ""}${p.piano && p.piano < 1 ? ` · 피아노 ${Math.round(p.piano * 100)}%` : ""}` : `${modeNames[full.mode]}`}</span>
      </footer>}

      {full.mode === "single" && <SingleNotes line={line} view={sheet} b={b} onLeave={() => setPlan({ mode: "together" })} />}
      {rangeOpen && <RangeModal drill={row?.version_id ? row.id : undefined} count={count} label={label} unit={unit} range={range} set={setRange} pick={() => { setPicking("from"); setRangeOpen(false); }} marks={marks.marks} piece={piece} onClose={() => setRangeOpen(false)} />}
      {sheetOpen && <Modal title={{ mode: "연습 방법", repeat: "반복과 쉬는 시간", tempo: "빠르기", rest: "" }[sheetOpen]} onClose={() => setSheetOpen(null)}>
        {sheetOpen === "tempo" && <Tempo bpm={bpmNow} base={base} set={b.setBpm} />}
        <PlayPanel part={sheetOpen} plan={full} setPlan={setPlan} base={base} parts={[]} active={active} semis={semis} micState={b.mic.state} />
      </Modal>}
      {viewOpen && <ViewModal onClose={() => setViewOpen(false)} parts={score?.parts.length ?? 1} solo={solo} jeonggan={!!doc} hangul={hangul} setHangul={setHangul} />}
      {marks.error && <p className="fixed bottom-20 left-3 z-20 rounded-xl bg-bad-soft px-4 py-2 text-sm" role="alert">표시를 저장하지 못했습니다. 잠시 뒤 다시 저장합니다.</p>}
    </div>
  );
}

function SummaryCard({ b, onWeak }: { b: Bench; onWeak?: () => void }) {
  const s = b.summary!, [rated, setRated] = useState<boolean | null>(null), [weak, setWeak] = useState(false);
  return (
    <div className="absolute inset-x-3 bottom-3 z-10 mx-auto max-w-lg rounded-2xl border border-line bg-panel p-4 shadow-xl" role="dialog" aria-label="연습 결과">
      <div className="flex items-start justify-between gap-3">
        <div>
          {s.rounds > 0 && <p className="text-lg font-bold">끝까지 {s.rounds}회, {s.bpm}BPM</p>}
          {s.pitch && <p>{s.pitch.cents === null ? "전체 음정 결과 없음" : `안정된 음의 차이 가운데 값 ${s.pitch.cents}센트`}{s.pitch.timing !== null && `, 시작은 ${Math.abs(s.pitch.timing)}ms ${s.pitch.timing >= 0 ? "늦음" : "빠름"}`}</p>}
          {s.why && <p className="text-sm text-muted">{s.why}</p>}
          {s.recording && <p className="mt-1 text-sm">녹음을 저장했습니다. <Link className="font-semibold text-blue-dark underline" to={`/recordings/${s.recording.id}`}>들어 보기</Link></p>}
          {s.recError && <p className="mt-1 text-sm text-loop" role="alert">{s.recError} <Link className="underline" to="/journal?tab=recordings">다시 올리기</Link></p>}
        </div>
        <button className="btn btn-small" onClick={() => b.setSummary(null)}>닫기</button>
      </div>
      {s.rounds > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm">정확하게 켰나요?</span>
          <button className="chip chip-small" aria-pressed={rated === true} onClick={() => { setRated(true); b.log.rate(true); }}>정확했어요</button>
          <button className="chip chip-small" aria-pressed={rated === false} onClick={() => { setRated(false); b.log.rate(false); }}>아직이에요</button>
          {onWeak && <button className="chip chip-small" disabled={weak} onClick={() => { onWeak(); setWeak(true); }}>{weak ? "취약 구간에 넣음" : "취약 구간으로"}</button>}
        </div>
      )}
    </div>
  );
}

/** 휴대전화 빠르기 창. 악보 빠르기의 몇 할로 연습할지 한 번에 고른다 */
function Tempo({ bpm, base, set }: { bpm: number; base: number; set: (v: number) => void }) {
  return (
    <div className="mb-5 grid gap-4">
      <div className="flex items-center justify-between gap-2"><button className="btn size-15 px-0 text-2xl" aria-label="느리게" onClick={() => set(bpm - 1)}>−</button><p className="text-center text-6xl leading-none font-bold tabular-nums" aria-live="polite">{bpm}<span className="mt-1 block text-sm font-medium text-muted">BPM · 악보 {base}</span></p><button className="btn size-15 px-0 text-2xl" aria-label="빠르게" onClick={() => set(bpm + 1)}>＋</button></div>
      <input type="range" className="h-11 w-full accent-blue" aria-label="빠르기" min={20} max={Math.max(200, base * 1.5)} value={bpm} onChange={(e) => set(Number(e.target.value))} />
      <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="악보 빠르기의">{[50, 60, 70, 80, 100].map((v) => { const x = Math.round((base * v) / 100); return <button key={v} className="chip px-0" aria-pressed={bpm === x} onClick={() => set(x)}>{v}%</button>; })}</div>
    </div>
  );
}

type PlayPart = "mode" | "repeat" | "tempo" | "rest";
/** part 를 주면 그 부분만 보인다. 휴대전화는 자주 바꾸는 것을 따로 띄운다 */
function PlayPanel({ song, part, plan, setPlan, base, parts, active, semis, setSemis, micState }: { song?: React.ReactNode; part?: PlayPart; plan: Plan; setPlan: (p: Partial<Plan>) => void; base: number; parts: { id: string; name: string }[]; active: boolean; semis: number; setSemis?: (n: number) => void; micState: keyof typeof micText }) {
  const pf = usePrefs(), saved = useGet<Doc<Plan>[]>("/docs?kind=preset");
  const [name, setName] = useState<string | null>(null), [err, setErr] = useState("");
  const save = async () => {
    if (!name?.trim()) return;
    try { const old = saved.data?.find((d) => d.name === name.trim()); if (old) await api("PUT", `/docs/${old.id}`, { kind: "preset", data: { ...plan, bpm: 0 }, base_version: old.version }); else await api("POST", "/docs", { kind: "preset", name: name.trim(), data: { ...plan, bpm: 0 } }); setName(null); saved.reload(); } catch (e) { setErr((e as Error).message); }
  };
  const rounds = roundsOf(plan) || 5, see = (k: PlayPart) => !part || part === k;
  return (
    <div className="grid gap-4">
      {active && <p className="text-sm text-muted">바꾼 설정은 다음에 시작할 때부터 적용됩니다. 속도는 바로 바뀝니다.</p>}
      {see("mode") && <section>
        <h2 className="mb-2 text-base phone:hidden">연습 방법</h2>
        <Chips label="연습 방법" options={Object.entries(modeNames) as [Mode, string][]} value={plan.mode} onChange={(mode) => setPlan({ mode, ...(mode === "perform" && plan.record === "none" ? { record: "last" } : {}) })} />
        <p className="mt-2 text-sm text-muted">{modeTips[plan.mode]}</p>
        {plan.mode === "answer" && <div className="mt-2"><Chips label="한 번에 들을 길이" options={[[1, "1마디"], [2, "2마디"], [4, "4마디"], [0, "구간 전체"]]} value={plan.chunk} onChange={(chunk) => setPlan({ chunk })} /></div>}
      </section>}
      {see("repeat") && <section className="grid gap-1">
        <h2 className="mb-1 text-base phone:hidden">횟수와 쉬는 시간</h2>
        {plan.rounds > 0 && <Stepper label="반복" value={plan.rounds} min={1} max={99} unit="회" onChange={(rounds) => setPlan({ rounds })} />}
        <Check label="멈출 때까지 반복" on={plan.rounds === 0} onChange={(v) => setPlan({ rounds: v ? 0 : 3 })} />
        <Stepper label="예비 박" value={plan.countIn} min={0} max={12} unit="박" onChange={(countIn) => setPlan({ countIn })} />
        <Stepper label="회 사이 쉬기" value={plan.restSec} min={0} max={60} unit="초" onChange={(restSec) => setPlan({ restSec })} />
      </section>}
      {see("tempo") && <section className="grid gap-1">
        <h2 className="mb-1 text-base phone:hidden">속도와 피아노</h2>
        <p className="text-sm text-muted phone:hidden">악보에 적힌 빠르기 {base}BPM</p>
        <Check label="회마다 빠르게" on={plan.ramp.on} onChange={(on) => setPlan({ ramp: { ...plan.ramp, on, stop: on } })} />
        {plan.ramp.on && <><Stepper label="한 번에" value={plan.ramp.step} min={1} max={30} unit="BPM" onChange={(step) => setPlan({ ramp: { ...plan.ramp, step } })} /><Stepper label="목표 속도" value={plan.ramp.target} min={20} max={300} unit="BPM" onChange={(target) => setPlan({ ramp: { ...plan.ramp, target } })} /><Check label={`목표 속도로 켜면 멈추기 (모두 ${roundsOf({ ...plan, ramp: { ...plan.ramp, stop: true } })}회)`} on={!!plan.ramp.stop} onChange={(stop) => setPlan({ ramp: { ...plan.ramp, stop } })} /></>}
        <Check label="회마다 피아노 줄이기" on={plan.fade.on} onChange={(on) => setPlan({ fade: { ...plan.fade, on } })} />
        {(plan.ramp.on || plan.fade.on) && <p className="rounded-xl bg-tint px-3 py-2 text-sm tabular-nums">{Array.from({ length: Math.min(12, rounds) }, (_, i) => `${i + 1}회 ${roundBpm(plan, i + 1)}BPM${plan.fade.on ? ` 피아노 ${Math.round(roundPiano(plan, i + 1) * 100)}%` : ""}`).join(", ")}</p>}
        <Check label="메트로놈 소리" on={plan.click} onChange={(click) => setPlan({ click, clickInAnswer: click })} />
      </section>}
      {see("rest") && parts.length > 1 && (
        <PartMixer parts={parts} plan={plan} setPlan={setPlan} />
      )}
      {see("rest") && song}
      {see("rest") && <section>
        <h2 className="mb-2 text-base">자동 녹음</h2>
        <Chips label="자동 녹음" options={[["none", "안 함"], ["last", "마지막 회"], ["all", "모든 회"]]} value={plan.record} onChange={(record) => setPlan({ record })} />
        {plan.record !== "none" && <p className="mt-1 text-sm text-muted">시작할 때 마이크를 켭니다. 피아노 소리가 섞이지 않게 헤드폰을 권합니다.</p>}
        {micText[micState] && <p className="mt-1 text-sm text-loop" role="alert">{micText[micState]}</p>}
      </section>}
      {see("rest") && !part && parts.length > 0 && <Check label="악보에 정한 악기 소리로 듣기" hint="끄면 모두 피아노로 들립니다" on={!!pf.tones} onChange={(tones) => setPrefs({ tones })} />}
      {see("rest") && setSemis && <section><h2 className="mb-1 text-base">조옮김</h2><Stepper label="반음" value={semis} min={-12} max={12} onChange={(v) => setSemis(Math.round(v))} />{semis !== 0 && <button className="btn btn-small mt-1" onClick={() => setSemis(0)}>원래 조로</button>}</section>}
      {see("rest") && <section>
        <h2 className="mb-2 text-base">내 연습 설정</h2>
        <div className="flex flex-wrap gap-1.5">{saved.data?.map((d) => <span key={d.id} className="inline-flex items-center rounded-full bg-tint"><button className="px-3 py-2 text-sm font-semibold" onClick={() => { const { bpm: _, parts: __, voices: ___, ...rest } = d.data; setPlan(rest); }}>{d.name}</button><button className="px-2 py-2 text-muted" aria-label={`${d.name} 지우기`} onClick={() => void api("DELETE", `/docs/${d.id}`).then(saved.reload)}>×</button></span>)}
          {name === null ? <button className="chip chip-small" onClick={() => setName("")}>지금 설정 저장</button> : <span className="flex w-full gap-2"><input className="field field-small" autoFocus placeholder="설정 이름" aria-label="설정 이름" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} /><button className="btn btn-small" onClick={() => void save()}>저장</button></span>}</div>
        {err && <p className="text-sm text-loop" role="alert">{err}</p>}
      </section>}
    </div>
  );
}

/** 파트마다 크기, 끄기, 혼자 듣기, 소리 바꾸기. 혼자 듣기를 풀면 앞의 크기로 돌아간다 */
function PartMixer({ parts, plan, setPlan }: { parts: { id: string; name: string }[]; plan: Plan; setPlan: (p: Partial<Plan>) => void }) {
  const kept = useRef<Record<number, number> | null>(null), vol = (i: number) => plan.parts[i] ?? 1, alone = parts.filter((_, i) => vol(i) > 0).length === 1 ? parts.findIndex((_, i) => vol(i) > 0) : -1;
  const solo = (i: number) => { if (alone === i) { setPlan({ parts: kept.current ?? {} }); kept.current = null; return; } if (alone < 0) kept.current = plan.parts; setPlan({ parts: Object.fromEntries(parts.map((_, k) => [k, k === i ? vol(i) || 1 : 0])) }); };
  return <section><h2 className="mb-1 text-base">파트 소리</h2><ul className="border-t border-line">{parts.map((p, i) => <li key={p.id} className="grid gap-1 border-b border-line py-2 text-sm" aria-label={p.name}>
    <div className="flex items-center gap-1.5"><b className="min-w-0 flex-1 truncate font-semibold">{p.name}</b><button className="btn btn-small" aria-label={`${p.name}만 듣기`} aria-pressed={alone === i} onClick={() => solo(i)}>이것만</button><button className="btn btn-small" aria-label={`${p.name} 끄기`} aria-pressed={vol(i) === 0} onClick={() => setPlan({ parts: { ...plan.parts, [i]: vol(i) ? 0 : 1 } })}>끄기</button></div>
    <div className="flex items-center gap-2"><input type="range" className="h-9 min-w-0 flex-1 accent-blue" aria-label={`${p.name} 음량`} min={0} max={1} step={0.1} value={vol(i)} onChange={(e) => setPlan({ parts: { ...plan.parts, [i]: Number(e.target.value) } })} /><select className="field field-small w-32" aria-label={`${p.name} 소리`} value={plan.voices?.[i] ?? ""} onChange={(e) => { const { [i]: _, ...rest } = plan.voices ?? {}; setPlan({ voices: e.target.value ? { ...rest, [i]: e.target.value as Timbre } : rest }); }}><option value="">기본 소리</option>{Object.entries(timbreNames).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></div>
  </li>)}</ul></section>;
}

function PitchPanel({ b, plan, score, onGo }: { b: Bench; plan: Plan; score: Score | null; onGo: (m: number) => void }) {
  const pf = usePrefs(), r = b.result;
  const calibrated = Number.isFinite(latency.get());
  const by = useMemo(() => { const m = new Map<number, number[]>(); for (const n of r?.notes ?? []) if (n.cents !== undefined && n.verdict !== "held") m.set(n.midi, [...(m.get(n.midi) ?? []), n.cents]); return [...m].map(([midi, c]) => ({ midi, n: c.length, med: [...c].sort((a, z) => a - z)[c.length >> 1] })).sort((a, z) => Math.abs(z.med) - Math.abs(a.med)); }, [r]);
  const bars = useMemo(() => { const m = new Map<number, { all: number; held: number; off: number }>(); for (const n of r?.notes ?? []) { if (n.m === undefined) continue; const v = m.get(n.m) ?? { all: 0, held: 0, off: 0 }; v.all++; if (n.verdict === "held") v.held++; else if (Math.abs(n.cents ?? 0) > pf.tolerance * 1.5 && n.verdict === "stable") v.off++; m.set(n.m, v); } return [...m].filter(([, v]) => v.off > 0).sort((a, z) => z[1].off / z[1].all - a[1].off / a[1].all).slice(0, 5); }, [r, pf.tolerance]);
  return (
    <div className="grid gap-4">
      <button className="btn" aria-pressed={b.mic.active} onClick={() => (b.mic.active ? b.mic.off() : void b.mic.on())}><Icon name="mic" size={18} />{b.mic.active ? "마이크 끄기" : "마이크 켜기"}</button>
      {micText[b.mic.state] && <p className="text-sm text-loop" role="alert">{micText[b.mic.state]}</p>}
      <p className="text-sm text-muted">소리는 이 기기 안에서만 분석합니다. 녹음을 누르지 않으면 저장하거나 보내지 않습니다.</p>
      {b.mic.active && <PitchMeter hz={b.live?.hz ?? 0} cents={b.live?.cents ?? null} midi={b.live?.midi ?? null} tolerance={pf.tolerance} label={b.live?.midi === null && b.live.hz ? noteName(69 + 12 * Math.log2(b.live.hz / pf.a4)) : undefined} />}
      {b.leak && <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn" role="status">스피커의 피아노 소리가 마이크로 들어옵니다. 헤드폰을 쓰거나 "듣고 따라 하기"로 연습하면 정확합니다.</p>}
      {plan.mode === "together" && !b.leak && <p className="text-sm text-muted">함께 켜기에서는 헤드폰을 써야 내 소리만 분석합니다.</p>}
      {!calibrated && <p className="text-sm text-muted">박자 비교는 소리 지연을 맞춘 뒤에 나옵니다. <Link className="font-semibold text-blue-dark underline" to="/settings?tab=sound">지연 맞추기</Link></p>}
      {r && (
        <section className="grid gap-3" aria-label="음정 결과">
          <dl className="grid grid-cols-2 gap-2 rounded-xl bg-tint p-3 text-sm">
            <div><dt className="text-muted">음정 차이</dt><dd className="text-lg font-bold">{r.cents === null ? "판단 보류" : `${r.cents}센트`}</dd></div>
            <div><dt className="text-muted">시작 박자</dt><dd className="text-lg font-bold">{r.timing === null ? "판단 보류" : `${r.timing > 0 ? "+" : ""}${r.timing}ms`}</dd></div>
            <div><dt className="text-muted">분석한 음</dt><dd className="font-bold">{r.judged}개</dd></div><div><dt className="text-muted">뺀 음</dt><dd className="font-bold">{r.held}개</dd></div>
          </dl>
          {by.length > 0 && <table className="w-full text-sm"><caption className="pb-1 text-left font-semibold">음별 차이</caption><tbody>{by.slice(0, 8).map((n) => <tr key={n.midi} className="border-t border-line"><td className="py-1.5 font-semibold">{noteName(n.midi)}</td><td>{Math.abs(n.med) <= pf.tolerance ? "맞음" : n.med > 0 ? "높음" : "낮음"}</td><td className="text-right tabular-nums">{n.med > 0 ? "+" : ""}{Math.round(n.med)}센트</td><td className="text-right text-muted">{n.n}번</td></tr>)}</tbody></table>}
          {bars.length > 0 && score && <div><p className="mb-1 text-sm font-semibold">다시 볼 마디</p><div className="flex flex-wrap gap-1.5">{bars.map(([m]) => <button key={m} className="chip chip-small" onClick={() => onGo(m)}>{score.measures[m].label}마디</button>)}</div></div>}
          <p className="text-sm text-muted">흔들거나 꺾은 음은 틀린 음으로 세지 않습니다. 결과는 참고용입니다.</p>
        </section>
      )}
    </div>
  );
}

function JangdanPanel({ acc, setAcc, line, meter, suggested }: { acc: Accompany | null; setAcc: (a: Accompany | null) => void; line: Timeline; meter: string; suggested: string }) {
  const own = useGet<Doc<Jangdan>[]>("/docs?kind=jangdan");
  const all = [...jangdans, ...(own.data ?? []).map((d) => ({ ...d.data, id: d.id, name: d.name, own: true }))];
  const j = acc?.jangdan, beats = j ? j.groups.length * (acc?.pulses ?? 1) : 0, bar = line.visits[0] ? Math.round(line.visits[Math.min(1, line.visits.length - 1)].len / line.pulse) : 0;
  const hint = all.find((x) => suggested && suggested.split(",").some((s) => x.name.startsWith(s.trim()) && s.trim()));
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">악보와 함께 장구 장단을 울립니다. 합성한 장구 소리입니다.</p>
      <Chips label="장단" options={[["", "끄기"], ...all.map((x) => [x.id, x.name] as const)]} value={acc?.on ? acc.jangdan.id : ""} onChange={(id) => { const x = all.find((y) => y.id === id); setAcc(x ? { jangdan: x, on: true, pulses: bar && x.groups.length > bar && x.groups.length % bar !== 0 ? 0.5 : 1 } : null); }} />
      {hint && !acc?.on && <button className="btn btn-small" onClick={() => setAcc({ jangdan: hint, on: true, pulses: 1 })}>이 곡의 장단: {hint.name}</button>}
      {j && acc.on && (
        <>
          <p className="font-semibold">{j.name} · {j.meter}</p>
          <JangdanRow j={j} />
          <Stepper label="큰박 하나에 악보의" value={acc.pulses} min={0.5} max={4} step={0.5} unit="박" onChange={(pulses) => setAcc({ ...acc, pulses })} />
          {bar > 0 && beats % bar !== 0 && bar % beats !== 0 && <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">악보의 박자({meter})와 장단 한 바퀴({beats}박)의 길이가 달라 마디와 어긋날 수 있습니다.</p>}
          {j.note && <p className="text-sm text-muted">{j.note}</p>}
        </>
      )}
      <Link className="text-sm font-semibold text-blue-dark underline" to="/jangdan">장단 연습과 고치기</Link>
    </div>
  );
}
export function JangdanRow({ j, at }: { j: Pick<Jangdan, "groups" | "strokes">; at?: number }) {
  const starts = new Set<number>();
  j.groups.reduce((a, g) => { starts.add(a); return a + g; }, 0);
  return (
    <div className="grid grid-cols-6 overflow-hidden rounded-xl border border-ink sm:grid-cols-12 @max-md:grid-cols-6" role="img" aria-label={j.strokes.map((s) => `${s.at + 1}번째 ${s.say}`).join(", ")}>
      {Array.from({ length: sobak(j) }, (_, i) => { const s = j.strokes.filter((x) => Math.floor(x.at) === i); return <span key={i} className={`grid min-h-11 place-items-center border-r border-b border-line text-center text-sm leading-tight font-bold ${at === i ? "bg-blue text-white" : starts.has(i) ? "bg-tint" : ""}`}>{s.map((x) => <span key={x.at} className={x.acc && at !== i ? "text-loop" : ""}>{x.say}</span>)}{!s.length && <i className="text-line">·</i>}</span>; })}
    </div>
  );
}

function FingerPanel({ score, selected, marks, current, fifths, locked }: { score: Score | null; selected: string[]; marks: Marks; current: number | null; fifths: number; locked: boolean }) {
  const pf = usePrefs();
  const n = score?.notes.find((x) => x.id === selected[0]), midi = n?.midi ?? current, list = midi ? fingerings(midi, pf.setup) : [];
  const [pos, setPos] = useState(pf.setup.positions[0].id);
  const [style, setStyle] = useState<"note" | "solfege" | "yul">("solfege");
  useEffect(() => { if (list[0]?.position) setPos(list[0].position); }, [midi]);
  const anchor = n && { note: n.id, m: n.measure, b: n.at, p: n.part };
  const put = (f: (typeof list)[0]) => { if (!anchor) return; for (const k of ["finger", "string", "position"] as const) { const old = marks.marks.find((a) => a.kind === k && a.anchor.note === n!.id); if (old) marks.remove(old.id); } marks.add("finger", anchor, f.finger ? String(f.finger) : "0"); marks.add("string", anchor, f.string); if (f.position) marks.add("position", anchor, pf.setup.positions.find((p) => p.id === f.position)!.name); };
  const mine = n && marks.marks.filter((a) => a.anchor.note === n.id && (a.kind === "finger" || a.kind === "string"));
  return (
    <details className="mt-4 border-t border-line pt-3" open={!score || !!n}><summary className="mb-3 cursor-pointer font-semibold">짚는 자리</summary><div className="grid gap-3">
      <Chips label="음 이름" options={[["solfege", "계이름"], ["yul", "율명"], ["note", "음이름"]]} value={style} onChange={setStyle} />
      {midi ? <p className="text-lg font-bold">{nameOf(midi, style, pf.hwang, fifths)} <span className="text-sm font-medium text-muted">{noteName(midi)}</span></p> : <p className="text-sm text-muted">악보에서 음을 누르면 짚는 자리를 보여 줍니다.</p>}
      {score && list.length > 0 && <ul className="grid gap-1">{list.slice(0, 5).map((f, i) => { const on = mine?.some((a) => a.kind === "finger" && a.data.v === String(f.finger)) && mine.some((a) => a.kind === "string" && a.data.v === f.string); return <li key={i}><button className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-line px-3 text-left text-sm aria-pressed:border-blue aria-pressed:bg-blue-soft" aria-pressed={!!on} disabled={!anchor || locked} onClick={() => put(f)}><span>{fingText(f, pf.setup)}</span>{i === 0 && <span className="badge">추천</span>}</button></li>; })}</ul>}
      {locked && <p className="text-sm text-muted">조옮김 중에는 운지를 저장하지 않습니다.</p>}
      <Chips label="자리" options={pf.setup.positions.map((p) => [p.id, p.name] as const)} value={pos} onChange={setPos} />
      <Fingerboard setup={pf.setup} position={pos} target={midi} style={style} hwang={pf.hwang} fifths={fifths} />
      <p className="text-sm text-muted">조율과 자리로 계산한 짚을 수 있는 곳입니다. 어느 것을 쓸지는 교재와 선생님의 운지를 따르세요. 조율과 자리는 <Link className="underline" to="/settings?tab=haegum">설정</Link>에서 바꿉니다.</p>
    </div></details>
  );
}

function LessonPanel({ piece, scoreId, here, range, label }: { piece: PieceDetail | null; scoreId: string | null; here: string; range: { from: number; to: number }; label: string }) {
  if (!piece) return <p className="text-muted">곡에 연결되지 않은 정간보입니다.</p>;
  const near = (l: PieceDetail["links"][0]) => l.score_id === scoreId && l.anchor.from !== undefined && l.anchor.from <= range.to && (l.anchor.to ?? l.anchor.from) >= range.from;
  const list = [...piece.links].sort((a, b) => Number(near(b)) - Number(near(a)) || (a.start_ms ?? 0) - (b.start_ms ?? 0));
  const back = encodeURIComponent(here);
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">{label} 연습 중입니다. 강의를 열면 이 자리로 돌아오는 단추가 함께 보입니다.</p>
      <ul className="grid gap-2">{list.map((l) => (
        <li key={l.id}><Link className="block rounded-xl border border-line p-3 hover:border-blue" to={isClip(l) ? clipPath(l, here) : `/learn/${l.lesson_id}?${l.start_ms !== null ? `t=${l.start_ms}&` : ""}${l.end_ms !== null ? `e=${l.end_ms}&` : ""}practice=${back}`}>
          <span className="block font-semibold">{isClip(l) ? `연주 따라 하기${l.label ? `: ${l.label}` : ""}` : l.label || l.lesson_title}</span>
          <span className="text-sm text-muted">{l.course_title}{l.lesson_no ? ` ${l.lesson_no}강` : ""}{l.start_ms !== null && ` · ${clock(l.start_ms)}${l.end_ms !== null ? `~${clock(l.end_ms)}` : ""}`}</span>{near(l) && <span className="badge badge-good ml-2">지금 구간</span>}
        </Link></li>
      ))}</ul>
      {!list.length && <p className="text-muted">연결된 강의가 없습니다.</p>}
    </div>
  );
}

const ornaments = ["~", "^", "∪", "tr", "꺾", "떨", "추", "전"];
function MemoPanel({ score, marks, selected, setSelected, multi, setMulti, range, rangeLabel, go, setRange }: { score: Score; marks: Marks; selected: string[]; setSelected: (s: string[]) => void; multi: boolean; setMulti: (v: boolean) => void; range: { from: number; to: number }; rangeLabel: string; go: (m: number) => void; setRange: (a: number, b: number) => void }) {
  const notes = selected.map((id) => score.notes.find((n) => n.id === id)).filter((n) => n && n.midi !== null) as Score["notes"], n = notes[0];
  const [text, setText] = useState(""), [free, setFree] = useState("");
  const each = (kind: Annotation["kind"], v: string) => notes.forEach((x) => marks.toggle(kind, { note: x.id, m: x.measure, b: x.at, p: x.part }, v));
  const has = (kind: string, v: string) => !!n && marks.marks.some((a) => a.kind === kind && a.anchor.note === n.id && a.data.v === v);
  const listed = marks.marks.filter((a) => ["memo", "section", "weak"].includes(a.kind) || a.state === "review");
  const review = marks.marks.filter((a) => a.state === "review");
  const words: Record<string, string> = { memo: "메모", section: "구간", weak: "취약", finger: "운지", string: "줄", bow: "활", ornament: "시김새", position: "포지션", slur: "한 활", yul: "율명", jangdan: "장단" };
  return (
    <div className="grid gap-4">
      <section className="grid gap-2">
        <p className="font-semibold">{n ? `${score.measures[n.measure].label}마디 ${noteName(n.midi!)}${notes.length > 1 ? ` 외 ${notes.length - 1}개` : ""}` : "악보에서 음을 고르면 활과 시김새를 적습니다."}</p>
        <Check label="여러 음 고르기" on={multi} onChange={(v) => { setMulti(v); if (!v) setSelected(selected.slice(0, 1)); }} />
        {n && (
          <>
            <Chips label="활 방향" options={[["pull", "⊓ 당기기"], ["push", "∨ 밀기"]]} value={has("bow", "pull") ? "pull" : has("bow", "push") ? "push" : ""} onChange={(v) => each("bow", v)} />
            <Chips label="줄" options={[["in", "안줄"], ["out", "바깥줄"]]} value={has("string", "in") ? "in" : has("string", "out") ? "out" : ""} onChange={(v) => each("string", v)} />
            <Chips label="운지" options={["0", "1", "2", "3", "4"].map((v) => [v, v === "0" ? "개방현" : `${v}지`] as const)} value={marks.marks.find((a) => a.kind === "finger" && a.anchor.note === n.id)?.data.v ?? ""} onChange={(v) => each("finger", v)} />
            <Chips label="시김새" options={ornaments.map((v) => [v, v] as const)} value={marks.marks.find((a) => a.kind === "ornament" && a.anchor.note === n.id)?.data.v ?? ""} onChange={(v) => each("ornament", v)} />
            <span className="flex gap-2"><input className="field field-small" placeholder="다른 시김새" aria-label="다른 시김새" maxLength={12} value={free} onChange={(e) => setFree(e.target.value)} /><button className="btn btn-small" disabled={!free.trim()} onClick={() => { each("ornament", free.trim()); setFree(""); }}>넣기</button></span>
            {notes.length > 1 && <button className="btn btn-small" onClick={() => { const s = [...notes].sort((a, b) => a.measure - b.measure || a.at - b.at), a = s[0], z = s.at(-1)!; const old = marks.marks.find((x) => x.kind === "slur" && x.anchor.note === a.id && x.data.end === z.id); if (old) marks.remove(old.id); else marks.add("slur", { note: a.id, m: a.measure, b: a.at, p: a.part }, "한 활", { end: z.id }); }}>고른 음을 한 활로</button>}
          </>
        )}
      </section>
      <section className="grid gap-2">
        <textarea className="field" rows={2} aria-label="메모" placeholder={n ? "이 음에 남길 메모" : `${rangeLabel}에 남길 메모`} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-small" disabled={!text.trim()} onClick={() => { marks.add("memo", n ? { note: n.id, m: n.measure, b: n.at, p: n.part } : { m: range.from, b: 0, to: range.to }, text.trim()); setText(""); }}>메모 남기기</button>
          <button className="btn btn-small" disabled={!text.trim()} onClick={() => { marks.add("section", { m: range.from, b: 0, to: range.to }, text.trim()); setText(""); }}>{rangeLabel}에 이름 붙이기</button>
          <button className="btn btn-small" onClick={() => marks.add("weak", { m: range.from, b: 0, to: range.to }, "취약")}>{rangeLabel} 취약 구간으로</button>
        </div>
      </section>
      {review.length > 0 && <div className="flex items-center justify-between gap-2 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn"><span>확인할 표시 {review.length}개</span><button className="btn btn-small" onClick={() => review.forEach((a) => marks.set({ ...a, state: "ok" }))}>모두 맞음</button></div>}
      <ul className="border-t border-line">{listed.slice(0, 200).map((a) => (
        <li key={a.id} className="flex items-center gap-2 border-b border-line py-1.5 text-sm">
          <button className="min-w-0 flex-1 text-left" onClick={() => (a.kind === "weak" || a.kind === "section" ? setRange(a.anchor.m ?? 0, a.anchor.to ?? a.anchor.m ?? 0) : go(a.anchor.m ?? 0))}><span className="badge mr-2">{words[a.kind]}</span>{score.measures[a.anchor.m ?? 0]?.label}마디 {a.data.v}</button>
          {a.state === "review" && <button className="btn btn-small" onClick={() => marks.set({ ...a, state: "ok" })}>맞음</button>}
          <button className="iconbtn text-muted" aria-label={`${words[a.kind]} 지우기`} onClick={() => marks.remove(a.id)}>×</button>
        </li>))}</ul>
    </div>
  );
}

function RangeModal({ drill, count, label, unit, range, set, pick, marks, piece, onClose }: { count: number; label: (i: number) => string; unit: string; range: { from: number; to: number }; set: (a: number, b: number) => void; pick: () => void; marks: Annotation[]; piece: PieceDetail | null; drill?: string; onClose: () => void }) {
  const [a, setA] = useState(range.from), [z, setZ] = useState(range.to);
  const options = Array.from({ length: count }, (_, i) => <option key={i} value={i}>{label(i)}{unit}</option>);
  const named = marks.filter((m) => m.kind === "section" || m.kind === "weak");
  return (
    <Modal title="연습할 구간" onClose={onClose}>
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-2"><button className="btn" onClick={() => { set(0, count - 1); onClose(); }}>곡 전체</button><button className="btn" onClick={pick}>악보에서 고르기</button></div>
        <div className="flex items-center gap-2"><select className="field" aria-label="시작" value={a} onChange={(e) => { const v = Number(e.target.value); setA(v); if (z < v) setZ(v); }}>{options}</select>부터<select className="field" aria-label="끝" value={z} onChange={(e) => { const v = Number(e.target.value); setZ(v); if (a > v) setA(v); }}>{options}</select>까지</div>
        <button className="btn btn-primary" onClick={() => { set(a, z); onClose(); }}>이 구간 연습하기</button>
        {named.length > 0 && <section><h3 className="mb-1">저장한 구간</h3><div className="flex flex-wrap gap-2">{named.map((m) => <button key={m.id} className="chip" onClick={() => { set(m.anchor.m ?? 0, m.anchor.to ?? m.anchor.m ?? 0); onClose(); }}>{m.kind === "weak" ? "취약 " : ""}{m.data.v !== "취약" ? m.data.v : ""} {label(m.anchor.m ?? 0)}~{label(m.anchor.to ?? 0)}{unit}</button>)}</div></section>}
        {drill && <Link className="btn" to={`/drills?kind=mine&score=${drill}&from=${a}&to=${z}`}>이 구간으로 읽기 문제 풀기</Link>}
        {piece?.sections.length ? <p className="text-sm text-muted">이 곡의 구성: {piece.sections.map((s) => s.title).join(", ")}</p> : null}
      </div>
    </Modal>
  );
}

function ViewModal({ onClose, parts, solo, jeonggan, hangul, setHangul }: { onClose: () => void; parts: number; solo: boolean; jeonggan: boolean; hangul: boolean; setHangul: (v: boolean) => void }) {
  const pf = usePrefs();
  return (
    <Modal title="악보 보기" onClose={onClose}>
      <div className="grid gap-4">
        <Chips label="보기 묶음" options={Object.entries(presets).map(([k, v]) => [k, v.name] as const)} value={pf.preset} onChange={(k) => setPrefs({ preset: k, ...(k === "memory" ? {} : { show: presets[k].show }) })} />
        {pf.preset === "memory" && <p className="text-sm text-muted">연습 구간의 악보를 가립니다. 가린 마디를 누르면 잠깐 보입니다.</p>}
        <div className="grid grid-cols-2">{(Object.keys(showNames) as Show[]).filter((s) => !jeonggan || s === "solfege").map((s) => <Check key={s} label={showNames[s]} on={pf.show.includes(s)} onChange={(v) => setPrefs({ show: v ? [...pf.show, s] : pf.show.filter((x) => x !== s) })} />)}</div>
        {!jeonggan && <Check label="노랫말" hint="끄면 노랫말만 숨기고, 노랫말 줄에 적힌 운지 표시는 그대로 둡니다" on={pf.lyrics !== false} onChange={(lyrics) => setPrefs({ lyrics })} />}
        {parts > 1 && <Check label="내 파트만 보기" hint="반주는 보이지 않아도 소리는 그대로 납니다" on={solo} onChange={(v) => setPrefs({ solo: v })} />}
        {jeonggan && <Check label="율명을 한글로 보기" on={hangul} onChange={setHangul} />}
        <Stepper label="악보 크기" value={Math.round(pf.zoom * 100)} min={50} max={250} step={10} unit="%" onChange={(v) => setPrefs({ zoom: v / 100 })} />
        <Check label="연주 위치를 따라 악보 넘기기" on={pf.follow} onChange={(follow) => setPrefs({ follow })} />
      </div>
    </Modal>
  );
}

/** 한 음씩: 듣고, 맞게 켜서 정한 시간만큼 유지하면 다음 음으로. 마이크 없이도 단추로 넘어간다 */
function SingleNotes({ line, view, b, onLeave }: { line: Timeline; view: React.RefObject<SheetHandle | null>; b: Bench; onLeave: () => void }) {
  const pf = usePrefs(), notes = useMemo(() => line.notes.filter((n) => n.part === 0 && n.durSec > 0), [line]);
  const [i, setI] = useState(0), [done, setDone] = useState(0);
  const n = notes[Math.min(i, notes.length - 1)], hold = useRef(0), last = useRef(0);
  const sound = useCallback(async () => { const { wake, now } = await import("../audio/engine"), s = await import("../audio/sounds"); await wake(); await s.loadPiano([n.midi]); s.piano(n.midi, now() + 0.03, Math.min(1.5, Math.max(0.7, n.durSec)), 1); hold.current = -900; }, [n]);
  useEffect(() => { b.log.begin(); return () => b.log.pause(); }, [b.log]);
  useEffect(() => { view.current?.light(n.ids, line.visits[n.visit].measure); setDone(0); hold.current = -900; last.current = performance.now(); void sound(); }, [n, sound, view, line]);
  const hz = b.live?.hz ?? 0, cents = hz ? 1200 * Math.log2(hz / (pf.a4 * 2 ** ((n.midi - 69) / 12))) : null;
  const next = useCallback(() => { if (i + 1 < notes.length) setI(i + 1); else { b.log.round(null); setI(0); } }, [i, notes.length, b.log]);
  useEffect(() => {
    if (!b.mic.active) return;
    const t = performance.now(), dt = Math.min(120, t - last.current);
    last.current = t;
    if (hold.current < 0) { hold.current = Math.min(0, hold.current + dt); return; } // 방금 난 피아노 소리가 사라질 때까지
    hold.current = cents !== null && Math.abs(cents) <= pf.tolerance * 1.5 ? hold.current + dt : Math.max(0, hold.current - dt * 0.5);
    setDone(Math.min(1, hold.current / (pf.hold * 1000)));
    if (hold.current >= pf.hold * 1000) next();
  }, [b.live]);
  return (
    <div className="fixed inset-x-3 bottom-20 z-20 mx-auto max-w-lg phone:bottom-[calc(92px+env(safe-area-inset-bottom))] rounded-2xl border border-line bg-panel p-4 shadow-xl" role="dialog" aria-label="한 음씩 연습">
      <div className="mb-2 flex items-center justify-between"><span className="font-semibold">{i + 1}/{notes.length}번째 음</span><button className="btn btn-small" onClick={onLeave}>그만하기</button></div>
      <PitchMeter hz={hz} cents={b.mic.active ? cents : null} midi={n.midi} tolerance={pf.tolerance} label={`${noteName(n.midi)} ${nameOf(n.midi, "yul", pf.hwang)}`} />
      {b.mic.active && <div className="mt-2 h-2 overflow-hidden rounded-full bg-tint"><div className="h-full bg-blue" style={{ width: `${done * 100}%` }} /></div>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn" onClick={() => setI(Math.max(0, i - 1))}>이전 음</button><button className="btn" onClick={() => void sound()}>다시 듣기</button><button className="btn btn-primary" onClick={next}>다음 음</button>
        <button className="btn" aria-pressed={b.mic.active} onClick={() => (b.mic.active ? b.mic.off() : void b.mic.on())}><Icon name="mic" size={18} />{b.mic.active ? "마이크 끄기" : "마이크로 확인"}</button>
      </div>
      {micText[b.mic.state] && <p className="mt-2 text-sm text-loop" role="alert">{micText[b.mic.state]}</p>}
    </div>
  );
}
