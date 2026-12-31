import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Bar, Check, Confirm, Desk, Failed, Icon, Loading, Modal, Page, useTitle } from "../components/ui";
import { useEngine } from "../components/shell";
import { api, get, useGet } from "../lib/api";
import { bytes, when } from "../lib/format";
import { InstrumentSelect, useInstruments } from "../lib/instruments";
import { usePhone } from "../lib/phone";
import { send, stateName, verdictName, wakeJobs, type Batch, type Item } from "../lib/shop";

const batchState: Record<Batch["state"], string> = { preview: "고르는 중", scanning: "폴더를 읽는 중", running: "등록하는 중", paused: "잠시 멈춤", done: "끝남", failed: "멈춤" };
const accept = ".mscz,.mscx,.musicxml,.xml,.mxl,.pdf,.jpg,.jpeg,.png,.mid,.midi,.zip";
const good = /\.(mscz|mscx|musicxml|xml|mxl|pdf|jpe?g|png|midi?|zip)$/i;
const tones: Partial<Record<string, string>> = { review: "badge badge-warn", edition: "badge badge-warn", ready: "badge badge-good", failed: "badge badge-bad", error: "badge badge-bad", new: "badge" };

/** 끌어다 놓은 폴더 안까지 읽는다 */
async function dropped(d: DataTransfer): Promise<{ file: File; path: string }[]> {
  const out: { file: File; path: string }[] = [];
  const walk = async (e: any, base: string): Promise<void> => {
    if (e.isFile) { const file = await new Promise<File>((ok, no) => e.file(ok, no)); out.push({ file, path: base + file.name }); return; }
    const r = e.createReader();
    for (;;) { const l: any[] = await new Promise((ok, no) => r.readEntries(ok, no)); if (!l.length) break; for (const x of l) await walk(x, `${base}${e.name}/`); }
  };
  const entries = Array.from(d.items).map((i) => (i as any).webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return Array.from(d.files).map((file) => ({ file, path: file.name }));
  for (const e of entries) await walk(e, "");
  return out;
}

export default function ImportPage() {
  useTitle("악보 등록");
  const phone = usePhone(), [params, setParams] = useSearchParams(), id = params.get("b") ?? "";
  const list = useGet<Batch[]>("/imports"), [data, setData] = useState<{ batch: Batch; items: Item[] } | null>(null);
  const [err, setErr] = useState(""), [up, setUp] = useState<{ name: string; n: number; all: number; p: number } | null>(null), [over, setOver] = useState(false), [nas, setNas] = useState(false);
  const file = useRef<HTMLInputElement>(null), dir = useRef<HTMLInputElement>(null), stop = useRef(false);
  const load = useCallback(async () => { if (!id) { setData(null); return; } try { setData(await get(`/imports/${id}`)); } catch (e) { setErr((e as Error).message); } }, [id]);
  useEffect(() => { setData(null); void load(); }, [load]);
  const live = data && ["running", "scanning"].includes(data.batch.state);
  useEffect(() => { if (!live) return; const t = setInterval(() => void load(), 2500); return () => clearInterval(t); }, [live, load]);
  useEffect(() => { if (data && !live) list.reload(); }, [data?.batch.state]);

  const add = async (found: { file: File; path: string }[]) => {
    const files = found.filter((f) => good.test(f.path) && !/(^|\/)(\.|__MACOSX)/.test(f.path)), left = found.length - files.length;
    if (!files.length) return setErr("등록할 수 있는 악보가 없습니다. MuseScore, MusicXML, PDF, 사진, MIDI, ZIP 파일을 골라 주세요.");
    setErr(left ? `악보가 아닌 파일 ${left}개는 넣지 않았습니다.` : ""); stop.current = false;
    try {
      let b = data?.batch;
      if (!b || b.state !== "preview") { b = await api<Batch>("POST", "/imports", { name: files.length === 1 ? files[0].file.name.normalize("NFC") : files[0].path.includes("/") ? files[0].path.split("/")[0].normalize("NFC") : `악보 ${files.length}개` }); setParams({ b: b.id }); }
      for (const [i, f] of files.entries()) {
        if (stop.current) break;
        const show = (p: number) => setUp({ name: f.file.name, n: i + 1, all: files.length, p: ((i + p) / files.length) * 100 });
        show(0);
        await send(`/imports/${b.id}/files?path=${encodeURIComponent(f.path.normalize("NFC"))}`, f.file, show).catch((e: Error) => setErr(`${f.file.name}: ${e.message}`));
      }
      setUp(null); setData(await get(`/imports/${b.id}`)); list.reload();
    } catch (e) { setErr((e as Error).message); setUp(null); }
  };
  const pick = (l: FileList | null) => { if (l?.length) void add(Array.from(l).map((file) => ({ file, path: file.webkitRelativePath || file.name }))); };
  const dropZone = {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(true); }, onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); void dropped(e.dataTransfer).then(add, (x: Error) => setErr(x.message)); },
  };
  const inputs = <>
    <input ref={file} type="file" multiple hidden accept={accept} aria-label="등록할 파일" onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
    <input ref={dir} type="file" multiple hidden {...{ webkitdirectory: "" }} aria-label="등록할 폴더" onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
  </>;
  const messages = <>
    {err && <div className="m-3"><Failed message={err} /></div>}
    {up && <div className="m-3 rounded-lg bg-tint p-3" role="status"><div className="mb-2 flex items-center justify-between gap-3 text-sm"><span className="truncate">{up.n}/{up.all} {up.name}</span><button className="btn btn-small" onClick={() => { stop.current = true; }}>그만 올리기</button></div><Bar percent={up.p} label="올리기" /></div>}
  </>;
  const nasModal = nas && <Folders onClose={() => setNas(false)} onPick={(b) => { setNas(false); setParams({ b: b.id }); list.reload(); }} />;

  if (phone) return (
    <Page title="악보 등록">
      {inputs}
      {!id ? <div className="grid gap-3">
        <Link className="btn btn-primary min-h-15 text-lg" to="/capture"><Icon name="camera" />종이 악보 촬영</Link>
        <div className="grid grid-cols-2 gap-2"><button className="btn min-h-13" onClick={() => file.current?.click()}>파일 고르기</button><button className="btn min-h-13" onClick={() => setNas(true)}>NAS 폴더</button></div>
        <p className="text-sm text-muted">MuseScore, MusicXML, PDF, 사진, MIDI, ZIP 파일을 넣을 수 있습니다. 원본은 바꾸지 않습니다.</p>
      </div> : <button className="btn mb-3 w-full" onClick={() => setParams({})}>다른 파일 등록하기</button>}
      <div className="-mx-3">{messages}</div>
      {id && (data ? <Items key={id} data={data} reload={load} phone onGone={() => { setParams({}); list.reload(); }} /> : <Loading />)}
      {!id && !!list.data?.length && <section className="mt-7"><h2 className="mb-1 text-lg">등록 기록</h2><ul>{list.data.map((b) => <li key={b.id}><button className="flex w-full items-center justify-between gap-3 border-b border-line py-3 text-left" onClick={() => setParams({ b: b.id })}><span className="min-w-0"><b className="block truncate">{b.name}</b><span className="text-sm text-muted">{when(b.created_at)}, {b.total}개</span></span><span className="flex-none text-sm">{batchState[b.state]}</span></button></li>)}</ul></section>}
      {nasModal}
    </Page>
  );
  return (
    <main className="desk" {...dropZone}>
      {inputs}
      <Desk title="악보 등록" sub={data?.batch.name} tools={<><button className="btn btn-primary" onClick={() => file.current?.click()}>파일 고르기</button><button className="btn" onClick={() => dir.current?.click()}>폴더 고르기</button><button className="btn" onClick={() => setNas(true)}>NAS에서 찾기</button></>}
        left={<div className="tree"><button aria-pressed={!id} onClick={() => setParams({})}>새로 등록</button><h2>등록 기록</h2>{list.data?.map((b) => <button key={b.id} aria-pressed={b.id === id} onClick={() => setParams({ b: b.id })}><span className="min-w-0"><span className="block truncate">{b.name}</span><small>{batchState[b.state]}</small></span><small>{b.total}</small></button>)}{list.data?.length === 0 && <p className="px-2 text-muted">아직 없습니다.</p>}<Watches onScan={list.reload} /></div>}>
        <div className="flex h-full flex-col">
          {messages}
          {id ? data ? <Items key={id} data={data} reload={load} onGone={() => { setParams({}); list.reload(); }} /> : !err && <div className="m-3"><Loading /></div>
            : <div className={`m-4 grid flex-1 place-content-center gap-3 rounded-lg border-2 border-dashed p-8 text-center ${over ? "border-blue bg-blue-soft" : "border-edge"}`}>
              <p className="text-xl font-bold">악보 파일이나 폴더를 여기에 놓으세요</p>
              <p className="text-muted">MuseScore(MSCZ, MSCX), MusicXML, MXL, PDF, JPG, PNG, MIDI, ZIP</p>
              <p className="mx-auto max-w-md text-sm text-muted">넣은 다음 무엇을 등록할지 먼저 보여 줍니다. 이미 있는 파일은 건너뛰고, 같은 곡으로 보이는 파일은 판본 후보로 묶습니다. 원본은 바꾸지 않습니다.</p>
              <p className="text-sm"><Link className="text-blue-dark underline" to="/scores/new">곡 하나를 자세히 적어 등록하기</Link></p>
            </div>}
        </div>
      </Desk>
      {nasModal}
    </main>
  );
}

