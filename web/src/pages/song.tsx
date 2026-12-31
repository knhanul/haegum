import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { uploadFile } from "../audio/recorder";
import { decodeSong, loadSong, setSong as putSong, type Song } from "../audio/song";
import { Sheet, type SheetHandle } from "../components/sheet";
import { SongWave } from "../components/song-wave";
import { BenchPanel } from "../components/tool";
import { Check, Chips, Confirm, Failed, Icon, Loading, useTitle } from "../components/ui";
import { api, useGet } from "../lib/api";
import { typing, useWakeLock } from "../lib/keys";
import { usePhone } from "../lib/phone";
import { usePrefs } from "../lib/prefs";
import type { SongFile } from "../lib/types";
import { useScore, type OpenScore } from "../lib/use-score";
import { buildTimeline } from "../music/timeline";
import { onsets, snap, songMap } from "../practice/backing";
import { fine, shift, tap, type Sync } from "../practice/follow";
import type { Ev, Phase } from "../practice/phase";
import { useTransport } from "../practice/use-transport";

/** 따로 받은 반주 음원을 넣고, 마디마다 음원의 어디인지 맞춘다 */
export default function SongPage() {
  const { id = "" } = useParams(), open = useScore(id), list = useGet<SongFile[]>(`/backings?score_id=${id}`), error = open.error || list.error;
  if (error) return <main className="p-6"><Failed message={error} /><Link className="btn mt-4" to="/scores">악보실</Link></main>;
  if (!open.data || !list.data) return <main className="p-6"><Loading what="악보와 음원을 여는 중입니다" /></main>;
  return <Desk key={id} open={open.data} list={list.data} setList={list.set} />;
}

