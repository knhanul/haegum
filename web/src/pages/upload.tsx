import { usePhone } from "../lib/phone";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { uploadFile } from "../audio/recorder";
import { imageSource, PageAdjust } from "../components/page-adjust";
import { Bar, Chips, Failed, Modal, Page } from "../components/ui";
import { api, useGet } from "../lib/api";
import { InstrumentSelect } from "../lib/instruments";
import { bytes, plain } from "../lib/format";
import type { FileView, Piece, Score } from "../lib/types";
import { midiToXml } from "../music/midi";

type Kind = "pdf" | "image" | "musicxml" | "midi";
const kindOf = (f: File): Kind | null => { const n = f.name.toLowerCase(); return /\.pdf$/.test(n) ? "pdf" : /\.(jpe?g|png)$/.test(n) ? "image" : /\.(musicxml|xml|mxl)$/.test(n) ? "musicxml" : /\.midi?$/.test(n) ? "midi" : null; };
const kindName: Record<Kind, string> = { pdf: "PDF", image: "사진", musicxml: "MusicXML", midi: "MIDI" };
interface Item { key: string; file: File; kind: Kind; view: FileView; url: string; group: number }
/** 이미지는 여러 장을 한 악보로 묶고, 나머지는 파일마다 악보 하나로 만든다 */
export function UploadPage() {
  const phone = usePhone();
  const nav = useNavigate(), [params] = useSearchParams(), guide = params.get("kind") === "guide", [instrument, setInstrument] = useState(params.get("inst") ?? "haegum");
  const pieces = useGet<Piece[]>("/pieces");
  const [items, setItems] = useState<Item[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState<{ at: string; p: number } | null>(null);
  const [title, setTitle] = useState(""), [composer, setComposer] = useState(""), [pieceId, setPieceId] = useState(params.get("piece") ?? ""), [notation, setNotation] = useState<"staff" | "jeonggan">("staff"), [tags, setTags] = useState(""), [genre, setGenre] = useState(""), [level, setLevel] = useState("");
  const [edit, setEdit] = useState<string | null>(null), [over, setOver] = useState(false), input = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const add = (list: FileList | File[]) => {
    const bad: string[] = [], next: Item[] = [];
    for (const f of Array.from(list)) {
      const kind = kindOf(f);
      if (!kind || (guide && kind !== "pdf" && kind !== "image")) bad.push(f.name); else if (f.size > 100 << 20) bad.push(`${f.name} (100MB 넘음)`);
      else { const url = kind === "image" ? URL.createObjectURL(f) : ""; if (url) urls.current.push(url); next.push({ key: crypto.randomUUID(), file: f, kind, view: {}, url, group: 1 }); }
    }
    setError(bad.length ? `열 수 없는 파일입니다: ${bad.join(", ")}. ${guide ? "운지 설명은 PDF, JPG, PNG 로" : "PDF, JPG, PNG, MusicXML, MXL, MIDI 를"} 올릴 수 있습니다.` : "");
    setItems((v) => [...v, ...next]);
    if (!title && next[0] && !pieceId) setTitle(next[0].file.name.replace(/\.[^.]+$/, "").normalize("NFC"));
  };
  const move = (i: number, d: number) => setItems((v) => { const n = [...v], [x] = n.splice(i, 1); n.splice(i + d, 0, x); return n; });
  const same = useMemo(() => (!pieceId && title.trim() ? pieces.data?.find((p) => plain(p.title) === plain(title)) : undefined), [pieces.data, title, pieceId]);
  const editing = items.find((x) => x.key === edit);
  const save = async () => {
    setError("");
    try {
      const ids = new Map<string, string>();
      for (const [i, it] of items.entries()) { const f = await uploadFile(it.file, "score", it.file.name.normalize("NFC"), (p) => setBusy({ at: `${it.file.name} 올리는 중`, p: ((i + p) / items.length) * 100 })); ids.set(it.key, f.id); }
      setBusy({ at: "악보를 만드는 중", p: 100 });
      const piece = pieceId || (await api<Piece>("POST", "/pieces", { title: title.trim(), composer: composer.trim(), genre: genre.trim(), level: level.trim(), tags: tags.split(",").map((t) => t.trim()).filter(Boolean) })).id;
      const groups = [...new Set(items.filter((x) => x.kind === "image").map((x) => x.group))].sort((a, b) => a - b);
      const make = (format: Kind, list: Item[], name: string) => api<Score>("POST", "/scores", { piece_id: piece, title: name, format, notation, edition: guide ? "guide" : "original", instrument: guide ? "haegum" : instrument, files: list.map((x) => ({ file_id: ids.get(x.key), view: x.view })) });
      for (const g of groups) await make("image", items.filter((x) => x.kind === "image" && x.group === g), groups.length > 1 ? `${guide ? "운지 설명" : "사진 악보"} ${g}` : guide ? "운지 설명" : "사진 악보");
      for (const it of items.filter((x) => x.kind !== "image")) {
        const s = await make(it.kind, [it], it.file.name.normalize("NFC").replace(/\.[^.]+$/, ""));
        if (it.kind === "midi") await api("POST", `/scores/${s.id}/versions`, { xml: midiToXml(await it.file.arrayBuffer(), title || it.file.name), parent_id: null, origin: "midi", label: "MIDI에서 만든 악보", reviewed: false });
      }
      nav(`/pieces/${piece}`, { replace: true });
    } catch (e) { setError(`${(e as Error).message} 이미 올린 파일은 하루 안에 다시 시도하지 않으면 지워집니다.`); setBusy(null); }
  };
  const sample = async () => {
    setBusy({ at: "연습용 악보를 넣는 중", p: 50 });
    try { const xml = (await import("../assets/sample.musicxml?raw")).default, f = await uploadFile(new Blob([xml]), "score", "아침 활 연습.musicxml"); const p = await api<Piece>("POST", "/pieces", { title: "아침 활 연습", composer: "앱에 넣은 연습 악보" }); await api("POST", "/scores", { piece_id: p.id, title: "연습 악보", format: "musicxml", notation: "staff", edition: "original", files: [{ file_id: f.id, view: {} }] }); nav(`/pieces/${p.id}`); } catch (e) { setError((e as Error).message); setBusy(null); }
  };
  return (
    <Page title={guide ? "운지 설명 추가" : pieceId ? "악보 파일 추가" : "악보 등록"}>
      <div className={`grid place-items-center rounded-2xl border-2 border-dashed p-8 text-center ${over ? "border-blue bg-blue-soft" : "border-edge"}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
        <p className="font-semibold">{guide ? "운지 설명이 적힌 PDF 나 사진을 고르세요" : phone ? "PDF, 사진, MusicXML, MIDI 악보를 올립니다" : "PDF, 사진(JPG, PNG), MusicXML, MIDI 파일을 놓거나 고르세요"}</p>
        <p className="mt-1 text-sm text-muted">사진은 여러 장을 한 악보로 묶습니다. 원본은 바꾸지 않고 내 자료로만 저장합니다.</p>
        {phone ? <div className="mt-4 grid w-full grid-cols-2 gap-2"><label className="btn btn-primary">사진 찍기<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files!); e.target.value = ""; }} /></label><button className="btn" onClick={() => input.current?.click()}>파일 고르기</button></div> : <button className="btn btn-primary mt-4" onClick={() => input.current?.click()}>파일 고르기</button>}
        <input ref={input} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.musicxml,.xml,.mxl,.mid,.midi" onChange={(e) => { add(e.target.files!); e.target.value = ""; }} />
        {!items.length && !guide && <button className="mt-4 text-sm font-semibold text-blue-dark underline" onClick={() => void sample()}>악보가 없다면 연습용 악보로 시작하기</button>}
      </div>
      {error && <div className="mt-4"><Failed message={error} /></div>}
      {items.length > 0 && (
        <>
          <ol className="mt-5 grid gap-2">{items.map((it, i) => (
            <li key={it.key} className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-2">
              {it.url ? <img src={it.url} alt="" className="h-16 w-14 rounded object-cover" style={{ rotate: `${it.view.rotate ?? 0}deg` }} /> : <span className="grid h-16 w-14 place-items-center rounded bg-tint text-sm font-bold">{kindName[it.kind]}</span>}
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{it.file.name}</span><span className="text-sm text-muted">{kindName[it.kind]} · {bytes(it.file.size)}{it.kind === "midi" && " · 원래 악보 모양은 보장되지 않습니다"}</span></span>
              {it.kind === "image" && <><button className="btn btn-small" onClick={() => setEdit(it.key)}>자르기, 돌리기</button><label className="text-sm">묶음 <select className="h-10 rounded-lg border border-line px-1" value={it.group} onChange={(e) => setItems((v) => v.map((x) => (x.key === it.key ? { ...x, group: Number(e.target.value) } : x)))}>{[1, 2, 3, 4, 5].map((g) => <option key={g}>{g}</option>)}</select></label></>}
              <span className="flex"><button className="iconbtn" aria-label="위로" disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button className="iconbtn" aria-label="아래로" disabled={i === items.length - 1} onClick={() => move(i, 1)}>↓</button><button className="iconbtn" aria-label="빼기" onClick={() => setItems((v) => v.filter((x) => x.key !== it.key))}>×</button></span>
            </li>))}</ol>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 sm:col-span-2">어느 곡에 넣을까요?<select className="field" value={pieceId} onChange={(e) => setPieceId(e.target.value)}><option value="">새 곡 만들기</option>{pieces.data?.map((p) => <option key={p.id} value={p.id}>{p.title}{p.shared ? "" : " (내 악보)"}</option>)}</select></label>
            {!pieceId && <><label className="grid gap-1">곡 이름<input className="field" value={title} onChange={(e) => setTitle(e.target.value)} /></label><label className="grid gap-1">작곡가<input className="field" value={composer} onChange={(e) => setComposer(e.target.value)} /></label><label className="grid gap-1">장르<input className="field" value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="산조, 가요, 영화음악" /></label><label className="grid gap-1">난이도<input className="field" value={level} onChange={(e) => setLevel(e.target.value)} placeholder="초급, 중급" /></label><label className="grid gap-1 sm:col-span-2">태그 (쉼표로 나눔)<input className="field" value={tags} onChange={(e) => setTags(e.target.value)} /></label></>}
            {same && <p className="rounded-xl bg-tint px-4 py-2 text-sm sm:col-span-2">같은 이름의 곡이 있습니다. <button className="font-semibold text-blue-dark underline" onClick={() => setPieceId(same.id)}>그 곡의 다른 판본으로 넣기</button></p>}
            {!guide && <div className="grid gap-1"><span>어느 악기의 악보인가요?</span><InstrumentSelect value={instrument} onChange={setInstrument} /></div>}
            {!guide && <div><p className="mb-1">악보 형식</p><Chips label="악보 형식" options={[["staff", "오선보"], ["jeonggan", "정간보"]]} value={notation} onChange={setNotation} /></div>}
          </div>
          {busy ? <div className="mt-6" role="status"><p className="mb-2">{busy.at}</p><Bar percent={busy.p} label="올리기" /></div> : <button className="btn btn-primary mt-6 min-h-[52px] px-8 text-lg" disabled={!pieceId && !title.trim()} onClick={() => void save()}>등록하기</button>}
        </>
      )}
      {editing && <Modal title="사진 맞추기" wide onClose={() => setEdit(null)}><PageAdjust key={editing.key} load={() => imageSource(editing.url)} view={editing.view} onChange={(view) => setItems((v) => v.map((x) => (x.key === editing.key ? { ...x, view } : x)))} /></Modal>}
    </Page>
  );
}
