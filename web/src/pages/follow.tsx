import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Sheet, type SheetHandle } from "../components/sheet";
import { BenchPanel, Pill } from "../components/tool";
import { usePhone } from "../lib/phone";
import { Check, Chips, Failed, Icon, Loading, Modal, Stepper, useTitle } from "../components/ui";
import { api, useGet } from "../lib/api";
import { typing, useKeys, useWakeLock } from "../lib/keys";
import { usePrefs } from "../lib/prefs";
import type { Lesson, Link as ScoreLink } from "../lib/types";
import { useClip } from "../lib/use-clip";
import { useScore, type OpenScore } from "../lib/use-score";
import { buildTimeline } from "../music/timeline";
import { fine, followMap, followModes, followSteps, isClip, shift, tap, type FollowMode, type Sync } from "../practice/follow";
import { useLog } from "../practice/log";
import { useMarks } from "../practice/use-marks";

const rates = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25];

/** 강의 영상 속 연주를 보면서 악보를 따라 켠다 */
export default function FollowPage() {
  const { lessonId = "", linkId = "" } = useParams();
  const lesson = useGet<Lesson>(`/lessons/${lessonId}`), links = useGet<ScoreLink[]>(`/lessons/${lessonId}/links`);
  const link = links.data?.find((l) => l.id === linkId), score = useScore(link?.score_id);
  const error = lesson.error || links.error || score.error || (links.data && !link ? "연주 구간을 찾을 수 없습니다. 지웠거나 다른 강의로 옮겼을 수 있습니다." : link && !isClip(link) ? "시작과 끝, 악보를 모두 정한 연주 구간이 아닙니다." : "");
  if (error) return <main className="p-6"><Failed message={error} /><Link className="btn mt-4" to={`/videos?lesson=${lessonId}`}>동영상 관리</Link></main>;
  if (!lesson.data || !link || !score.data) return <main className="p-6"><Loading what="연주 영상과 악보를 여는 중입니다" /></main>;
  return <Follow key={link.id} lesson={lesson.data} link={link} open={score.data} onSaved={(l) => links.set(links.data!.map((x) => (x.id === l.id ? l : x)))} />;
}

