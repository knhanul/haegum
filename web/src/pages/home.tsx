import { Link } from "react-router";
import { useGet } from "../lib/api";
import { clock, duration, when } from "../lib/format";
import type { Dashboard } from "../lib/types";
import { Bar, Failed, Loading, Page } from "../components/ui";

export function Home() {
  const { data, error, reload } = useGet<Dashboard>("/dashboard");
  if (error) return <Page title="홈"><Failed message={error} retry={reload} /></Page>;
  if (!data) return <Page title="홈"><Loading /></Page>;
  const last = data.last_lesson;
  if (!data.courses.length) {
    return (
      <Page title="강의를 등록해 주세요">
        <p className="text-muted">NAS 폴더를 스캔하면 과정과 강의가 만들어집니다.</p>
        <Link className="btn btn-primary mt-5" to="/settings">설정에서 스캔하기</Link>
      </Page>
    );
  }
  return (
    <Page title={last ? "이어서 연습하기" : "어느 과정부터 시작할까요?"}>
      {last && (
        <section className="rounded-[20px] bg-tint p-5 sm:p-7">
          <p className="font-semibold text-muted">{last.course_title}{last.lesson_no ? ` ${last.lesson_no}강` : ""}</p>
          <h2 className="mt-1 text-[24px] sm:text-[28px]">{last.title}</h2>
          {last.song_title && last.song_title !== last.title && <p className="mt-1">{last.song_title}</p>}
          <div className="mt-5 max-w-xl"><Bar percent={last.progress.percent} label="시청률" /></div>
          <p className="mt-2 text-sm text-muted">
            {last.video?.duration_ms ? `${clock(last.video.duration_ms)} 중 ` : ""}{clock(last.progress.position_ms)}까지 · {Math.floor(last.progress.percent)}% 시청
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link className="btn btn-primary min-h-[52px] px-6 text-lg" to={`/learn/${last.id}`}>{clock(last.progress.position_ms)}부터 이어보기</Link>
            <Link className="btn min-h-[52px]" to={`/learn/${last.id}?t=0`}>처음부터</Link>
            {last.document_count > 0 && <Link className="btn min-h-[52px]" to={`/learn/${last.id}?view=score`}>악보 열기</Link>}
          </div>
        </section>
      )}

      <section className={last ? "mt-12" : ""}>
        {last && <h2 className="mb-3 text-xl">과정별 진도</h2>}
        <ul className="grid gap-3 sm:grid-cols-2">
          {data.courses.map((c) => {
            const total = c.lecture_count + c.performance_count;
            const percent = c.duration_ms ? Math.min(100, (c.watched_ms * 100) / c.duration_ms) : 0;
            return (
              <li key={c.id}>
                <Link to={`/lessons?course=${c.id}`} className="block h-full rounded-2xl border border-line p-5 hover:border-blue">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="text-lg font-bold">{c.title}</span>
                    <span className="text-sm text-muted">{c.completed_count}/{total} 완료</span>
                  </span>
                  <span className="mt-3 block"><Bar percent={percent} label={`${c.title} 시청률`} /></span>
                  <span className="mt-2 block text-sm text-muted">강의 {c.lecture_count}개{c.performance_count > 0 && `, 연주 ${c.performance_count}개`}{c.duration_ms > 0 && ` · 전체 ${duration(c.duration_ms)}`}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      {data.recent_notes.length > 0 && (
        <section className="mt-12">
          <div className="mb-2 flex items-baseline justify-between"><h2 className="text-xl">최근 메모</h2><Link className="text-sm font-semibold text-muted hover:text-blue" to="/my?tab=notes">모두 보기</Link></div>
          <ul>
            {data.recent_notes.map((n) => (
              <li key={n.id} className="border-b border-line">
                <Link to={`/learn/${n.lesson_id}?t=${n.position_ms}`} className="block rounded-xl py-3 hover:bg-tint">
                  <span className="line-clamp-2 whitespace-pre-line">{n.content}</span>
                  <span className="text-sm text-muted">{n.course_title} › {n.lesson_title} · {clock(n.position_ms)} · {when(n.updated_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}