function Desk({ open, list, setList }: { open: OpenScore; list: SongFile[]; setList: (l: SongFile[]) => void }) {
  const phone = usePhone(), nav = useNavigate(), pf = usePrefs(), [q, setQ] = useSearchParams(), { row, xml, score } = open, sheet = useRef<SheetHandle>(null), input = useRef<HTMLInputElement>(null);
  const line = useMemo(() => buildTimeline(score, 0, score.measures.length - 1), [score]), count = line.visits.length;
  const cur = list.find((s) => s.id === q.get("id")) ?? list[0] ?? null, [song, setSong] = useState<Song | null>(null), [err, setErr] = useState(""), [up, setUp] = useState<number | null>(null), [ask, setAsk] = useState(false), [panel, setPanel] = useState(!phone), back = q.get("back");
  useTitle(`${row.piece_title} 반주 음원`);
  const [seen, setSeen] = useState(cur?.id);
  if (seen !== cur?.id) { setSeen(cur?.id); setSong(null); }
  useEffect(() => { if (!cur || cur.state !== "ready") return; let live = true; loadSong(cur.file_id).then((s) => { if (live) setSong(s); }, (e: Error) => { if (live) setErr(e.message); }); return () => { live = false; }; }, [cur?.file_id]);
  const add = async (f: File) => {
    setErr(""); setUp(0);
    try {
      const d = await decodeSong("", f), up = await uploadFile(f, "recording", f.name, setUp), s = await api<SongFile>("POST", "/backings", { score_id: row.id, file_id: up.id, name: f.name.replace(/\.[^.]+$/, "").slice(0, 200) || "반주", visits: count, duration_ms: Math.round(d.sec * 1000) });
      setList([...list, s]); setQ((x) => { x.set("id", s.id); return x; }, { replace: true });
    } catch (e) { setErr((e as Error).message); }
    setUp(null);
  };
  const put = (s: SongFile) => setList(list.map((x) => (x.id === s.id ? s : x)));
  const drop = async () => { try { await api("DELETE", `/backings/${cur!.id}`); setAsk(false); setSong(null); setList(list.filter((x) => x.id !== cur!.id)); } catch (e) { setErr((e as Error).message); setAsk(false); } };
  const picker = <><input ref={input} type="file" hidden accept="audio/*,.mp3,.m4a,.wav,.ogg,.webm" aria-label="반주 음원 파일" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void add(f); }} />
    <button className={cur ? "btn btn-small" : "btn btn-primary"} disabled={up !== null} onClick={() => input.current?.click()}>{up !== null ? up > 0 ? `올리는 중 ${Math.round(up * 100)}%` : "음원을 읽는 중" : cur ? "다른 음원 넣기" : "음원 파일 고르기"}</button></>;
  const head = <header className="bench-top">
    <button className="iconbtn" aria-label="돌아가기" onClick={() => nav(back?.startsWith("/") && !back.startsWith("//") ? back : `/pieces/${row.piece_id}`)}><Icon name="back" /></button>
    <h1 className="song min-w-0 flex-1 truncate text-base sm:text-lg">{row.piece_title}<span className="ml-2 font-sans text-sm font-semibold text-muted">반주 음원 맞추기</span></h1>
    {!phone && list.length > 1 && <select className="field field-small w-56" aria-label="음원" value={cur?.id} onChange={(e) => setQ((x) => { x.set("id", e.target.value); return x; }, { replace: true })}>{list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
    {cur && !phone && picker}{cur && phone && <button className="iconbtn" aria-label="맞추기 설정" aria-pressed={panel} onClick={() => setPanel(!panel)}><Icon name="tools" /></button>}
  </header>;
  const about = cur && <section className="grid gap-2 border-t border-line pt-3">
    {phone && list.length > 1 && <select className="field" aria-label="음원" value={cur.id} onChange={(e) => setQ((x) => { x.set("id", e.target.value); return x; }, { replace: true })}>{list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
    <label className="grid gap-1 text-sm">음원 이름<input key={cur.id} className="field" defaultValue={cur.name} maxLength={100} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== cur.name) void api<SongFile>("PATCH", `/backings/${cur.id}`, { name }).then(put, (x: Error) => setErr(x.message)); }} /></label>
    <div className="flex flex-wrap gap-2">{phone && picker}<button className="btn btn-small text-loop" onClick={() => setAsk(true)}>이 음원 지우기</button></div>
  </section>;
  const modal = ask && cur && <Confirm text={`"${cur.name}" 음원을 지울까요? 맞춘 마디도 함께 지워지고 되돌릴 수 없습니다. 악보와 연습 기록은 그대로입니다.`} yes="지우기" onClose={() => setAsk(false)} onYes={() => void drop()} />;
  if (!cur) return <div className="bench" data-panel="closed">{head}<section className="bench-sheet grid place-items-center overflow-auto p-6"><div className="grid max-w-md justify-items-start gap-3">{err && <Failed message={err} />}<h2 className="song text-2xl">함께 켤 반주를 넣으세요</h2><p>MP3, M4A, WAV, OGG 파일을 넣고 마디를 맞추면, 연습할 때 고른 구간과 빠르기에 맞춰 반주가 따라옵니다. 빠르기를 바꿔도 음높이는 그대로입니다.</p><p className="text-sm text-muted">파일은 내 자리에만 저장되고 다른 사람에게 보이지 않습니다.</p>{picker}</div></section></div>;
  if (!song || cur.state !== "ready") return <div className="bench" data-panel="closed">{head}<section className="bench-sheet grid place-content-center gap-3 p-6">{err || cur.state !== "ready" ? <><Failed message={err || "음원 파일을 찾을 수 없습니다."} />{about}</> : <Loading what="음원을 읽는 중입니다" />}</section>{modal}</div>;
  return <>{modal}<Match key={cur.id} {...{ cur, song, row, xml, score, line, head, about, sheet, phone, pf, panel, setPanel, put, err }} />
  </>;
}

