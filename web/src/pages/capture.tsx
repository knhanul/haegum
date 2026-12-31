import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { uploadFile } from "../audio/recorder";
import { imageSource, PageAdjust } from "../components/page-adjust";
import { Bar, Check, Failed, Icon, Modal, Page } from "../components/ui";
import { api, useGet } from "../lib/api";
import { InstrumentSelect } from "../lib/instruments";
import { plain } from "../lib/format";
import { usePhone } from "../lib/phone";
import type { FileView, Piece, Score } from "../lib/types";

interface Shot { key: string; file: File; url: string; view: FileView; warn: string }
/** 흐린 사진과 어두운 사진을 바로 알린다. 다시 찍는 것이 고치는 것보다 빠르다 */
async function check(url: string): Promise<string> {
  const s = await imageSource(url), w = 480, h = Math.max(1, Math.round((s.h / s.w) * w)), c = Object.assign(document.createElement("canvas"), { width: w, height: h }), x = c.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(s.draw, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h); let sum = 0, edge = 0, sq = 0, n = 0;
  for (let i = 0; i < g.length; i++) { g[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11; sum += g[i]; }
  for (let y = 1; y < h - 1; y++) for (let k = 1; k < w - 1; k++) { const i = y * w + k, v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; edge += v; sq += v * v; n++; }
  if (Math.min(s.w, s.h) < 1000) return "사진이 작습니다. 더 가까이에서 찍어 주세요.";
  if (sum / g.length < 70) return "어둡습니다. 밝은 곳에서 다시 찍어 주세요.";
  return sq / n - (edge / n) ** 2 < 55 ? "흐릿해 보입니다. 다시 찍는 것이 좋습니다." : "";
}
export default function CapturePage() {
  const phone = usePhone(), nav = useNavigate(), pieces = useGet<Piece[]>("/pieces"), [shots, setShots] = useState<Shot[]>([]), [title, setTitle] = useState(""), [edit, setEdit] = useState(""), [read, setRead] = useState(true), [busy, setBusy] = useState<{ t: string; p: number } | null>(null), [err, setErr] = useState(""), urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const same = useMemo(() => (title.trim() ? pieces.data?.find((p) => plain(p.title) === plain(title)) : undefined), [title, pieces.data]);
  const add = async (l: FileList | null, at?: string) => {
    for (const file of Array.from(l ?? [])) {
      if (!/image\/(jpeg|png)/.test(file.type)) { setErr("JPG나 PNG 사진만 쓸 수 있습니다."); continue; }
      const url = URL.createObjectURL(file), warn = await check(url).catch(() => ""), s = { key: crypto.randomUUID(), file, url, view: {}, warn }; urls.current.push(url);
      setShots((v) => (at ? v.map((x) => (x.key === at ? s : x)) : [...v, s]));
    }
  };
  const move = (i: number, d: number) => setShots((v) => { const n = [...v], [x] = n.splice(i, 1); n.splice(i + d, 0, x); return n; });
  const [instrument, setInstrument] = useState("haegum");
  const save = async () => {
    setErr("");
    try {
      const ids: string[] = [];
      for (const [i, s] of shots.entries()) ids.push((await uploadFile(s.file, "score", s.file.name || `${i + 1}쪽.jpg`, (p) => setBusy({ t: `${i + 1}/${shots.length}쪽 올리는 중`, p: ((i + p) / shots.length) * 100 }))).id);
      const piece = same?.id ?? (await api<Piece>("POST", "/pieces", { title: title.trim() })).id;
      const s = await api<Score>("POST", "/scores", { piece_id: piece, title: "촬영한 악보", format: "image", notation: "staff", edition: "original", instrument, files: shots.map((x, i) => ({ file_id: ids[i], view: x.view })) });
      nav(read ? `/convert/${s.id}` : `/pieces/${piece}`, { replace: true });
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  };
  const shoot = (label: string, big?: boolean, at?: string) => <label className={big ? "btn btn-primary min-h-16 text-lg" : "btn btn-small"}><Icon name="camera" size={big ? 24 : 18} />{label}<input type="file" accept="image/jpeg,image/png" capture="environment" hidden onChange={(e) => { void add(e.target.files, at); e.target.value = ""; }} /></label>;
  const cur = shots.find((s) => s.key === edit);
  return (
    <Page title="종이 악보 촬영" back="/scores">
      <div className="mx-auto grid max-w-xl gap-4">
        {!shots.length && <ul className="grid gap-1.5 text-sm text-muted"><li>한 장에 한 쪽씩, 네 모서리가 모두 들어오게 찍으세요.</li><li>그림자가 지지 않는 밝은 곳에서 휴대폰을 악보와 나란히 두세요.</li></ul>}
        {shoot(shots.length ? `${shots.length + 1}쪽 찍기` : "촬영 시작", true)}
        <label className="btn">{phone ? "사진첩에서 고르기" : "사진 파일 고르기"}<input type="file" accept="image/jpeg,image/png" multiple hidden aria-label="사진 고르기" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} /></label>
        {err && <Failed message={err} />}
        {shots.length > 0 && <>
          <ol className="grid gap-3">{shots.map((s, i) => <li key={s.key} className="flex gap-3 border-b border-line pb-3"><button aria-label={`${i + 1}쪽 맞추기`} onClick={() => setEdit(s.key)}><img src={s.url} alt={`${i + 1}쪽`} className="h-28 w-21 rounded border border-line object-cover" style={{ rotate: `${s.view.rotate ?? 0}deg` }} /></button><div className="min-w-0 flex-1"><b>{i + 1}쪽</b>{s.warn && <p className="text-sm text-warn">{s.warn}</p>}<div className="mt-2 flex flex-wrap gap-1.5">{shoot("다시 찍기", false, s.key)}<button className="btn btn-small" onClick={() => setEdit(s.key)}>자르기</button><button className="btn btn-small" aria-label="앞으로" disabled={!i} onClick={() => move(i, -1)}>↑</button><button className="btn btn-small" aria-label="뒤로" disabled={i === shots.length - 1} onClick={() => move(i, 1)}>↓</button><button className="btn btn-small" onClick={() => setShots((v) => v.filter((x) => x !== s))}>빼기</button></div></div></li>)}</ol>
          <label className="grid gap-1 text-sm">곡 이름<input className="field text-base" value={title} onChange={(e) => setTitle(e.target.value)} list="titles" /><datalist id="titles">{pieces.data?.map((p) => <option key={p.id} value={p.title} />)}</datalist></label>
          {same && <p className="text-sm text-muted">이미 있는 곡 아래에 새 악보로 넣습니다.</p>}
          <div className="grid gap-1 text-sm"><span>악기</span><InstrumentSelect value={instrument} onChange={setInstrument} /></div>
          <Check label="음표로 바꾸기" hint="사진을 읽어 소리 나는 악보로 만듭니다. 읽은 뒤 틀린 음을 고칠 수 있습니다" on={read} onChange={setRead} />
          {busy ? <div role="status"><p className="mb-2 text-sm">{busy.t}</p><Bar percent={busy.p} label="올리기" /></div> : <button className="btn btn-primary min-h-14 text-lg" disabled={!title.trim()} onClick={() => void save()}>{shots.length}쪽 저장</button>}
        </>}
      </div>
      {cur && <Modal title="사진 맞추기" wide onClose={() => setEdit("")}><PageAdjust key={cur.key} load={() => imageSource(cur.url)} view={cur.view} onChange={(view) => setShots((v) => v.map((x) => (x.key === cur.key ? { ...x, view } : x)))} /></Modal>}
    </Page>
  );
}
