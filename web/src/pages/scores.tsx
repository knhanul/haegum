import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { api, useGet } from "../lib/api";
import { plain } from "../lib/format";
import type { AdminFile, LessonDocument } from "../lib/types";
import { closePdf, PdfView } from "../components/pdf-view";
import { Failed, Loading, Page, useTitle } from "../components/ui";

export function ScoreList() {
  const scores = useGet<LessonDocument[]>("/scores");
  const books = useGet<AdminFile[]>("/admin/storage/files?kind=document");
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const needle = plain(q);
    return (scores.data ?? []).filter((s) => plain(s.song_title + s.lesson_title + s.document_name).includes(needle));
  }, [scores.data, q]);
  const error = scores.error || books.error;
  return (
    <Page title="악보실">
      {error ? <Failed message={error} retry={() => { scores.reload(); books.reload(); }} /> : !scores.data || !books.data ? <Loading /> : (
        <>
          <input className="field" type="search" placeholder="곡명으로 찾기" aria-label="곡명으로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="mt-5 border-t border-line">
            {shown.map((s) => (
              <li key={s.id} className="flex items-center gap-2 border-b border-line">
                <Link className="min-w-0 flex-1 rounded-xl py-3 hover:bg-tint" to={`/scores/${s.id}`}>
                  <span className="block text-lg font-semibold">{s.song_title || s.lesson_title}</span>
                  <span className="text-sm text-muted">{s.course_title}{s.lesson_no ? ` ${s.lesson_no}강` : ""} · {s.document_name} {s.start_page}~{s.end_page}쪽</span>
                </Link>
                <Link className="btn btn-small" to={`/learn/${s.lesson_id}`}>강의 보기</Link>
              </li>
            ))}
          </ul>
          {!shown.length && <p className="py-8 text-center text-muted">{q ? "찾는 곡이 없습니다." : "강의에 연결된 악보가 없습니다. 설정에서 교재를 연결해 주세요."}</p>}
          {books.data.length > 0 && (
            <section className="mt-10">
              <h2 className="mb-2 text-xl">교재 전체 보기</h2>
              <ul className="flex flex-wrap gap-2">{books.data.map((b) => <li key={b.id}><Link className="btn" to={`/scores/book-${b.id}`}>{b.name}</Link></li>)}</ul>
            </section>
          )}
        </>
      )}
    </Page>
  );
}

export function ScorePage() {
  const { id = "" } = useParams();
  const bookId = id.startsWith("book-") ? id.slice(5) : "";
  const scores = useGet<LessonDocument[]>(bookId ? null : "/scores");
  const books = useGet<AdminFile[]>(bookId ? "/admin/storage/files?kind=document" : null);
  const score = scores.data?.find((s) => s.id === id);
  const book = books.data?.find((b) => b.id === bookId);
  const [picked, setPicked] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const title = score ? score.song_title || score.lesson_title : book?.name ?? "악보";
  useTitle(title);
  useEffect(() => closePdf, []);
  const error = scores.error || books.error;
  if (error) return <Page title="악보실"><Failed message={error} retry={() => { scores.reload(); books.reload(); }} /></Page>;
  if (!score && !book) return <Page title="악보실">{scores.data || books.data ? <Failed message="악보를 찾을 수 없습니다." /> : <Loading />}</Page>;
  const setPage = (n: number) => {
    setPicked(n);
    if (!score) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { api("PUT", `/lesson-documents/${score.id}/position`, { page: n }).catch(() => {}); }, 400);
  };
  return (
    <main className={expanded ? "fixed inset-0 z-40 flex flex-col bg-white" : "mx-auto flex h-[calc(100dvh-53px)] max-w-[1080px] flex-col"}>
      {!expanded && (
        <div className="flex flex-none items-center gap-3 px-3 py-2">
          <Link to="/scores" className="grid size-10 place-items-center rounded-xl text-xl hover:bg-tint" aria-label="악보실로">←</Link>
          <h1 className="min-w-0 flex-1 truncate text-lg">{title}</h1>
          {score && <Link className="btn btn-small" to={`/learn/${score.lesson_id}`}>강의 보기</Link>}
        </div>
      )}
      <div className="min-h-0 flex-1 border-t border-line">
        <PdfView documentId={score?.document_id ?? book!.id} pageCount={score ? score.page_count : book!.page_count} page={picked ?? score?.last_page ?? score?.default_page ?? 1} onPage={setPage}
          start={score?.start_page} score={score?.score_page} expanded={expanded} onExpand={() => setExpanded(!expanded)} />
      </div>
    </main>
  );
}