type MatchProps = Pick<OpenScore, "row" | "xml" | "score"> & { cur: SongFile; song: Song; line: ReturnType<typeof buildTimeline>; head: React.ReactNode; about: React.ReactNode; sheet: React.RefObject<SheetHandle | null>; phone: boolean; pf: ReturnType<typeof usePrefs>; panel: boolean; setPanel: (v: boolean) => void; put: (s: SongFile) => void; err: string };
function Match({ cur, song, xml, score, line, head, about, sheet, phone, pf, panel, setPanel, put, err }: MatchProps) {
  const count = line.visits.length, hits = useMemo(() => onsets(song.ch[0], song.rate), [song]), stale = cur.sync.length > 0 && cur.visits !== count, end = song.sec * 1000;
  const [sync, setSync] = useState<Sync>(() => (stale ? [] : cur.sync)), [touched, setTouched] = useState(false), [next, setNext] = useState(0), [sel, setSel] = useState(sync[0]?.[0] ?? 0), [rate, setRate] = useState(1), [beat, setBeat] = useState(false), [state, setState] = useState(""), [near, setNear] = useState(true);
  // 아직 하나도 맞추지 않았으면 처음 들리는 소리를 첫 마디로 어림한다. 저장하지는 않는다
  const guess = useMemo<Sync>(() => (sync.length ? sync : [[0, hits[0] ?? 0]]), [sync, hits]), map = useMemo(() => songMap(line, guess), [line, guess]);
  const label = (v: number) => (v >= count ? "끝" : score.measures[line.visits[v].measure].label), bars = useMemo(() => { const set = new Set(sync.map(([v]) => v)); return Array.from({ length: count + 1 }, (_, v) => ({ visit: v, ms: map(v), name: label(v), set: set.has(v) })); }, [map, sync, count]);
  const stage = useTransport(), playing = stage.state === "playing", place = useRef(Math.max(0, map(0) - 1500)), aimed = useRef("");
  const at = useCallback(() => { const p = stage.t.position(); if (p) place.current = (p.phase.origin + p.t) * 1000; return place.current; }, [stage.t]);
  useEffect(() => { putSong(song); return () => putSong(null); }, [song]);

  // 음원 처음부터 끝까지를 한 토막으로 튼다. 박자를 겹쳐 들으면 맞춘 자리가 맞는지 귀로 확인할 수 있다
  const begin = useCallback((ms: number, click = beat) => {
    const from = Math.min(end - 50, Math.max(0, ms)) / 1000, evs: Ev[] = [];
    for (let s = from; s < song.sec - 0.01; s++) { const e = Math.min(song.sec, s + 1); evs.push({ t: s - from, d: e - s, k: "song", song: [s * 1000, e * 1000] }); }
    if (click) for (const p of line.pulses) { const v = line.visits.findLastIndex((x) => x.sec <= p.sec + 1e-6), a = line.visits[v].sec, b = line.visits[v + 1]?.sec ?? line.sec, t = (map(v) + ((p.sec - a) / (b - a)) * (map(v + 1) - map(v))) / 1000 - from; if (t >= 0) evs.push({ t, k: "click", acc: p.accent }); }
    const phase: Phase = { kind: "demo", label: "", round: 1, rounds: 1, rate: 1, bpm: 60, dur: song.sec - from, evs: evs.sort((x, y) => x.t - y.t), origin: from, cursor: true, piano: 0, record: false };
    void stage.start([phase][Symbol.iterator]());
  }, [song, line, map, beat, stage, end]);
  const seek = (ms: number) => { if (playing) begin(ms); else { stage.stop(); place.current = ms; } };
  const toggle = () => { if (playing) { at(); stage.stop(); } else begin(place.current >= end - 200 ? 0 : place.current); };
  const again = useRef(begin); again.current = begin;
  useEffect(() => { if (stage.state === "playing" && beat) again.current(at()); }, [map]); // 박을 겹쳐 듣는 동안 맞춘 자리를 고치면 그 자리에서 새로 센다
  useWakeLock(playing);

  const aim = useCallback((v: number) => { const x = line.visits[Math.min(count - 1, v)]; sheet.current?.light(v >= count ? [] : line.notes.filter((n) => n.sec >= x.sec - 0.001 && n.sec < (line.visits[v + 1]?.sec ?? Infinity) - 0.001).flatMap((n) => n.ids), x.measure); }, [line, count]);
  useEffect(() => { const t = setTimeout(() => aim(next), 500); return () => clearTimeout(t); }, []);
  // 듣는 동안 악보가 따라간다. 맞추는 중이면 다음에 누를 마디를 비춘다
  const following = sync.length > 0 && (beat || next > count);
  useEffect(() => { if (!playing || !following) return; let raf = 0; const f = () => { const t = at(), v = bars.findLastIndex((b) => b.ms <= t + 20), k = String(v); if (k !== aimed.current && v >= 0 && v < count) { aimed.current = k; aim(v); } raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f); return () => cancelAnimationFrame(raf); }, [playing, bars, following]);
  const change = (s: Sync) => { setSync(s); setTouched(true); setState(""); };
  const fix = (v: number, ms: number) => { change(tap(sync, v, Math.min(end, Math.max(0, ms)))); setSel(v); };
  const doTap = () => { if (next > count) return; const ms = at(); fix(next, near ? snap(ms, hits) : ms); setNext(next + 1); if (next + 1 <= count) aim(next + 1); };
  const goto = (v: number) => { setNext(v); setSel(v); aim(v); seek(Math.max(0, map(v) - 2000)); };
  const visitOf = (m: number) => { const v = line.visits.findIndex((x, i) => x.measure === m && i >= next); return v >= 0 ? v : line.visits.findIndex((x) => x.measure === m); };
  useEffect(() => { const f = (e: KeyboardEvent) => { if (typing(e) || e.repeat || e.code !== "Space") return; e.preventDefault(); e.stopPropagation(); (document.activeElement as HTMLElement | null)?.blur?.(); if (stage.state === "playing") doTap(); else toggle(); }; addEventListener("keydown", f, true); return () => removeEventListener("keydown", f, true); });
  // 고친 자리는 잠시 뒤 저절로 저장한다. 화면을 떠날 때도 남은 것을 보낸다
  const wait = useRef<{ s: Sync; t: ReturnType<typeof setTimeout> } | null>(null);
  const store = (s: Sync) => { wait.current = null; setState("저장하는 중"); return api<SongFile>("PATCH", `/backings/${cur.id}`, { sync: s, visits: count }, { keepalive: true }).then((r) => { put(r); setState(wait.current ? "" : "저장했습니다"); }, (e: Error) => setState(`저장하지 못했습니다. ${e.message}`)); };
  useEffect(() => { if (!touched) return; if (wait.current) clearTimeout(wait.current.t); wait.current = { s: sync, t: setTimeout(() => void store(sync), 700) }; }, [sync, touched]);
  useEffect(() => () => { if (wait.current) { clearTimeout(wait.current.t); void store(wait.current.s); } }, []);

  const mine = sync.find(([v]) => v === sel), bad = useMemo(() => { // 빠르기가 갑자기 달라지는 마디는 잘못 눌렀을 수 있다
    const p = sync.length > 3 ? sync.slice(1).map(([v, ms], i) => ({ v: sync[i][0], k: (ms - sync[i][1]) / (((line.visits[v]?.sec ?? line.sec) - line.visits[sync[i][0]].sec) * 1000) })) : [], mid = p.map((x) => x.k).sort((a, b) => a - b)[p.length >> 1];
    return p.filter((x) => x.k > mid * 1.35 || x.k < mid / 1.35).map((x) => x.v);
  }, [sync, line]);
  const tools = <div className="grid gap-4">
    {(err || stage.notice) && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" role="status">{err || stage.notice}</p>}
    {stale && !touched && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">악보의 마디 차례가 전에 맞춘 때와 다릅니다. 이 악보에 다시 맞추면 앞의 것은 지워집니다.</p>}
    <section className="grid gap-2">
      <p className="text-sm text-muted">{phone ? "음원을 틀고 파랗게 비춘 마디의 첫 음이 날 때 누르세요." : "음원을 틀고, 악보에서 파랗게 비춘 마디의 첫 음이 날 때마다 단추나 스페이스 키를 누르세요."} 빠르기가 고르면 첫 마디와 끝만 맞춰도 됩니다.</p>
      <button className="btn btn-primary min-h-18 text-lg" disabled={next > count} onPointerDown={(e) => { e.preventDefault(); if (playing) doTap(); else toggle(); }}>{next > count ? "끝까지 맞췄습니다" : playing ? <span><b className="text-2xl">{label(next)}</b>{next < count ? "마디 첫 음에 누르기" : "나는 자리에 누르기"}</span> : `${label(next)}${next < count ? "마디" : ""}부터 맞추기`}</button>
      <div className="flex flex-wrap gap-2"><button className="btn btn-small" disabled={!next || !sync.length} onClick={() => { const v = next - 1; change(sync.filter(([x]) => x !== v)); goto(v); }}>한 마디 되돌리기</button><button className="btn btn-small" disabled={next === count} onClick={() => goto(count)}>끝자리 맞추기</button><button className="btn btn-small" onClick={() => goto(0)}>처음으로</button></div>
      <Check label="가까운 소리의 시작에 붙이기" hint="조금 늦게 눌러도 소리가 나는 자리에 맞춥니다" on={near} onChange={setNear} />
    </section>
    <section className="grid gap-2 border-t border-line pt-3" aria-label="고른 마디">
      <div className="flex items-baseline justify-between"><h2 className="text-base">{label(sel)}{sel < count && "마디"}</h2><span className="text-sm tabular-nums" data-testid="bar-at">{fine(map(sel))}{!mine && " (어림)"}</span></div>
      <div className="flex flex-wrap gap-2">{([[-50, "0.05초 앞"], [-10, "0.01초 앞"], [10, "0.01초 뒤"], [50, "0.05초 뒤"]] as const).map(([d, n]) => <button key={d} className="btn btn-small" onClick={() => fix(sel, map(sel) + d)}>{n}</button>)}<button className="btn btn-small" disabled={!mine} onClick={() => change(sync.filter(([v]) => v !== sel))}>맞춤 지우기</button></div>
      {bad.length > 0 && <p className="text-sm text-warn">빠르기가 갑자기 달라지는 마디: {bad.slice(0, 8).map((v) => <button key={v} className="mr-2 font-semibold underline" onClick={() => goto(v)}>{label(v)}</button>)}</p>}
    </section>
    <section className="grid gap-2 border-t border-line pt-3"><h2 className="text-base">확인해 듣기</h2>
      <Check label="맞춘 박에 메트로놈 겹치기" on={beat} onChange={(v) => { setBeat(v); if (playing) begin(at(), v); }} />
      <Chips label="들을 빠르기" options={[[0.5, "0.5배"], [0.75, "0.75배"], [1, "1배"]]} value={rate} onChange={(v) => { setRate(v); stage.t.setRate(v); }} />
      <div className="flex flex-wrap items-center gap-2 text-sm">맞춘 곳 모두<button className="btn btn-small" disabled={!sync.length} onClick={() => change(shift(sync, -20, 0))}>0.02초 앞으로</button><button className="btn btn-small" disabled={!sync.length} onClick={() => change(shift(sync, 20, 0))}>0.02초 뒤로</button></div>
      <button className="btn btn-small justify-self-start" disabled={!sync.length} onClick={() => { change([]); setNext(0); setSel(0); aim(0); }}>모두 지우고 다시</button>
    </section>
    {about}
  </div>;
  return <div className="bench song-bench" data-panel={panel || !phone ? "open" : "closed"}>
    {head}
    <section className="bench-sheet flex flex-col" aria-label="악보와 음원"><div className="min-h-0 flex-1"><Sheet ref={sheet} xml={xml} score={score} zoom={phone ? pf.zoom * 0.85 : pf.zoom} show={[]} marks={[]} hwang={pf.hwang} follow onNote={(n) => { const m = score.notes.find((x) => x.id === n)?.measure; if (m !== undefined) goto(visitOf(m)); }} onMeasure={(m) => goto(visitOf(m))} /></div>
      <SongWave song={song} bars={bars} sel={sel} at={at} onSeek={seek} onMove={(v, ms) => fix(v, near ? snap(ms, hits, 25, 25) : ms)} onPick={(v) => { setSel(v); setNext(v); aim(v); }} /></section>
    {(panel || !phone) && <BenchPanel onClose={() => setPanel(false)}><div className="bench-panel-body">{tools}</div></BenchPanel>}
    <footer className="bench-bar !gap-3"><button className="playbtn" aria-label={playing ? "일시정지" : "음원 듣기"} onClick={toggle}><Icon name={playing ? "pause" : "play"} size={30} /></button>{phone && !panel && <button className="btn btn-primary flex-1" disabled={next > count} onPointerDown={(e) => { e.preventDefault(); if (playing) doTap(); else toggle(); }}>{next > count ? "끝까지 맞췄습니다" : playing ? `${label(next)}${next < count ? "마디" : ""}에 누르기` : "틀고 맞추기"}</button>}
      <span className="text-sm text-muted tabular-nums" role="status">{sync.length ? `${sync.length}곳 맞춤` : "아직 맞추지 않음"}{state && `, ${state}`}</span></footer>
  </div>;
}