const filters: [string, string, (i: Item) => boolean][] = [["all", "모두", () => true], ["new", "신규", (i) => i.verdict === "new"], ["same", "같은 파일", (i) => i.verdict === "same"], ["edition", "판본 후보", (i) => i.verdict === "edition"], ["review", "확인 필요", (i) => i.state === "review"], ["ready", "사용 가능", (i) => i.state === "ready"], ["bad", "실패", (i) => i.verdict === "error" || i.state === "failed"]];
function Items({ data: { batch: b, items }, reload, phone, onGone }: { data: { batch: Batch; items: Item[] }; reload: () => Promise<void>; phone?: boolean; onGone: () => void }) {
  const [f, setF] = useState("all"), [open, setOpen] = useState<string | null>(null), [err, setErr] = useState(""), [ask, setAsk] = useState(false), eng = useEngine(), inst = useInstruments();
  const shown = useMemo(() => items.filter(filters.find((x) => x[0] === f)![2]), [items, f]), it = items.find((x) => x.id === open);
  const run = async (fn: () => Promise<unknown>) => { setErr(""); try { await fn(); await reload(); wakeJobs(); } catch (e) { setErr((e as Error).message); } };
  const patch = (ids: string[], v: object) => run(() => api("PATCH", `/imports/${b.id}/items`, { ids, ...v }));
  const pre = b.state === "preview", chosen = items.filter((i) => i.selected && i.state === "preview").length, failed = items.filter((i) => i.state === "failed" && i.verdict !== "error").length, left = (b.counts.waiting ?? 0) + (b.counts.converting ?? 0), finished = b.total - left - (b.counts.preview ?? 0);
  const pickable = shown.filter((i) => i.state === "preview" && i.verdict !== "same" && i.verdict !== "error");
  const status = (i: Item) => (i.state === "preview" || i.state === "skipped" ? <span className={tones[i.verdict] ?? "text-sm text-muted"}>{verdictName[i.verdict]}{i.state === "skipped" && i.verdict !== "same" ? ", 건너뜀" : ""}</span> : <span className={tones[i.state] ?? "text-sm text-muted"}>{stateName[i.state]}</span>);
  const why = (i: Item) => i.error || i.reason;
  const go = (i: Item) => i.score_id && <Link className="btn btn-small" to={i.state === "review" ? `/dictionary?tab=lines&v=${i.version_id ?? ""}` : i.version_id ? `/practice/${i.score_id}` : `/pieces/${i.piece_id}`}>{i.state === "review" && i.version_id ? "기호 확인" : "열기"}</Link>;
  const actions = (
    <>
      {pre ? <label className="flex items-center gap-2 text-sm">악기<InstrumentSelect value={b.instrument} label="등록할 악보의 악기" onChange={(instrument) => void run(() => api("PATCH", `/imports/${b.id}`, { instrument }))} /></label> : <span className="badge">{inst.name(b.instrument)}</span>}
      {pre && <button className="btn btn-primary" disabled={!chosen} onClick={() => void run(() => api("POST", `/imports/${b.id}/start`))}>고른 {chosen}개 등록하기</button>}
      {b.state === "running" && <button className="btn" onClick={() => void run(() => api("POST", `/imports/${b.id}/pause`))}><Icon name="pause" size={16} />잠시 멈추기</button>}
      {b.state === "paused" && <button className="btn btn-primary" onClick={() => void run(() => api("POST", `/imports/${b.id}/resume`))}><Icon name="play" size={16} />이어서 등록</button>}
      {failed > 0 && b.state !== "preview" && <button className="btn" onClick={() => void run(() => api("POST", `/imports/${b.id}/retry`))}>실패한 {failed}개 다시 하기</button>}
      <a className="btn" href={`/api/v1/imports/${b.id}/report.csv`} download>결과를 CSV로 받기</a>
      <button className="btn text-muted" onClick={() => setAsk(true)}>기록 지우기</button>
    </>
  );
  const tabs = <div className={phone ? "strip -mx-4 mb-2 flex gap-1.5 overflow-x-auto px-4" : "tabs"} role="tablist" aria-label="상태로 거르기">{filters.map(([k, n, t]) => { const c = items.filter(t).length; return (c > 0 || k === "all") && <button key={k} role="tab" className={phone ? "chip chip-small flex-none" : ""} aria-pressed={phone ? f === k : undefined} aria-selected={f === k} onClick={() => setF(k)}>{n} {c}</button>; })}</div>;
  const sum = <span className="text-sm" role="status" data-testid="import-sum">{batchState[b.state]}{b.message && `. ${b.message}`}{!pre && b.state !== "scanning" && `, ${b.total}개 가운데 ${finished}개 끝남`}{left > 0 && eng && !eng.online ? ". 변환기가 꺼져 있어 켜질 때까지 기다립니다" : ""}</span>;
  const detail = it && (
    <div className="grid gap-3">
      <p className="text-sm break-all text-muted">{it.path}</p>
      <label className="grid gap-1 text-sm">곡 이름<input key={it.id} className="field text-base" defaultValue={it.title} disabled={it.state !== "preview"} onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== it.title) void patch([it.id], { title: t }); }} /></label>
      <dl className="props"><dt>형식</dt><dd>{it.format.toUpperCase()}, {bytes(it.size_bytes)}</dd>{it.measures > 0 && <><dt>길이</dt><dd>{it.measures}마디</dd></>}{it.composer && <><dt>작곡</dt><dd>{it.composer}</dd></>}{it.match_title && <><dt>비슷한 곡</dt><dd>{it.match_piece_id ? <Link className="text-blue-dark underline" to={`/pieces/${it.match_piece_id}`}>{it.match_title}</Link> : it.match_title}</dd></>}</dl>
      {why(it) && <p className="rounded-lg bg-tint px-3 py-2 text-sm">{why(it)}</p>}
      {it.verdict === "edition" && it.state === "preview" && <Check label="이 곡의 다른 판본으로 넣기" hint={it.link ? "끄면 새 곡으로 등록합니다" : "지금은 새 곡으로 등록합니다"} on={it.link} onChange={(link) => void patch([it.id], { link })} />}
      {go(it)}
    </div>
  );
  return (
    <>
      {err && <div className="m-3"><Failed message={err} /></div>}
      {phone && <div className="mb-3 grid gap-2">{sum}{!pre && <Bar percent={(finished / Math.max(1, b.total)) * 100} label="등록 진행" />}<div className="flex flex-wrap gap-2">{actions}</div></div>}
      {tabs}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto">
          {phone ? <ul>{shown.map((i) => <li key={i.id} className="flex items-center gap-3 border-b border-line py-2.5">{pre && <input type="checkbox" className="size-5 flex-none accent-blue" aria-label={`${i.title} 등록`} checked={i.selected} disabled={i.verdict === "error"} onChange={(e) => void patch([i.id], { selected: e.target.checked })} />}<button className="min-w-0 flex-1 text-left" onClick={() => setOpen(i.id)}><b className="block truncate">{i.title}</b><span className="block truncate text-sm text-muted">{why(i) || i.path}</span></button>{status(i)}</li>)}</ul>
            : <table className="rows"><thead><tr>{pre && <th className="w-8"><input type="checkbox" aria-label="보이는 것 모두 고르기" checked={pickable.length > 0 && pickable.every((i) => i.selected)} onChange={(e) => void patch(pickable.map((i) => i.id), { selected: e.target.checked })} /></th>}<th>곡 이름</th><th>상태</th><th>사유</th><th className="num">마디</th><th>형식</th><th>파일</th><th /></tr></thead>
              <tbody>{shown.map((i) => <tr key={i.id} aria-selected={i.id === open} onClick={() => setOpen(i.id)}>{pre && <td><input type="checkbox" aria-label={`${i.title} 등록`} checked={i.selected} disabled={i.verdict === "error"} onClick={(e) => e.stopPropagation()} onChange={(e) => void patch([i.id], { selected: e.target.checked })} /></td>}<td className="max-w-52 truncate font-semibold">{i.title}</td><td className="whitespace-nowrap">{status(i)}</td><td className="max-w-56 truncate text-muted" title={why(i)}>{why(i)}</td><td className="num">{i.measures || ""}</td><td className="whitespace-nowrap">{i.format.toUpperCase()}</td><td className="max-w-48 truncate text-muted" title={i.path}>{i.path}</td><td onClick={(e) => e.stopPropagation()}>{go(i)}</td></tr>)}</tbody></table>}
          {!shown.length && <p className="p-8 text-center text-muted">{b.state === "scanning" ? "폴더에서 악보를 찾고 있습니다." : "해당하는 파일이 없습니다."}</p>}
        </div>
        {!phone && it && <aside className="w-72 flex-none overflow-auto border-l border-line p-4" aria-label="고른 파일">{detail}</aside>}
      </div>
      {!phone && <div className="desk-foot"><div className="w-40">{!pre && <Bar percent={(finished / Math.max(1, b.total)) * 100} label="등록 진행" />}</div>{sum}<span className="flex-1" />{actions}</div>}
      {phone && it && <Modal title={it.title} onClose={() => setOpen(null)}>{detail}</Modal>}
      {ask && <Confirm text="등록 기록만 지웁니다. 이미 등록한 악보는 그대로 있습니다." yes="기록 지우기" onYes={() => void api("DELETE", `/imports/${b.id}`).then(onGone, (e: Error) => setErr(e.message))} onClose={() => setAsk(false)} />}
    </>
  );
}

