import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { uploadFile } from "../audio/recorder";
import { imageSource, PageAdjust, type Source } from "../components/page-adjust";
import { pdfjs, pdfOptions, pdfUrl } from "../components/pdf-view";
import { Bar, Failed, Loading, Modal, Page } from "../components/ui";
import { api, ApiError, get, useGet } from "../lib/api";
import { applyView, toBlob } from "../lib/image";
import type { FileView, Job, Score } from "../lib/types";
import { carryMarks, jobText } from "./piece";

interface PageItem { key: string; label: string; page?: number; file?: string; view: FileView; on: boolean; load: () => Promise<Source> }
const DPI = 300;
type Pdf = Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
async function pdfPage(doc: Pdf, n: number, dpi: number): Promise<Source> {
  const p = await doc.getPage(n), base = p.getViewport({ scale: 1 }), s = Math.min(dpi / 72, Math.sqrt(15_000_000 / (base.width * base.height))), v = p.getViewport({ scale: s }), c = document.createElement("canvas");
  c.width = Math.floor(v.width); c.height = Math.floor(v.height);
  await p.render({ canvas: c, viewport: v }).promise;
  p.cleanup();
  return { draw: c, w: c.width, h: c.height };
}
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, "0")).join("");

/** 읽을 쪽과 영역을 고르고 이 기기에서 그림을 다듬은 뒤, 우리 서버의 인식기에 맡긴다 */
export default function ConvertPage() {
  const { id = "" } = useParams(), nav = useNavigate();
  const score = useGet<Score>(`/scores/${id}`), status = useGet<{ enabled: boolean; online: boolean; queued: number; running: number }>("/conversions/status");
  const [pages, setPages] = useState<PageItem[] | null>(null), [error, setError] = useState(""), [edit, setEdit] = useState<string | null>(null), [busy, setBusy] = useState<{ at: string; p: number } | null>(null), [job, setJob] = useState<Job | null>(null);
  const pdf = useRef<ReturnType<typeof pdfjs.getDocument> | null>(null);
  const s = score.data;
  useEffect(() => {
    if (!s || pages) return;
    if (s.job && ["queued", "running"].includes(s.job.state)) setJob(s.job);
    (async () => {
      if (s.format === "image") return setPages(s.files.map((f, i) => ({ key: f.file_id, label: `${i + 1}쪽`, file: f.file_id, view: f.view ?? {}, on: true, load: () => imageSource(`/api/v1/files/${f.file_id}/content`) })));
      const src = s.document_id ?? (s.files[0] ? `file:${s.files[0].file_id}` : null);
      if (!src) throw new Error("원본 PDF가 없습니다.");
      pdf.current = pdfjs.getDocument({ url: pdfUrl(src), ...pdfOptions });
      const doc = await pdf.current.promise, a = s.start_page ?? 1, z = Math.min(doc.numPages, s.end_page ?? doc.numPages);
      setPages(Array.from({ length: z - a + 1 }, (_, i) => ({ key: `p${a + i}`, label: `${a + i}쪽`, page: a + i, view: {}, on: z - a < 12, load: () => pdfPage(doc, a + i, 150) })));
    })().catch((e: Error) => setError(e.message || "악보를 열지 못했습니다."));
  }, [s, pages]);
  useEffect(() => () => { void pdf.current?.destroy(); }, []);
  const active = job && ["queued", "running"].includes(job.state);
  const finished = !!job && ["review", "done"].includes(job.state);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { get<Job>(`/conversions/${job.id}`).then(setJob, () => {}); status.reload(); }, 3000);
    return () => clearInterval(t);
  }, [active, job?.id]);
  const old = useRef<string | null>(null);
  useEffect(() => { if (finished && job.version_id && old.current && old.current !== job.version_id) { const from = old.current; old.current = null; void carryMarks(id, from, job.version_id).catch(() => {}); } }, [job, id]);
  const start = async (again = false) => {
    setError("");
    const use = pages!.filter((p) => p.on);
    old.current = s!.version_id;
    try {
      const key = await sha(JSON.stringify(["v1", DPI, use.map((p) => [p.file ?? s!.document_id ?? s!.files[0].file_id, p.page ?? 0, p.view])]) + (again ? `#${Date.now()}` : ""));
      if (!again) { const same = await get<Job>(`/conversions/find?score_id=${id}&key=${key}`).catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e; }); if (same && same.state !== "cancelled" && same.state !== "failed") return setJob(same); }
      const up: { file_id: string; label: string }[] = [];
      for (const [i, p] of use.entries()) {
        setBusy({ at: `${p.label} 그림을 준비하는 중`, p: (i / use.length) * 100 });
        const src = p.page ? await pdfPage(await pdf.current!.promise, p.page, DPI) : await p.load();
        const c = applyView(src.draw, src.w, src.h, p.view, 4200, !p.page || !!p.view.contrast), blob = await toBlob(c);
        c.width = 0;
        const f = await uploadFile(blob, "omr", `${p.label}.png`, (v) => setBusy({ at: `${p.label} 보내는 중`, p: ((i + v) / use.length) * 100 }));
        up.push({ file_id: f.id, label: p.label });
      }
      setJob(await api<Job>("POST", "/conversions", { score_id: id, key, options: { dpi: DPI, pages: use.map((p) => ({ label: p.label, view: p.view })) }, pages: up }));
    } catch (e) { setError((e as Error).message); }
    setBusy(null);
  };
  const act = async (what: "cancel" | "retry") => { try { await api("POST", `/conversions/${job!.id}/${what}`); setJob(await get<Job>(`/conversions/${job!.id}`)); } catch (e) { setError((e as Error).message); } };
  const editing = pages?.find((p) => p.key === edit), st = status.data;
  return (
    <Page title="연주용으로 변환" actions={s && <Link className="btn btn-small" to={`/pieces/${s.piece_id}`}>{s.piece_title}</Link>}>
      {(score.error || error) && <Failed message={score.error || error} />}
      {!s && !score.error && <Loading />}
      {s?.notation === "jeonggan" && <p className="notice">정간보는 자동으로 읽지 않습니다. <Link className="font-semibold underline" to={`/arrange?piece=${s.piece_id}#jeonggan`}>정간보 편집기</Link>에서 직접 옮겨 주세요.</p>}
      {st && !st.online && <p className="mb-4 rounded-xl bg-warn-soft px-4 py-3 text-warn" role="status">{st.enabled ? "변환기가 지금 쉬고 있습니다. 맡겨 두면 켜졌을 때 차례로 읽습니다. 그동안 메트로놈으로 연습할 수 있습니다." : "이 서버에는 변환기가 아직 연결되지 않았습니다. MusicXML 파일이 있으면 악보 등록에서 바로 연주용으로 쓸 수 있습니다."}</p>}
      {job && (
        <section className="card" aria-live="polite">
          <h2 className="text-xl">{jobText[job.state]}</h2>
          {active && <><div className="mt-3"><Bar percent={(job.pages_done / Math.max(1, job.pages)) * 100} label="변환" /></div><p className="mt-2 text-sm text-muted">{job.pages}쪽 가운데 {job.pages_done}쪽을 읽었습니다.{job.state === "queued" && st && st.queued > 1 ? ` 앞에 ${st.queued - 1}건이 있습니다.` : ""} 이 화면을 닫아도 계속됩니다.</p><div className="mt-3 flex gap-2"><button className="btn" onClick={() => void act("cancel")}>취소</button><Link className="btn" to={`/practice/${id}`}>그동안 연습하기</Link></div></>}
          {finished && <><p className="mt-2">자동으로 읽은 악보입니다. 사람이 아직 확인하지 않았으니 원본과 견주어 주세요. {job.message}</p><div className="mt-3 flex flex-wrap gap-2"><Link className="btn btn-primary" to={`/edit/${id}`}>원본과 견주어 검토하기</Link><Link className="btn" to={`/practice/${id}`}>바로 연습하기</Link></div></>}
          {(job.state === "failed" || job.state === "cancelled") && <><p className="mt-2">{job.message || "읽을 수 있는 오선을 찾지 못했습니다."} 악보 부분만 남기고, 기울기와 대비를 맞추면 나아질 수 있습니다.</p>{job.log && <details className="mt-2 text-sm"><summary>변환 기록</summary><pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-tint p-3 text-xs whitespace-pre-wrap">{job.log}</pre></details>}<div className="mt-3 flex flex-wrap gap-2"><button className="btn" onClick={() => void act("retry")}>그대로 다시</button><Link className="btn" to={`/practice/${id}`}>변환 없이 연습하기</Link></div></>}
        </section>
      )}
      {busy && <div className="card mt-4" role="status"><p className="mb-2">{busy.at}</p><Bar percent={busy.p} label="준비" /></div>}
      {pages && !active && !busy && s?.notation !== "jeonggan" && (
        <section className="mt-6">
          <h2 className="mb-1 text-xl">읽을 쪽 고르기</h2>
          <p className="mb-3 text-sm text-muted">설명 글이 많은 쪽은 빼고, 오선이 있는 부분만 남기면 정확해집니다. 그림은 우리 서버 안에서만 읽습니다.</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{pages.map((p) => (
            <li key={p.key} className={`rounded-xl border p-2 ${p.on ? "border-blue" : "border-line opacity-70"}`}>
              <Thumb item={p} />
              <div className="mt-2 flex items-center justify-between gap-1"><label className="flex min-h-10 items-center gap-2 font-semibold"><input type="checkbox" className="size-5 accent-blue" checked={p.on} onChange={(e) => setPages(pages.map((x) => (x.key === p.key ? { ...x, on: e.target.checked } : x)))} />{p.label}</label><button className="btn btn-small px-2" onClick={() => setEdit(p.key)}>영역 맞추기</button></div>
            </li>))}</ul>
          <button className="btn btn-primary mt-6 min-h-[52px] px-8 text-lg" disabled={!pages.some((p) => p.on)} onClick={() => void start(finished)}>{pages.filter((p) => p.on).length}쪽 변환하기</button>
        </section>
      )}
      {!pages && s && !error && <Loading what="쪽을 불러오는 중입니다" />}
      {editing && <Modal wide title={`${editing.label} 영역 맞추기`} onClose={() => setEdit(null)}><PageAdjust key={editing.key} load={editing.load} view={editing.view} onChange={(view) => setPages(pages!.map((x) => (x.key === editing.key ? { ...x, view } : x)))} /></Modal>}
      <button className="mt-6 text-sm text-muted underline" onClick={() => nav(-1)}>돌아가기</button>
    </Page>
  );
}
function Thumb({ item }: { item: PageItem }) {
  const ref = useRef<HTMLDivElement>(null), src = useRef<Source | null>(null), [near, setNear] = useState(false), [bad, setBad] = useState(false);
  useEffect(() => { const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) setNear(true); }, { rootMargin: "200px" }); io.observe(ref.current!); return () => io.disconnect(); }, []);
  useEffect(() => { if (!near) return; let live = true; (async () => { src.current ??= await item.load(); if (!live) return; const c = applyView(src.current.draw, src.current.w, src.current.h, item.view, 420); c.className = "mx-auto max-h-full max-w-full"; ref.current?.replaceChildren(c); })().catch(() => { if (live) setBad(true); }); return () => { live = false; }; }, [near, item.view]);
  return <div ref={ref} className="grid aspect-[3/4] place-items-center overflow-hidden rounded-lg bg-tint text-sm text-muted">{bad ? "열지 못함" : ""}</div>;
}