function Follow({ lesson, link, open, onSaved }: { lesson: Lesson; link: ScoreLink; open: OpenScore; onSaved: (l: ScoreLink) => void }) {
  const phone = usePhone(), [part, setPart] = useState<null | "mode" | "rate" | "range" | "rounds">(null), nav = useNavigate(), pf = usePrefs(), [params] = useSearchParams();
  const { score, xml, row } = open, start = link.start_ms!, end = link.end_ms!, all = score.measures.length - 1;
  const m0 = Math.min(all, link.anchor.from ?? 0), m1 = Math.min(all, Math.max(m0, link.anchor.to ?? all));
  const line = useMemo(() => buildTimeline(score, m0, m1, link.anchor.once), [score, m0, m1, link.anchor.once]);
  const [sync, setSync] = useState<Sync>(link.anchor.sync ?? []);
  const map = useMemo(() => followMap(line, start, end, sync), [line, start, end, sync]);
  const count = line.visits.length, label = (v: number) => score.measures[line.visits[v].measure].label;
  const [mode, setMode] = useState<FollowMode>("together"), [chunk, setChunk] = useState(2), [rounds, setRounds] = useState(0), [rest, setRest] = useState(0);
  const [range, setRange] = useState({ from: 0, to: count - 1 }), whole = range.from === 0 && range.to === count - 1;
  const steps = useMemo(() => followSteps(line, map, range.from, range.to, mode, chunk, start, end), [line, map, range, mode, chunk, start, end]);
  const [step, setStep] = useState(0), [round, setRound] = useState(1), [wait, setWait] = useState(0), [finished, setFinished] = useState(false);
  const [panel, setPanel] = useState(() => innerWidth >= 900), [tapping, setTapping] = useState(params.get("sync") === "1"), [next, setNext] = useState(0), [failed, setFailed] = useState(""), [saved, setSaved] = useState("");
  const sheet = useRef<SheetHandle>(null), marks = useMarks(row.id, row.version_id);
  const title = link.label || link.piece_title;
  useTitle(`${title} 따라 하기`);

  const live = useRef({ step, round, tapping, lit: "", timer: 0 as unknown as ReturnType<typeof setTimeout> });
  live.current.step = step; live.current.round = round; live.current.tapping = tapping;
  const paint = (ms: number) => {
    const sec = map.toScore(ms);
    if (sec === null) { if (live.current.lit) { live.current.lit = ""; sheet.current?.light([], -1); } return; }
    const v = line.visits.findLast((x) => x.sec <= sec + 0.01) ?? line.visits[0], ids = map.exact || !tapping ? line.notes.filter((n) => n.sec <= sec + 0.01 && n.sec + n.durSec > sec + 0.01).flatMap((n) => n.ids) : [], key = `${v.measure}:${ids.join()}`;
    if (key !== live.current.lit) { live.current.lit = key; sheet.current?.light(ids, v.measure); }
  };
  const clip = useClip(lesson.video?.id, start, (ms) => {
    if (live.current.tapping) { if (ms >= end) clip.pause(); return; }
    const s = steps[live.current.step];
    if (!s) return;
    if (ms >= s.b || ms >= end) return advance();
    paint(ms);
  });
  const active = clip.playing || wait > 0;
  const log = useLog({ activity: "follow", piece_id: link.piece_id, score_id: row.id, mode, range: { label: whole ? title : `${title} ${label(range.from)}~${label(range.to)}마디` } }, clip.playing && !tapping);
  useWakeLock(active);

  const enter = (i: number, r: number, go: boolean) => {
    const s = steps[i];
    if (!s) return;
    live.current.step = i; live.current.round = r; setStep(i); setRound(r);
    clip.mute(s.mine);
    if (Math.abs(clip.now() - s.a) > 60) clip.seek(s.a);
    if (go) clip.play();
  };
  const advance = () => {
    const i = live.current.step + 1, turn = i >= steps.length;
    if (!turn) { // 이어지는 토막은 멈추지 않고 넘어간다. 되돌아가는 토막만 옮긴다
      const s = steps[i];
      live.current.step = i; setStep(i); clip.mute(s.mine);
      if (Math.abs(clip.now() - s.a) > 250) clip.seek(s.a);
      if (clip.video.current?.paused) clip.play();
      return;
    }
    log.round(null);
    if (rounds > 0 && live.current.round >= rounds) { clip.pause(); enter(0, 1, false); setFinished(true); return; }
    const r = live.current.round + 1;
    if (rest > 0) {
      clip.pause(); enter(0, r, false);
      let left = rest;
      setWait(left);
      const count = () => { left--; setWait(left); if (left > 0) live.current.timer = setTimeout(count, 1000); else clip.play(); };
      live.current.timer = setTimeout(count, 1000);
    } else enter(0, r, true);
  };
  const cancelWait = () => { clearTimeout(live.current.timer); setWait(0); };
  useEffect(() => () => clearTimeout(live.current.timer), []);
  const toggle = () => {
    setFinished(false);
    if (wait) { cancelWait(); return; }
    if (clip.playing) return clip.pause();
    if (!tapping) { const s = steps[live.current.step], t = clip.now(); clip.mute(!!s?.mine); if (s && (t < s.a - 60 || t >= s.b - 60)) clip.seek(s.a); } else clip.mute(false);
    clip.play();
  };
  const stop = () => { cancelWait(); clip.pause(); if (!tapping) enter(0, 1, false); else clip.seek(start); sheet.current?.light([], -1); live.current.lit = ""; };
  // 방법이나 구간을 바꾸면 처음 토막부터 다시 한다
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } if (tapping) return; cancelWait(); enter(0, 1, clip.playing); }, [mode, chunk, range, tapping]);

  const visitOf = (m: number) => { const v = line.visits.findIndex((x, i) => x.measure === m && i >= range.from && i <= range.to); return v >= 0 ? v : line.visits.findIndex((x) => x.measure === m); };
  const goto = (v: number) => {
    if (v < 0) return;
    if (tapping) { setNext(v); clip.seek(Math.max(start, map.toVideo(line.visits[v].sec) - 2000)); aim(v); return; }
    const i = steps.findIndex((s) => v >= s.from && v <= s.to);
    if (i < 0) return;
    cancelWait(); live.current.step = i; setStep(i); clip.mute(steps[i].mine);
    const t = map.toVideo(line.visits[v].sec);
    clip.seek(t); paint(t + 1);
  };
  const move = (by: number) => { const sec = map.toScore(clip.now()), v = sec === null ? 0 : line.visits.findLastIndex((x) => x.sec <= sec + 0.05); goto(Math.min(range.to, Math.max(range.from, v + by))); };
  const stepRate = (by: number) => { const i = rates.findIndex((r) => r >= clip.rate - 0.001); clip.setRate(rates[Math.min(rates.length - 1, Math.max(0, i + by))]); };

  // ---- 박자 맞추기 ----
  const aim = (v: number) => { const x = line.visits[v], till = line.visits[v + 1]?.sec ?? Infinity; sheet.current?.light(line.notes.filter((n) => n.sec >= x.sec - 0.001 && n.sec < till - 0.001).flatMap((n) => n.ids), x.measure); };
  const doTap = useCallback(() => {
    if (next >= count) return;
    setSync((s) => tap(s, next, clip.now()));
    setSaved("");
    setNext(next + 1);
    if (next + 1 < count) aim(next + 1);
  }, [next, count, line, clip.now]);
  useEffect(() => { if (tapping) { const t = setTimeout(() => { if (next < count) aim(next); }, 400); return () => clearTimeout(t); } }, [tapping]);
  useEffect(() => {
    if (!tapping) return;
    const f = (e: KeyboardEvent) => { if (typing(e) || e.repeat || e.code !== "Space") return; e.preventDefault(); e.stopPropagation(); (document.activeElement as HTMLElement | null)?.blur?.(); if (clip.playing) doTap(); else toggle(); };
    addEventListener("keydown", f, true);
    return () => removeEventListener("keydown", f, true);
  });
  const store = async (value: Sync, done = "박자를 저장했습니다.") => {
    setFailed(""); setSaved("");
    const anchor = { ...link.anchor, sync: value };
    if (!value.length) delete (anchor as { sync?: Sync }).sync;
    try {
      await api("PUT", `/links/${link.id}`, { lesson_id: link.lesson_id, piece_id: link.piece_id, section_id: link.section_id, score_id: link.score_id, start_ms: start, end_ms: end, anchor, label: link.label });
      onSaved({ ...link, anchor }); setSaved(done);
      return true;
    } catch (e) { setFailed((e as Error).message); return false; }
  };
  useKeys(pf.keys, tapping ? {} : { play: toggle, stop, prev: () => move(-1), next: () => move(1), slower: () => stepRate(-1), faster: () => stepRate(1) });

  const here = steps[step], pct = Math.min(100, Math.max(0, ((clip.time - start) / (end - start)) * 100));
  const back = params.get("back"), status = tapping ? "" : wait ? `${wait}초 쉬는 중` : active ? `${here?.mine ? "내 차례" : mode === "answer" ? "먼저 듣기" : followModes[mode]}${rounds ? ` · ${round}/${rounds}회` : ` · ${round}회째`}` : finished ? "연습을 마쳤습니다" : followModes[mode];
  // 휴대전화는 하나씩 창으로, PC 는 옆 칸에 모아 보인다
  const sections = {
    mode: <section><h2 className="mb-2 text-base phone:hidden">연습 방법</h2><Chips label="연습 방법" options={Object.entries(followModes) as [FollowMode, string][]} value={mode} onChange={setMode} />
                <p className="mt-2 text-sm text-muted">{{ together: "영상의 소리를 들으며 함께 켭니다.", answer: "한 토막을 듣고, 같은 화면을 소리 없이 다시 보며 혼자 켭니다.", mute: "영상의 활과 손만 보며 혼자 켭니다." }[mode]}</p>
                {mode === "answer" && <div className="mt-2"><Chips label="한 번에 들을 길이" options={[[1, "1마디"], [2, "2마디"], [4, "4마디"], [0, "구간 전체"]]} value={chunk} onChange={setChunk} /></div>}</section>,
    rate: <section><h2 className="mb-2 text-base phone:hidden">빠르기</h2><Chips label="영상 빠르기" options={rates.map((r) => [r, `${r}배`] as const)} value={clip.rate} onChange={clip.setRate} /></section>,
    range: <section className="grid gap-1"><h2 className="mb-1 text-base phone:hidden">마디 구간</h2>
                <Stepper label="처음" value={range.from + 1} min={1} max={count} unit={`${label(range.from)}마디`} onChange={(v) => setRange({ from: v - 1, to: Math.max(v - 1, range.to) })} />
                <Stepper label="끝" value={range.to + 1} min={1} max={count} unit={`${label(range.to)}마디`} onChange={(v) => setRange({ from: Math.min(v - 1, range.from), to: v - 1 })} />
                {!whole && <button className="btn btn-small justify-self-start" onClick={() => setRange({ from: 0, to: count - 1 })}>전체로</button>}</section>,
    rounds: <section className="grid gap-1"><h2 className="mb-1 text-base phone:hidden">반복</h2>
                <Check label="멈출 때까지 반복" on={rounds === 0} onChange={(v) => setRounds(v ? 0 : 3)} />
                {rounds > 0 && <Stepper label="횟수" value={rounds} min={1} max={99} unit="회" onChange={setRounds} />}
                <Stepper label="회 사이 쉬기" value={rest} min={0} max={30} unit="초" onChange={setRest} /></section>,
  };
  return (
    <div className="follow" data-panel={panel || tapping ? "open" : "closed"} data-playing={phone && active && !tapping ? "yes" : undefined}>
      <header className="bench-top" style={{ gridArea: "top" }}>
        <button className="iconbtn text-xl" aria-label="돌아가기" onClick={() => nav(back?.startsWith("/") && !back.startsWith("//") ? back : `/learn/${lesson.id}`)}>{phone ? <Icon name="back" /> : "←"}</button>
        <h1 className="min-w-0 flex-1 truncate text-base sm:text-lg">{title}</h1>
        <Link className="btn btn-small max-sm:hidden" to={`/practice/${row.id}`}>피아노로 연습</Link>
        {!phone && <button className="iconbtn" aria-label="연습 도구" aria-pressed={panel || tapping} disabled={tapping} onClick={() => setPanel(!panel)}><Icon name="tools" /></button>}
      </header>
      {phone && !tapping && <nav className="bench-chips strip" aria-label="연습 설정">
        <Pill name="빠르기" onClick={() => setPart("rate")}>{`${clip.rate}배`}</Pill>
        <Pill name="방법" onClick={() => setPart("mode")}>{followModes[mode]}</Pill>
        <Pill name="마디" on={!whole} onClick={() => setPart("range")}>{whole ? "전체" : `${label(range.from)}~${label(range.to)}`}</Pill>
        <Pill name="반복" onClick={() => setPart("rounds")}>{rounds ? `${rounds}회` : "계속"}</Pill>
      </nav>}
      <section className="follow-video" aria-label="연주 영상">
        <video {...clip.props} onClick={toggle} aria-label={title} />
        {clip.waiting && !clip.error && <p className="absolute rounded-full bg-black/70 px-4 py-1.5 text-sm text-white" role="status">영상을 받는 중입니다</p>}
        {here?.mine && active && <p className="absolute top-2 left-2 rounded-full bg-blue px-4 py-1.5 font-bold text-white" role="status">내 차례</p>}
        {phone && status && active && !here?.mine && <p className="absolute top-2 left-2 rounded-full bg-black/65 px-3 py-1 text-sm font-semibold text-white" role="status">{status} · {clip.rate}배</p>}
        {wait > 0 && <p className="absolute grid size-24 place-items-center rounded-full bg-black/70 text-5xl font-bold text-white">{wait}</p>}
        {clip.error && <div className="absolute inset-0 grid place-content-center gap-3 bg-ink/90 p-4 text-center text-white" role="alert"><p>{clip.error}</p><button className="btn mx-auto text-ink" onClick={clip.retry}>다시 시도</button></div>}
      </section>
      <section className="follow-sheet" aria-label="악보">
        <Sheet ref={sheet} xml={xml} score={score} zoom={pf.zoom} show={pf.show} marks={marks.marks} hwang={pf.hwang} follow range={whole || tapping ? null : { from: line.visits[range.from].measure, to: line.visits[range.to].measure }}
          onNote={(id) => { const n = score.notes.find((x) => x.id === id); if (n) goto(visitOf(n.measure)); }} onMeasure={(m) => goto(visitOf(m))} />
      </section>
      {(panel || tapping) && (
        <BenchPanel className="follow-panel" onClose={tapping ? undefined : () => setPanel(false)}>
          <div className={phone ? "follow-panel-body" : "contents"}>
          {failed && <Failed message={failed} />}
          {tapping ? (
            <div className="grid gap-3">
              <h2 className="text-lg">박자 맞추기</h2>
              <p className="text-sm text-muted">영상을 재생하고, 각 마디의 첫 음이 나는 순간마다 단추나 스페이스 키를 누르세요. 악보에서 파랗게 보이는 마디가 이번에 누를 마디입니다. 마디를 누르면 그 자리부터 다시 맞춥니다.</p>
              <p className="rounded-xl bg-tint px-4 py-3 text-center font-semibold" role="status">{next < count ? <>이번 마디 <b className="text-2xl text-blue-dark">{label(next)}</b> <span className="text-sm text-muted">{next + 1}/{count}</span></> : "끝까지 맞췄습니다. 저장해 주세요."}</p>
              <button className="btn btn-primary min-h-20 text-xl" disabled={next >= count} onPointerDown={(e) => { e.preventDefault(); if (clip.playing) doTap(); else toggle(); }}>{clip.playing ? "마디 첫 음에 누르기" : "영상 재생"}</button>
              <div className="flex flex-wrap gap-2"><button className="btn btn-small" disabled={!sync.length} onClick={() => { const v = Math.max(0, next - 1); setSync(sync.filter(([x]) => x !== v)); goto(v); }}>한 마디 되돌리기</button><button className="btn btn-small" onClick={() => { clip.pause(); setSync([]); setNext(0); clip.seek(start); aim(0); }}>처음부터 다시</button></div>
              <div className="flex flex-wrap items-center gap-2 text-sm">전체를<button className="btn btn-small" disabled={!sync.length} onClick={() => setSync(shift(sync, -50, start))}>0.05초 당기기</button><button className="btn btn-small" disabled={!sync.length} onClick={() => setSync(shift(sync, 50, start))}>0.05초 늦추기</button></div>
              <div className="flex flex-wrap gap-2 border-t border-line pt-3"><button className="btn btn-primary" disabled={!sync.length} onClick={() => { clip.pause(); void store(sync).then((ok) => { if (ok) setTapping(false); }); }}>저장</button><button className="btn" onClick={() => { clip.pause(); setSync(link.anchor.sync ?? []); setTapping(false); }}>그만두기</button></div>
            </div>
          ) : (
            <div className="grid gap-4">
              {!map.exact && <div className="rounded-xl bg-[#fff0d0] px-4 py-3 text-sm text-[#7a4d00]"><p>아직 박자를 맞추지 않아 악보의 위치는 어림한 것입니다.</p><button className="mt-1 font-semibold underline" onClick={() => { stop(); setNext(0); setTapping(true); }}>악보와 박자 맞추기</button></div>}
              {!phone && <>{sections.mode}{sections.rate}{sections.range}{sections.rounds}</>}
              <section className="flex flex-wrap gap-2 border-t border-line pt-3">{map.exact && <button className="btn btn-small" onClick={() => { stop(); setNext(0); setTapping(true); }}>박자 다시 맞추기</button>}<Link className="btn btn-small" to={`/videos?lesson=${lesson.id}&clip=${link.id}`}>구간 고치기</Link><Link className="btn btn-small sm:hidden" to={`/practice/${row.id}`}>피아노로 연습</Link></section>
              {saved && <p className="text-sm" role="status">{saved}</p>}
            </div>
          )}
          </div>
        </BenchPanel>
      )}
      {part && <Modal title={{ mode: "연습 방법", rate: "빠르기", range: "마디 구간", rounds: "반복과 쉬는 시간" }[part]} onClose={() => setPart(null)}>{sections[part]}</Modal>}
      {phone ? !tapping && <footer className="bench-bar phone-bar" style={{ gridArea: "bar" }}>
        <button className="barbtn" aria-label="멈춤" onClick={stop}><Icon name="stop" />처음</button>
        <button className="barbtn" aria-label="이전 마디" onClick={() => move(-1)}><Icon name="prev" />이전</button>
        <button className="playbtn" aria-label={active ? "일시정지" : "연습 시작"} onClick={toggle}><Icon name={active ? "pause" : "play"} size={32} /></button>
        <button className="barbtn" aria-label="다음 마디" onClick={() => move(1)}><Icon name="next" />다음</button>
        <button className="barbtn" aria-label="연습 도구" aria-pressed={panel} onClick={() => setPanel(!panel)}><Icon name="tools" />도구</button>
      </footer> : <footer className="bench-bar" style={{ gridArea: "bar" }}>
        <button className="barbtn" aria-label="이전 마디" disabled={tapping} onClick={() => move(-1)}><Icon name="prev" />이전</button>
        <button className="playbtn" aria-label={active ? "일시정지" : "연습 시작"} onClick={toggle}><Icon name={active ? "pause" : "play"} size={30} /></button>
        <button className="barbtn" aria-label="멈춤" onClick={stop}><Icon name="stop" />처음</button>
        <button className="barbtn" aria-label="다음 마디" disabled={tapping} onClick={() => move(1)}><Icon name="next" />다음</button>
        <span className="flex items-center gap-1 rounded-xl bg-tint px-1" role="group" aria-label="영상 빠르기 조절"><button className="step border-0 bg-transparent" aria-label="느리게" onClick={() => stepRate(-1)}>−</button><span className="w-12 text-center font-bold tabular-nums">{clip.rate}배</span><button className="step border-0 bg-transparent" aria-label="빠르게" onClick={() => stepRate(1)}>＋</button></span>
        <span className="hidden min-w-40 flex-1 items-center gap-2 text-sm text-muted sm:flex"><i className="h-1.5 flex-1 overflow-hidden rounded-full bg-tint"><i className="block h-full bg-blue" style={{ width: `${pct}%` }} /></i><span className="tabular-nums" data-testid="clip-time">{fine(clip.time - start)}</span></span>
        <span className="hidden min-w-32 text-sm text-muted lg:block" role="status">{status}</span>
      </footer>}
    </div>
  );
}