interface Tree { folders: string[]; scores: number }
function Folders({ onPick, onClose }: { onPick: (b: Batch) => void; onClose: () => void }) {
  const [at, setAt] = useState(""), [t, setT] = useState<Tree | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; setT(null); setErr(""); get<Tree>(`/score-folders?path=${encodeURIComponent(at)}`).then((v) => { if (live) setT(v); }, (e: Error) => { if (live) setErr(e.message); }); return () => { live = false; }; }, [at]);
  const scan = async (watch: boolean) => { setBusy(true); try { if (watch) await api("POST", "/watches", { folder: at, enabled: true }); onPick(await api<Batch>("POST", "/imports", { name: at.split("/").at(-1) || "NAS 악보", folder: at })); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  const crumbs = at ? at.split("/") : [];
  return (
    <Modal title="NAS에서 악보 찾기" onClose={onClose}>
      <nav className="mb-2 flex flex-wrap gap-1 text-sm" aria-label="폴더 위치"><button className="underline" onClick={() => setAt("")}>악보 폴더</button>{crumbs.map((c, i) => <span key={i}>/ <button className="underline" onClick={() => setAt(crumbs.slice(0, i + 1).join("/"))}>{c}</button></span>)}</nav>
      {err && <Failed message={err} />}
      {!t && !err && <Loading what="폴더를 여는 중입니다" />}
      {t && <><ul className="max-h-72 overflow-auto border-y border-line">{t.folders.map((f) => <li key={f}><button className="flex w-full items-center justify-between border-b border-line px-1 py-2.5 text-left hover:bg-tint" onClick={() => setAt(at ? `${at}/${f}` : f)}>{f}<Icon name="right" size={16} /></button></li>)}{!t.folders.length && <li className="py-4 text-center text-sm text-muted">아래 폴더가 없습니다.</li>}</ul>
        <p className="mt-3 text-sm">이 폴더에 바로 있는 악보 {t.scores}개. 찾을 때는 아래 폴더까지 함께 읽습니다.</p>
        <p className="text-sm text-muted">NAS의 파일은 읽기만 합니다.</p>
        <div className="mt-4 flex flex-wrap gap-2"><button className="btn btn-primary" disabled={busy} onClick={() => void scan(false)}>이 폴더에서 찾기</button><button className="btn" disabled={busy} onClick={() => void scan(true)}>찾고, 새 악보도 계속 살피기</button></div></>}
    </Modal>
  );
}
interface Watch { id: string; folder: string; enabled: boolean; message: string; scanned_at: number | null }
function Watches({ onScan }: { onScan: () => void }) {
  const w = useGet<Watch[]>("/watches"), [said, setSaid] = useState("");
  if (!w.data?.length) return null;
  return (
    <><h2>살피는 폴더</h2>{w.data.map((x) => <div key={x.id} className="rounded-lg px-2 py-1.5"><b className="block truncate font-medium" title={x.folder}>{x.folder || "악보 폴더 전체"}</b><small className="block">{x.message || (x.scanned_at ? `${when(x.scanned_at)}에 살핌` : "곧 살핍니다")}</small><span className="mt-1 flex gap-3 text-xs"><button className="inline! w-auto! min-h-0! p-0! underline" onClick={() => void api("POST", "/watches", { folder: x.folder, enabled: !x.enabled }).then(w.reload)}>{x.enabled ? "쉬기" : "다시 살피기"}</button><button className="inline! w-auto! min-h-0! p-0! underline" onClick={() => void api("DELETE", `/watches/${x.id}`).then(w.reload)}>빼기</button></span></div>)}
      <button onClick={() => void api("POST", "/watches/scan").then(() => { setSaid("살피고 있습니다. 바뀐 것이 있으면 등록 기록에 나타납니다."); setTimeout(() => { w.reload(); onScan(); }, 4000); })}>지금 다시 살피기</button>{said && <p className="px-2 text-xs text-muted" role="status">{said}</p>}</>
  );
}
