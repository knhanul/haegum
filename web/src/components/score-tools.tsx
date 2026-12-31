import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api, get, getText, useGet } from "../lib/api";
import { bytes, when } from "../lib/format";
import { dropScore, keepScore, useOffline } from "../lib/offline";
import { wakeJobs, type Analysis, type Layer } from "../lib/shop";
import type { Annotation, EngineJob, PartSetting, Recording, Report, Score } from "../lib/types";
import { withMarks } from "../music/edit";
import { readScore } from "../music/model";
import { Bar, Check, Failed } from "./ui";

export const formatNames: Record<string, string> = { mscz: "MuseScore (MSCZ)", musicxml: "MusicXML", mxl: "압축 MusicXML (MXL)", pdf: "PDF", mid: "MIDI", mp3: "MP3 소리", svg: "SVG 그림", png: "PNG 그림" };
const busy = (j: EngineJob) => j.state === "queued" || j.state === "running";
const kinds: Record<string, string> = { pitch: "음높이", length: "길이", missing: "빠진 음", extra: "더해진 음", added: "더해진 음", lost: "빠진 음", text: "글자", symbol: "글자", lyric: "노랫말", chord: "코드", repeat: "되풀이", measure: "마디" };

/** 악보를 다시 열어 비교한 결과 */
export function ReportView({ r }: { r: Report | Record<string, never> | null }) {
  if (!r || !("measures" in r) || !r.measures) return null;
  const rep = r as Report, same = rep.ok && !rep.diffs?.length;
  return <details className="text-sm" open={!same}><summary className={same ? "text-good" : "text-warn"}>{same ? "다시 열어 비교했고 달라진 곳이 없습니다" : `다시 열어 비교하니 ${rep.diffs?.length ?? 0}곳이 다릅니다`}</summary>
    <p className="mt-1 text-muted">마디 {rep.measures[0]}/{rep.measures[1]}, 음 {rep.notes[0]}/{rep.notes[1]}, 글자 {rep.texts[0]}/{rep.texts[1]}</p>
    {!!rep.diffs?.length && <ul className="mt-1 max-h-40 overflow-auto">{rep.diffs.slice(0, 40).map((d, i) => <li key={i}>{d.measure + 1}마디 {kinds[d.kind] ?? d.kind}: {d.before || "없음"} 대신 {d.after || "없음"}</li>)}</ul>}</details>;
}

