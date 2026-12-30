import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { patchProgress, useGet } from "../lib/api";
import { usePhone } from "../lib/phone";
import { plain } from "../lib/format";
import type { Course, Lesson } from "../lib/types";
import { LessonRow } from "../components/lesson-row";
import { Chips, Failed, Icon, Loading, Modal, Page } from "../components/ui";

const states: Record<string, [string, (l: Lesson) => boolean]> = {
  all: ["전체", () => true],
  new: ["안 본 강의", (l) => !l.progress.studied_at && !l.progress.completed],
  doing: ["보는 중", (l) => !!l.progress.studied_at && !l.progress.completed],
  done: ["완료", (l) => l.progress.completed],
  favorite: ["즐겨찾기", (l) => l.progress.favorite],
};

/** 즐겨찾기를 바꾸고 목록에 바로 반영한다 */
export function useFavorite(lessons: Lesson[] | undefined, set: (l: Lesson[]) => void) {
  const [error, setError] = useState("");
  const toggle = async (l: Lesson) => {
    setError("");
    try {
      const progress = await patchProgress(l.id, l.progress.version, { favorite: !l.progress.favorite });
      set((lessons ?? []).map((x) => (x.id === l.id ? { ...x, progress } : x)));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { toggle, error };
}

export function Lessons() {
  const [params, setParams] = useSearchParams();
  const courses = useGet<Course[]>("/courses");
  const lessons = useGet<Lesson[]>("/progress");
  const fav = useFavorite(lessons.data, lessons.set);
  const [q, setQ] = useState(""), [filter, setFilter] = useState(false), phone = usePhone();
  const course = params.get("course") ?? "", type = params.get("type") ?? "", state = params.get("state") ?? "all";
  const put = (k: string, v: string) => setParams((p) => { if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });

  const shown = useMemo(() => {
    const needle = plain(q);
    const match = (states[state] ?? states.all)[1];
    return (lessons.data ?? []).filter((l) => (!course || l.course_id === course) && (!type || l.lesson_type === type) && match(l) && (!needle || plain(l.title + l.song_title).includes(needle)));
  }, [lessons.data, course, type, state, q]);

  const error = courses.error || lessons.error;
  return (
    <Page title="강의실" actions={<Link className="btn btn-small" to="/videos">동영상 관리</Link>}>
      {error ? <Failed message={error} retry={() => { courses.reload(); lessons.reload(); }} /> : !lessons.data || !courses.data ? <Loading /> : (
        <>
          <div className="strip -mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="과정">
            <button className="chip" aria-pressed={!course} onClick={() => put("course", "")}>모든 과정</button>
            {courses.data.map((c) => <button key={c.id} className="chip" aria-pressed={course === c.id} onClick={() => put("course", c.id)}>{c.title}</button>)}
          </div>
          {phone ? <div className="mt-3 flex gap-2">
            <input className="field" type="search" placeholder="제목이나 곡명" aria-label="제목이나 곡명으로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="btn flex-none px-3" aria-pressed={!!type || state !== "all"} onClick={() => setFilter(true)}><Icon name="filter" size={20} />{state !== "all" ? states[state]?.[0] : type ? (type === "lecture" ? "강의" : "연주") : "거르기"}</button>
            {filter && <Modal title="강의 거르기" onClose={() => setFilter(false)}><div className="grid gap-5"><div><p className="mb-2 font-medium">학습 상태</p><Chips label="학습 상태" options={Object.entries(states).map(([k, [n]]) => [k, n] as const)} value={state} onChange={(v) => put("state", v === "all" ? "" : v)} /></div><div><p className="mb-2 font-medium">구분</p><Chips label="강의 구분" options={[["", "모두"], ["lecture", "강의"], ["performance", "연주"]]} value={type} onChange={(v) => put("type", v)} /></div><button className="btn btn-primary" onClick={() => setFilter(false)}>{shown.length}개 보기</button></div></Modal>}
          </div> : <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-[1fr_9rem_9rem]">
            <input className="field col-span-2 sm:col-span-1" type="search" placeholder="제목이나 곡명으로 찾기" aria-label="제목이나 곡명으로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="field" aria-label="강의 구분" value={type} onChange={(e) => put("type", e.target.value)}>
              <option value="">강의와 연주</option><option value="lecture">강의</option><option value="performance">연주</option>
            </select>
            <select className="field" aria-label="학습 상태" value={state} onChange={(e) => put("state", e.target.value === "all" ? "" : e.target.value)}>
              {Object.entries(states).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </div>}
          {fav.error && <div className="mt-3"><Failed message={fav.error} /></div>}
          <p className="mt-5 text-sm text-muted" role="status">{shown.length}개</p>
          <ul className="border-t border-line">{shown.map((l) => <LessonRow key={l.id} lesson={l} onFavorite={fav.toggle} showCourse={!course} />)}</ul>
          {!shown.length && <p className="py-10 text-center text-muted">{lessons.data.length ? "조건에 맞는 강의가 없습니다." : <><span className="block">아직 등록한 강의가 없습니다.</span><Link className="btn mt-4" to="/settings?tab=library">강의 자료 등록하기</Link></>}</p>}
        </>
      )}
    </Page>
  );
}
