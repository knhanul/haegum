import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { micText, useMic } from "../audio/mic";
import { PitchMeter } from "../components/pitch-meter";
import { Sheet, type SheetHandle } from "../components/sheet";
import { Failed, Icon, Loading, Page, useTitle } from "../components/ui";
import { get, getText } from "../lib/api";
import { useWakeLock } from "../lib/keys";
import { deviceName, remote, useRemote, type Room } from "../lib/link";
import { usePhone, useTablet } from "../lib/phone";
import { usePrefs } from "../lib/prefs";
import type { Analysis } from "../lib/shop";
import { melodyFirst, partOnly } from "../music/arrange";
import { readScore, type Score } from "../music/model";
import { noteName } from "../music/names";
import type { Mark } from "../practice/align";
import { Booth } from "./record";
import { buildTimeline } from "../music/timeline";

/** PC 에서는 코드를 띄우고, 휴대폰에서는 코드를 적는다 */
export default function LinkPage() {
  const phone = usePhone(), tablet = useTablet(), [params] = useSearchParams();
  return phone || tablet || params.has("code") ? <Join code={params.get("code") ?? ""} /> : <Host />;
}

function Host() {
  const v = useRemote(), [room, setRoom] = useState<Room | null>(null), [err, setErr] = useState(""), [left, setLeft] = useState(0);
  const ask = async () => { setErr(""); try { const r = await remote.open(deviceName()); setRoom(r); } catch (e) { setErr((e as Error).message); } };
  useEffect(() => { if (!room?.expires_at) return; const f = () => setLeft(Math.max(0, Math.round((room.expires_at! - Date.now()) / 1000))); f(); const t = setInterval(f, 1000); return () => clearInterval(t); }, [room]);
  const on = v.room?.host && v.phones > 0;
  useEffect(() => { if (on) setRoom(null); }, [on]);
  const code = room?.code, svg = useMemo(() => { if (!code) return ""; const q = qrcode(0, "M"); q.addData(`${location.origin}/link?code=${code}`); q.make(); const n = q.getModuleCount(); let d = ""; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`; return `${n}|${d}`; }, [code]);
  const [n, d] = svg.split("|");
  return (
    <Page title="휴대폰 연결">
      <div className="max-w-2xl">
        {err && <Failed message={err} />}
        {on ? <section className="grid gap-4"><p className="flex items-center gap-2 text-lg font-bold text-good" role="status"><Icon name="check" />휴대폰 {v.phones}대가 연결되어 있습니다</p>
          <p>악보를 열고 연습하면 휴대폰에서 재생, 이동, 빠르기를 조절하고 음정을 볼 수 있습니다. 소리와 되풀이는 이 PC가 맡습니다.</p>
          <div className="flex flex-wrap gap-2"><Link className="btn btn-primary" to="/scores">악보 고르기</Link><button className="btn" onClick={() => void ask()}>한 대 더 연결</button><button className="btn" onClick={() => void remote.leave()}>연결 끊기</button></div></section>
          : !code && <section className="grid justify-items-start gap-4"><p>휴대폰을 리모컨과 음정계로 씁니다. 같은 누니 ID로 로그인한 내 휴대폰만 연결됩니다.</p><button className="btn btn-primary" onClick={() => void ask()}>연결 코드 만들기</button></section>}
        {code && left > 0 && <section className="mt-5 grid grid-cols-[232px_1fr] items-center gap-8" aria-label="연결 코드">
          <svg viewBox={`-2 -2 ${Number(n) + 4} ${Number(n) + 4}`} className="rounded-lg bg-white" role="img" aria-label="연결 QR 코드"><path d={d} fill="#000" shapeRendering="crispEdges" /></svg>
          <div><p>휴대폰 카메라로 찍거나, 휴대폰의 누니 뮤직에서 더보기, PC 연결을 열고 번호를 적으세요.</p><p className="mt-4 text-5xl font-bold tracking-wider tabular-nums" data-testid="pair-code">{code.slice(0, 4)} {code.slice(4)}</p><p className="mt-2 text-sm text-muted" role="timer">{Math.floor(left / 60)}분 {String(left % 60).padStart(2, "0")}초 안에 한 번만 쓸 수 있습니다.</p></div>
        </section>}
        {code && left === 0 && <p className="mt-4">코드가 만료되었습니다. <button className="font-semibold text-blue-dark underline" onClick={() => void ask()}>새 코드 만들기</button></p>}
      </div>
    </Page>
  );
}

function Join({ code }: { code: string }) {
  const v = useRemote(), nav = useNavigate(), [text, setText] = useState(code.replace(/\D/g, "").slice(0, 8)), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const go = async (c: string) => { setBusy(true); setErr(""); try { await remote.join(c, deviceName()); nav("/remote", { replace: true }); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  if (v.room && !v.room.host && v.state !== "gone") return <Navigate to="/remote" replace />;
  return (
    <Page title="PC 연결" back="/more">
      <form className="grid max-w-md gap-4" onSubmit={(e) => { e.preventDefault(); void go(text); }}>
        <p>PC의 누니 뮤직에서 휴대폰 연결을 누르면 여덟 자리 번호가 나옵니다.</p>
        <label className="grid gap-1 text-sm">연결 번호<input className="field h-16 text-center text-3xl font-bold tracking-widest tabular-nums" inputMode="numeric" autoComplete="one-time-code" maxLength={9} value={text.replace(/(\d{4})(?=\d)/, "$1 ")} onChange={(e) => setText(e.target.value.replace(/\D/g, "").slice(0, 8))} /></label>
        {err && <p className="text-loop" role="alert">{err}</p>}
        <button className="btn btn-primary min-h-14 text-lg" disabled={text.length !== 8 || busy}>{busy ? "연결하는 중" : code ? "이 PC와 연결" : "연결"}</button>
      </form>
    </Page>
  );
}

type Face = "control" | "pitch" | "score" | "film";
export function RemotePage() {
  useTitle("리모컨");
  const v = useRemote(), nav = useNavigate(), [face, setFace] = useState<Face>("control"), s = v.stand, here = s?.page === "practice" || s?.page === "stand";
  useWakeLock(v.state === "on");
  const [sc, setSc] = useState<{ key: string; xml: string; score: Score } | null>(null), [err, setErr] = useState("");
  useEffect(() => {
    if (!s?.version_id || face === "control") return; const key = s.version_id; if (sc?.key === key) return; let live = true;
    Promise.all([getText(`/versions/${key}/xml`), get<{ analysis: Analysis }>(`/versions/${key}/info`).catch(() => null)]).then(([x, i]) => { if (!live) return; const xml = partOnly(melodyFirst(x, i?.analysis.melody ?? 0), 0); setSc({ key, xml, score: readScore(xml) }); setErr(""); }, (e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [s?.version_id, face, sc?.key]);
  if (v.state === "off" || v.state === "gone") return <main className="grid min-h-dvh content-center gap-4 p-6 text-center"><h1 className="text-xl">{v.state === "gone" ? "연결이 끊겼습니다" : "연결된 PC가 없습니다"}</h1><p className="text-muted">PC에서 새 번호를 만들어 다시 연결하세요.</p><Link className="btn btn-primary" to="/link">번호 적기</Link><Link className="btn" to="/">홈으로</Link></main>;
  const lost = v.state !== "on" ? "다시 연결하는 중입니다" : !v.online ? "PC 화면이 닫혀 있습니다" : v.nack;
  return (
    <main className="remote">
      <header className="flex items-center gap-2 border-b border-line px-3 py-1.5"><button className="iconbtn" aria-label="뒤로" onClick={() => nav("/")}><Icon name="back" /></button><div className="min-w-0 flex-1"><h1 className="song truncate text-lg">{here ? s.title : "PC에서 악보를 열어 주세요"}</h1><p className="truncate text-sm text-muted">{here ? [s.label, s.mode].filter(Boolean).join(", ") : v.room?.name}</p></div><button className="btn btn-small" onClick={() => void remote.leave()}>끊기</button></header>
      {lost && <p className="bg-warn-soft px-4 py-2 text-center text-sm font-semibold text-warn" role="status">{lost}</p>}
      <div className="min-h-0 overflow-auto">{face === "control" ? (s?.page === "stand" ? <Pages on={v.state === "on" && v.online} /> : <Control on={here && v.state === "on" && v.online} />) : face === "film" ? <Film /> : !s?.version_id ? <p className="p-8 text-center text-muted">PC에서 악보를 열면 여기에 나타납니다.</p> : err ? <div className="p-4"><Failed message={err} /></div> : !sc ? <div className="p-4"><Loading /></div> : face === "pitch" ? <Ear score={sc.score} from={s.from} to={s.to} /> : <Follow key={sc.key} xml={sc.xml} score={sc.score} from={s.from} to={s.to} />}</div>
      <nav className="grid grid-cols-5 border-t border-line pb-[env(safe-area-inset-bottom)]" aria-label="휴대폰으로 할 일">{([["control", "리모컨", "play"], ["pitch", "음정계", "mic"], ["score", "악보", "score"], ["film", "연주 촬영", "video"]] as const).map(([k, n, i]) => <button key={k} className="grid min-h-15 place-items-center content-center gap-0.5 text-xs font-semibold text-muted aria-pressed:text-blue-dark" aria-pressed={face === k} onClick={() => setFace(k)}><Icon name={i} size={22} />{n}</button>)}<Link className="grid min-h-15 place-items-center content-center gap-0.5 text-xs font-semibold text-muted" to="/capture"><Icon name="camera" size={22} />악보 촬영</Link></nav>
    </main>
  );
}
function Control({ on }: { on: boolean }) {
  const s = useRemote().stand, play = s?.playing === "playing", send = remote.send.bind(remote), pill = "flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-lg bg-tint text-sm font-semibold aria-pressed:bg-blue-soft aria-pressed:text-blue-dark disabled:opacity-40";
  return (
    <div className="mx-auto grid h-full max-w-md content-evenly gap-4 p-5 landscape:max-w-3xl landscape:grid-cols-2">
      <div className="grid gap-3"><div className="flex items-center justify-between"><button className="btn size-18 px-0 text-3xl" aria-label="느리게" disabled={!on} onClick={() => send({ do: "bpm", v: (s?.bpm ?? 60) - 2 })}>−</button><p className="text-center"><b className="block text-6xl leading-none tabular-nums" data-testid="remote-bpm">{s?.bpm || ""}</b><span className="text-sm text-muted">BPM</span></p><button className="btn size-18 px-0 text-3xl" aria-label="빠르게" disabled={!on} onClick={() => send({ do: "bpm", v: (s?.bpm ?? 60) + 2 })}>＋</button></div>
        <p className="text-center text-sm" role="status">{play ? `${s!.round || 1}${s!.rounds ? `/${s!.rounds}` : ""}회 켜는 중` : s?.playing === "paused" ? "잠시 멈춤" : "멈춤"}</p></div>
      <div className="grid gap-4">
        <div className="grid grid-cols-[1fr_1.6fr_1fr] gap-3"><button className={pill} aria-label="이전 마디" disabled={!on} onClick={() => send({ do: "prev" })}><Icon name="prev" size={30} /></button><button className="grid min-h-28 place-items-center rounded-lg bg-blue text-white disabled:opacity-40" aria-label={play ? "일시정지" : "재생"} disabled={!on} onClick={() => send({ do: play ? "pause" : "play" })}><Icon name={play ? "pause" : "play"} size={52} /></button><button className={pill} aria-label="다음 마디" disabled={!on} onClick={() => send({ do: "next" })}><Icon name="next" size={30} /></button></div>
        <div className="grid grid-cols-4 gap-2"><button className={pill} disabled={!on} onClick={() => send({ do: "stop" })}><Icon name="stop" />멈춤</button><button className={pill} disabled={!on} aria-pressed={s?.rounds === 0 && on} onClick={() => send({ do: "repeat" })}><Icon name="repeat" />반복</button><button className={pill} disabled={!on} aria-pressed={!!s?.click && on} onClick={() => send({ do: "click" })}><Icon name="metronome" />박자</button><button className={pill} disabled={!on} aria-pressed={!!s?.recording && on} onClick={() => send({ do: "record" })}><Icon name="rec" fill={s?.recording} />{s?.recording ? "녹음 중" : "녹음"}</button></div>
        <div className="grid grid-cols-2 gap-3"><button className="btn min-h-14" disabled={!on} onClick={() => send({ do: "page", v: -1 })}>악보 위로</button><button className="btn min-h-14" disabled={!on} onClick={() => send({ do: "page", v: 1 })}>악보 아래로</button></div>
        {s && s.last !== undefined && <div className="grid gap-3 border-t border-line pt-4">
          <div className="grid grid-cols-2 gap-3">{([["첫 마디", s.from, (n: number) => [Math.min(n, s.to), s.to]], ["끝 마디", s.to, (n: number) => [s.from, Math.max(n, s.from)]]] as [string, number, (n: number) => [number, number]][]).map(([n, at, to]) => <div key={n} className="flex items-center justify-between rounded-lg bg-tint" role="group" aria-label={n}><button className="size-12 text-xl disabled:opacity-40" aria-label={`${n} 앞으로`} disabled={!on || at <= 0} onClick={() => send({ do: "range", v: to(at - 1) })}>−</button><span className="text-center text-xs text-muted">{n}<b className="block text-base text-ink tabular-nums">{at + 1}</b></span><button className="size-12 text-xl disabled:opacity-40" aria-label={`${n} 뒤로`} disabled={!on || at >= s.last!} onClick={() => send({ do: "range", v: to(at + 1) })}>＋</button></div>)}</div>
          <div className="flex items-center gap-3">{s.accomp !== null && s.accomp !== undefined && <label className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">반주<input type="range" className="h-12 min-w-0 flex-1 accent-blue" aria-label="반주 크기" min={0} max={1} step={0.1} disabled={!on} value={s.accomp} onChange={(e) => send({ do: "volume", v: Number(e.target.value) })} /></label>}<button className="btn" disabled={!on} aria-pressed={!!s.melody} onClick={() => send({ do: "melody" })}>가락 함께 듣기</button></div>
        </div>}
      </div>
    </div>
  );
}
/** 보면대가 열려 있으면 쪽만 넘긴다. 켜면서 누르게 화면을 반씩 나눈다 */
function Pages({ on }: { on: boolean }) {
  const s = useRemote().stand, turn = (v: number) => remote.send({ do: "page", v }), big = "grid min-h-40 place-items-center content-center gap-2 rounded-lg text-lg font-bold disabled:opacity-40";
  return <div className="mx-auto grid h-full max-w-lg grid-rows-[1fr_1.6fr] gap-3 p-4 landscape:grid-cols-[1fr_1.6fr] landscape:grid-rows-1"><button className={`${big} bg-tint`} disabled={!on || (s?.from ?? 1) <= 1} onClick={() => turn(-1)}><Icon name="prev" size={34} />이전 쪽</button><button className={`${big} bg-blue text-white`} disabled={!on} onClick={() => turn(1)}><Icon name="next" size={48} />다음 쪽</button></div>;
}
/** 휴대폰으로 연주를 찍는다. PC 가 울리는 동안 재생 위치를 함께 적어, 나중에 반주를 얹을 자리를 안다 */
function Film() {
  const v = useRemote(), s = v.stand, marks = useRef<Mark[]>([]), t0 = useRef(0), key = useRef("");
  useEffect(() => { const t = setInterval(() => { const p = remote.position(), st = remote.view.stand; if (p === null || !st || !t0.current) { key.current = ""; return; } const k = `${st.round}|${st.rate}|${remote.view.at}`; if (k === key.current) return; const prev = marks.current.at(-1), at = (performance.now() - t0.current) / 1000; key.current = k; if (prev && Math.abs(prev[1] + (at - prev[0]) * (prev[2] ?? 1) - p) < 0.25 && prev[2] === st.rate) return; if (marks.current.length < 200) marks.current.push([Math.round(at * 1000) / 1000, Math.round(p * 1000) / 1000, st.rate]); }, 100); return () => clearInterval(t); }, []);
  const on = s?.page === "practice", guide = on ? { score_id: s.score_id, range: { from: s.from, to: s.to, label: s.label }, bpm: s.bpm, marks: () => marks.current, begin: () => { marks.current = []; key.current = ""; t0.current = performance.now(); } } : undefined;
  return <div className="mx-auto grid max-w-lg gap-4 p-4"><Booth video title={on ? `${s.title} ${s.label}` : ""} piece={on ? s.piece_id : null} guide={guide} onSaved={() => { t0.current = 0; }} />
    {on && <button className="btn min-h-14" disabled={v.state !== "on" || !v.online} onClick={() => remote.send({ do: s.playing === "playing" ? "pause" : "play" })}><Icon name={s.playing === "playing" ? "pause" : "play"} />{s.playing === "playing" ? "PC 반주 멈추기" : "PC 반주 시작"}</button>}
    <p className="text-sm text-muted">{on ? "녹화를 먼저 시작한 뒤 반주를 켜세요. 영상에는 마이크로 들어온 소리가 담기고, 저장한 뒤 다듬기에서 반주를 얹고 시작을 맞출 수 있습니다." : "PC에서 연습 화면을 열면 어느 마디를 켰는지 함께 저장합니다."}</p></div>;
}
function Ear({ score, from, to }: { score: Score; from: number; to: number }) {
  const pf = usePrefs(), v = useRemote(), line = useMemo(() => buildTimeline(score, from, to), [score, from, to]), [now, setNow] = useState<{ hz: number; midi: number | null; cents: number | null } | null>(null), sent = useRef(0);
  const mic = useMic((l) => {
    const f = l.at(-1); if (!f) return;
    const sec = remote.position(), n = sec === null ? undefined : line.notes.findLast((x) => x.part === 0 && x.sec <= sec && x.sec + x.durSec > sec), midi = n?.midi ?? (f.hz ? Math.round(69 + 12 * Math.log2(f.hz / pf.a4)) : null), cents = f.hz && midi !== null ? 1200 * Math.log2(f.hz / (pf.a4 * 2 ** ((midi - 69) / 12))) : null;
    setNow({ hz: f.hz, midi, cents });
    if (performance.now() - sent.current > 90) { sent.current = performance.now(); remote.pitch({ hz: Math.round(f.hz * 10) / 10, midi: midi ?? 0, cents: cents === null ? null : Math.round(cents), sec, timing: false }); }
  });
  return (
    <div className="mx-auto grid h-full max-w-lg content-center gap-4 p-5">
      <p className="text-center text-5xl font-bold">{now?.midi ? noteName(now.midi) : "–"}</p>
      <PitchMeter big hz={now?.hz ?? 0} cents={mic.active ? now?.cents ?? null : null} midi={now?.midi ?? null} tolerance={pf.tolerance} />
      <button className={`btn min-h-14 text-lg ${mic.active ? "" : "btn-primary"}`} onClick={() => (mic.active ? mic.off() : void mic.on())}><Icon name="mic" />{mic.active ? "듣기 멈추기" : "악기 소리 듣기"}</button>
      {micText[mic.state] && <p className="text-loop" role="alert">{micText[mic.state]}</p>}
      <p className="text-center text-sm text-muted">{v.good ? "PC가 재생하는 음과 견줍니다." : "연결이 느려 지금은 음높이만 봅니다."} 박자는 연결 시차가 있어 판단하지 않습니다. PC에는 음높이 값만 보내고 소리는 보내지 않습니다.</p>
    </div>
  );
}
function Follow({ xml, score, from, to }: { xml: string; score: Score; from: number; to: number }) {
  const pf = usePrefs(), ref = useRef<SheetHandle>(null), line = useMemo(() => buildTimeline(score, from, to), [score, from, to]);
  useEffect(() => { let raf = 0, lit = "x", at = 0; const f = () => { const s = remote.position(), v = s === null ? undefined : line.visits.findLast((x) => x.sec <= s), ids = s === null ? [] : line.notes.filter((n) => n.sec <= s && n.sec + n.durSec > s).flatMap((n) => n.ids), k = `${v?.measure}${ids}`; if (k !== lit || performance.now() - at > 1000) { lit = k; at = performance.now(); ref.current?.light(ids, v?.measure ?? -1); } raf = requestAnimationFrame(f); }; f(); return () => cancelAnimationFrame(raf); }, [line]);
  return <div className="h-full"><Sheet ref={ref} xml={xml} score={score} zoom={pf.zoom} show={pf.show} marks={[]} hwang={pf.hwang} follow range={{ from, to }} /></div>;
}
