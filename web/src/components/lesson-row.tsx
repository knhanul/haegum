import { Link } from "react-router";
import { clock, duration } from "../lib/format";
import type { Lesson, Progress } from "../lib/types";
import { Bar, Star } from "./ui";

export const lessonLabel = (l: Pick<Lesson, "lesson_no"> & { part_no?: number | null }) => (l.lesson_no ? `${l.lesson_no}강${l.part_no ? ` ${l.part_no}파트` : ""}` : "");

const videoNote: Record<string, string> = { missing: "NAS 에 없음", unsupported: "재생이 안 될 수 있음", failed: "확인 필요" };

export function LessonRow({ lesson: l, onFavorite, showCourse }: { lesson: Lesson; onFavorite: (l: Lesson) => void; showCourse?: boolean }) {
  const p = l.progress;
  const note = l.video ? videoNote[l.video.status] : "영상 없음";
  return (
    <li className="flex items-center gap-1 border-b border-line">
      <Link to={`/learn/${l.id}`} className="grid min-w-0 flex-1 grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-xl py-3 pl-1 hover:bg-tint sm:grid-cols-[4.5rem_minmax(0,1fr)_11rem]">
        <span className="text-center font-bold text-blue-dark">{l.lesson_no ? `${l.lesson_no}강` : "연주"}</span>
        <span className="min-w-0">
          <span className="block font-semibold">{l.title}</span>
          <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
            {showCourse && <span>{l.course_title}</span>}
            {l.song_title && l.song_title !== l.title && <span>{l.song_title}</span>}
            {l.video?.duration_ms && <span>{duration(l.video.duration_ms)}</span>}
            {l.document_count > 0 && <span>악보 있음</span>}
            {l.note_count > 0 && <span>메모 {l.note_count}</span>}
            {note && <span className="badge badge-warn">{note}</span>}
          </span>
        </span>
        <span className="col-start-2 sm:col-start-3"><Status p={p} /></span>
      </Link>
      <Star on={p.favorite} onClick={() => onFavorite(l)} />
    </li>
  );
}

function Status({ p }: { p: Progress }) {
  if (p.completed) return <span className="badge badge-good">완료</span>;
  if (!p.studied_at) return null;
  return (
    <span className="block text-sm text-muted">
      <Bar percent={p.percent} label="시청률" />
      <span className="mt-1 block">{Math.floor(p.percent)}% 시청 · {clock(p.position_ms)}부터</span>
    </span>
  );
}
