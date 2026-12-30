import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { usePrefs } from "../lib/prefs";
import type { Link as ScoreLink } from "../lib/types";
import { useScore } from "../lib/use-score";
import { buildTimeline } from "../music/timeline";
import { clipPath, followMap } from "../practice/follow";
import { useMarks } from "../practice/use-marks";
import { Sheet, type SheetHandle } from "./sheet";
import { Failed, Icon, Loading } from "./ui";

/** 강의 화면 안의 연주용 악보. 정해 둔 연주 구간을 지나는 동안에는 지금 켜는 마디를 따라간다 */
export default function LessonSheet({ scoreId, lessonId, clips, now, playing, seek, lead }: { scoreId: string; lessonId: string; clips: ScoreLink[]; now: () => number; playing: boolean; seek: (ms: number) => void; lead?: ReactNode }) {
  const open = useScore(scoreId), pf = usePrefs(), sheet = useRef<SheetHandle>(null), marks = useMarks(scoreId, open.data?.row.version_id ?? null), score = open.data?.score;
  const maps = useMemo(() => (score ? clips.filter((c) => c.lesson_id === lessonId).map((c) => { const line = buildTimeline(score, Math.min(score.measures.length - 1, c.anchor.from ?? 0), Math.min(score.measures.length - 1, c.anchor.to ?? score.measures.length - 1), c.anchor.once); return { c, line, map: followMap(line, c.start_ms!, c.end_ms!, c.anchor.sync) }; }) : []), [score, clips, lessonId]);
  useEffect(() => {
    if (!playing || !maps.length) return;
    let id = 0, last = "";
    const step = () => {
      const ms = now(), m = maps.find((x) => ms >= x.c.start_ms! && ms <= x.c.end_ms!), sec = m?.map.toScore(ms) ?? null;
      const v = sec === null ? null : m!.line.visits.findLast((x) => x.sec <= sec + 0.01), ids = sec === null ? [] : m!.line.notes.filter((n) => n.sec <= sec + 0.01 && n.sec + n.durSec > sec + 0.01).flatMap((n) => n.ids), key = v ? `${v.measure}:${ids.join()}` : "";
      if (key !== last) { last = key; sheet.current?.light(ids, v?.measure ?? -1); }
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [playing, maps, now]);
  if (open.error) return <div className="p-4"><Failed message={open.error} retry={open.reload} /></div>;
  if (!open.data) return <div className="p-4"><Loading what="악보를 여는 중입니다" /></div>;
  const back = `/learn/${lessonId}`;
  return (
    <div className="flex h-full flex-col">
      <div className="strip flex flex-none flex-wrap gap-1.5 border-b border-line p-1.5 phone:flex-nowrap phone:overflow-x-auto phone:px-3 phone:[&>*]:flex-none">
        {lead}
        {clips.map((c, i) => <Link key={c.id} className="btn btn-small btn-primary" to={clipPath(c, back)}>{lead && <Icon name="play" size={16} />}{c.label || (clips.length > 1 ? `연주 따라 하기 ${i + 1}` : "연주 따라 하기")}</Link>)}
        {!clips.length && !lead && <Link className="btn btn-small" to={`/videos?lesson=${lessonId}`}>연주 구간 정하기</Link>}
        <Link className="btn btn-small" to={`/practice/${scoreId}?back=${encodeURIComponent(back)}`}>피아노로 연습</Link>
      </div>
      <div className="min-h-0 flex-1"><Sheet ref={sheet} xml={open.data.xml} score={open.data.score} zoom={pf.zoom} show={pf.show} marks={marks.marks} hwang={pf.hwang} follow
        onMeasure={(m) => { for (const x of maps) { const v = x.line.visits.find((k) => k.measure === m); if (v) return seek(x.map.toVideo(v.sec)); } }} /></div>
    </div>
  );
}
