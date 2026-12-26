import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { patchProgress, useGet } from "../lib/api";
import { clock, duration, plain, when } from "../lib/format";
import type { Lesson, Note } from "../lib/types";
import { LessonRow } from "../components/lesson-row";
import { NoteItem } from "../components/notes";
import { Failed, Loading, Page } from "../components/ui";
import { useFavorite } from "./lessons";

export function My() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "progress";
  return (
    <Page title="내 학습">
      <div className="mb-6 flex gap-2" role="tablist">
        {[["progress", "진도"], ["favorite", "즐겨찾기"], ["notes", "메모"]].map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className="chip" onClick={() => setParams(k === "progress" ? {} : { tab: k }, { replace: true })}>{label}</button>
        ))}
      </div>
      {tab === "notes" ? <Notes /> : <Studied favorite={tab === "favorite"} />}
    </Page>
  );
}

function Studied({ favorite }: { favorite: boolean }) {
  const { data, error, reload, set } = useGet<Lesson[]>("/progress");
  const fav = useFavorite(data, set);
  const [failed, setFailed] = useState("");
  if (error) return <Failed message={error} retry={reload} />;
  if (!data) return <Loading />;
  const list = favorite ? data.filter((l) => l.progress.favorite) : data.filter((l) => l.progress.studied_at || l.progress.completed).sort((a, b) => (b.progress.studied_at ?? 0) - (a.progress.studied_at ?? 0));
  const sum = (f: (l: Lesson) => number) => data.reduce((n, l) => n + f(l), 0);
  const complete = async (l: Lesson) => {
    setFailed("");
    try {
      const progress = await patchProgress(l.id, l.progress.version, { complete: !l.progress.completed });
      set(data.map((x) => (x.id === l.id ? { ...x, progress } : x)));
    } catch (e) { setFailed((e as Error).message); }
  };
  return (
    <>
      {!favorite && (
        <dl className="mb-6 grid grid-cols-3 gap-3 rounded-2xl bg-tint p-5">
          {[["실제 연습", duration(sum((l) => l.progress.practice_ms))], ["본 분량", duration(sum((l) => l.progress.watched_ms))], ["완료", `${sum((l) => Number(l.progress.completed))}/${data.length}`]].map(([k, v]) => (
            <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="text-lg font-bold sm:text-xl">{v}</dd></div>
          ))}
        </dl>
      )}
      {(fav.error || failed) && <Failed message={fav.error || failed} />}
      <ul className="border-t border-line">
        {list.map((l) => favorite ? <LessonRow key={l.id} lesson={l} onFavorite={fav.toggle} showCourse /> : (
          <li key={l.id} className="flex flex-wrap items-center gap-x-3 border-b border-line py-3">
            <Link to={`/learn/${l.id}`} className="min-w-0 flex-1 hover:text-blue-dark">
              <span className="block font-semibold">{l.title}</span>
              <span className="text-sm text-muted">{l.course_title} · {Math.floor(l.progress.percent)}% 시청 · 연습 {duration(l.progress.practice_ms)}{l.progress.studied_at && ` · ${when(l.progress.studied_at)}`}</span>
            </Link>
            {l.progress.completed && <span className="badge badge-good">{l.progress.completion_mode === "auto" ? "자동 완료" : "직접 완료"}</span>}
            <button className="btn btn-small" onClick={() => void complete(l)}>{l.progress.completed ? "완료 취소" : "완료로 표시"}</button>
          </li>
        ))}
      </ul>
      {!list.length && <p className="py-10 text-center text-muted">{favorite ? "즐겨찾기한 강의가 없습니다." : "아직 본 강의가 없습니다."}</p>}
    </>
  );
}

function Notes() {
  const { data, error, reload, set } = useGet<Note[]>("/notes");
  const [q, setQ] = useState("");
  if (error) return <Failed message={error} retry={reload} />;
  if (!data) return <Loading />;
  const shown = data.filter((n) => plain(n.content + n.lesson_title).includes(plain(q)));
  return (
    <>
      <input className="field" type="search" placeholder="메모 찾기" aria-label="메모 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-3">
        {shown.map((n) => (
          <NoteItem key={n.id} note={n} onChange={(v) => set(data.map((x) => (x.id === v.id ? v : x)))} onDelete={() => set(data.filter((x) => x.id !== n.id))}
            onJump={<Link className="btn btn-small tabular-nums text-blue-dark" to={`/learn/${n.lesson_id}?t=${n.position_ms}`}>{clock(n.position_ms)}</Link>}
            where={<span>{n.course_title} › {n.lesson_title} · {when(n.updated_at)}</span>} />
        ))}
      </ul>
      {!shown.length && <p className="py-10 text-center text-muted">{q ? "찾는 메모가 없습니다." : "강의를 보면서 메모를 남기면 여기에 모입니다."}</p>}
    </>
  );
}