/** 필요할 때만 만드는 내보내기. 같은 판과 설정으로 만든 것은 다시 쓴다 */
export function Exporter({ s, name }: { s: Score; name: string }) {
  const jobs = useGet<EngineJob[]>(`/exports?score_id=${s.id}`), [fmt, setFmt] = useState("pdf"), [mine, setMine] = useState(true), [err, setErr] = useState(""), [wait, setWait] = useState(false), live = jobs.data?.some(busy);
  useEffect(() => { if (!live) return; const t = setInterval(jobs.reload, 1500); return () => clearInterval(t); }, [live, jobs.reload]);
  const make = async () => {
    setErr(""); setWait(true);
    try {
      let xml = "";
      if (mine) {
        const [src, marks, layer] = await Promise.all([getText(`/versions/${s.version_id}/xml`), get<Annotation[]>(`/scores/${s.id}/annotations`), get<Layer>(`/fingering/layers/${s.version_id}`).catch(() => null)]), set = new Set(layer?.fingers.map((f) => f.note_id));
        const all = [...marks.filter((a) => a.anchor.note && a.data.v && !(a.kind === "finger" && set.has(a.anchor.note))).map((a) => ({ kind: a.kind, note: a.anchor.note, m: a.anchor.m ?? 0, b: a.anchor.b ?? 0, p: a.anchor.p, value: a.data.v! })), ...(layer?.fingers ?? []).filter((f) => f.raw).map((f) => { const n = readNote(src, f.note_id); return n && { kind: "finger" as const, note: f.note_id, m: n.measure, b: n.at, p: n.midi ?? undefined, value: f.raw }; }).filter((x) => !!x)];
        if (all.length) xml = withMarks(src, all as Parameters<typeof withMarks>[1]);
      }
      if (fmt === "musicxml") { const { downloadBlob } = await import("../audio/recorder"); downloadBlob(new Blob([xml || (await getText(`/versions/${s.version_id}/xml`))], { type: "application/vnd.recordare.musicxml+xml" }), `${name}.musicxml`); }
      else { await api("POST", "/exports", { version_id: s.version_id, format: fmt, settings: xml ? "marks" : "", xml }); wakeJobs(); jobs.reload(); }
    } catch (e) { setErr((e as Error).message); }
    setWait(false);
  };
  return (
    <section><h3 className="mb-1">내려받기</h3>
      {err && <Failed message={err} />}
      <div className="flex flex-wrap items-center gap-2"><select className="field field-small w-auto" aria-label="파일 형식" value={fmt} onChange={(e) => setFmt(e.target.value)}>{Object.entries(formatNames).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select><Check label="내 운지와 표시 넣기" on={mine} onChange={setMine} /><button className="btn btn-small btn-primary" disabled={wait} onClick={() => void make()}>{wait ? "준비 중" : "만들기"}</button></div>
      <ul className="mt-2 text-sm">{jobs.data?.filter((j) => j.kind === "export").slice(0, 8).map((j) => <li key={j.id} className="grid gap-1 border-b border-line py-2"><span className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{j.name}</span>{j.state === "done" ? <a className="btn btn-small" href={`/api/v1/files/${j.file_id}/content?download=1`}>받기</a> : j.state === "failed" ? <button className="btn btn-small" onClick={() => void api("POST", `/exports/${j.id}/retry`).then(jobs.reload, (e: Error) => setErr(e.message))}>다시 시도</button> : <span className="text-muted">{j.state === "running" ? "만드는 중" : "차례를 기다리는 중"}</span>}</span>{j.state === "failed" && <span className="text-loop">{j.message}</span>}{j.state === "done" && <ReportView r={j.report} />}</li>)}</ul>
    </section>
  );
}
let noteCache: { xml: string; map: Map<string, ReturnType<typeof readScore>["notes"][number]> } | null = null;
const readNote = (xml: string, id: string) => { if (noteCache?.xml !== xml) noteCache = { xml, map: new Map(readScore(xml).notes.map((n) => [n.id, n])) }; return noteCache.map.get(id); };

/** 처음 올렸거나 NAS 에서 찾은 파일의 자리 */
export function Origins({ s }: { s: Score }) {
  const list = useGet<{ id: string; origin: string; path: string; size_bytes: number; mtime_ms: number; state: string }[]>(`/sources?score_id=${s.id}`);
  if (!list.data?.length) return null;
  return <section><h3 className="mb-1">가져온 자리</h3><ul className="text-sm">{list.data.map((x) => <li key={x.id} className="border-b border-line py-1.5"><span className="break-all">{x.origin === "nas" ? "NAS: " : "올린 파일: "}{x.path}</span><span className="text-muted"> {bytes(x.size_bytes)}{x.mtime_ms > 0 && `, ${when(x.mtime_ms)} 수정`}</span>{x.state === "missing" && <span className="badge badge-warn ml-1">지금은 보이지 않음</span>}</li>)}</ul>{list.data.some((x) => x.state === "missing") && <p className="mt-1 text-sm text-muted">악보와 연습 기록은 그대로입니다. 파일을 옮겼다면 악보 등록에서 폴더를 다시 훑으면 이어집니다.</p>}</section>;
}

/** 숨긴 성부, 소리 끈 성부와 이름 */
export function PartsEditor({ s, onSaved }: { s: Score; onSaved: () => void }) {
  const info = useGet<{ analysis: Analysis; report: Report | Record<string, never> }>(`/versions/${s.version_id}/info`), [v, setV] = useState<Record<string, PartSetting>>(s.parts ?? {}), [err, setErr] = useState("");
  const put = async (i: number, p: PartSetting) => { const n = { ...v, [i]: { ...v[i], ...p } }; setV(n); setErr(""); try { await api("PUT", `/scores/${s.id}/parts`, n); onSaved(); } catch (e) { setErr((e as Error).message); } };
  const a = info.data?.analysis; if (!a) return null;
  return <section><h3 className="mb-1">성부</h3>{err && <Failed message={err} />}<table className="rows"><thead><tr><th>이름</th><th>쓰임</th><th>악보</th><th>소리</th></tr></thead><tbody>{a.parts.map((p, i) => { const o = v[i] ?? {}; return <tr key={i}><td className="truncate">{o.name || p.name || p.instrument || `성부 ${i + 1}`}</td><td className="text-muted">{i === a.melody ? "가락" : a.accomp.includes(i) ? "반주" : "다른 성부"}</td><td><input type="checkbox" className="size-5 accent-blue" aria-label={`${p.name || i + 1} 악보에 보이기`} checked={!(o.hidden ?? (p.hidden || (p.duplicate ?? -1) >= 0))} onChange={(e) => void put(i, { hidden: !e.target.checked })} /></td><td><input type="checkbox" className="size-5 accent-blue" aria-label={`${p.name || i + 1} 소리 내기`} checked={!(o.mute ?? p.muted)} onChange={(e) => void put(i, { mute: !e.target.checked })} /></td></tr>; })}</tbody></table>
    {info.data?.report && <div className="mt-2"><ReportView r={info.data.report} /></div>}</section>;
}

export function KeepOffline({ s, takes }: { s: Score; takes: Recording[] }) {
  const v = useOffline(), has = v.kept.find((k) => k.id === s.id), mine = takes.filter((t) => t.score_id === s.id).slice(0, 3), [sound, setSound] = useState(false), [p, setP] = useState<number | null>(null), [err, setErr] = useState("");
  const keep = async () => { setErr(""); setP(0); try { await keepScore(s, sound ? mine.map((t) => t.file_id) : [], setP); } catch (e) { setErr((e as Error).message); } setP(null); };
  return <section><h3 className="mb-1">인터넷 없이 보기</h3>{err && <Failed message={err} />}
    {has ? <p className="flex flex-wrap items-center gap-2 text-sm">이 기기에 저장했습니다 ({bytes(has.bytes)}). <button className="btn btn-small" onClick={() => void dropScore(s.id)}>지우기</button><Link className="underline" to="/offline">저장한 악보 모두 보기</Link></p> : p !== null ? <Bar percent={p * 100} label="이 기기에 저장" /> : <div className="flex flex-wrap items-center gap-3">{mine.length > 0 && <Check label={`최근 녹음 ${mine.length}개도`} on={sound} onChange={setSound} />}<button className="btn btn-small" onClick={() => void keep()}>이 기기에 저장</button></div>}</section>;
}
