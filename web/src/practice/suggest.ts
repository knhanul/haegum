import type { Piece, PracticeStats } from "../lib/types";
import { lastUrl } from "./last";

/** 연습 기록에서 오늘 할 것을 고른다. 왜 골랐는지 함께 말한다. 기록이 없으면 아무것도 권하지 않는다 */
export interface Tip { name: string; why: string; to: string; minutes: number }
const DAY = 86400_000;
export function suggest(pieces: Piece[], stats: PracticeStats | null | undefined, lesson?: { id: string; title: string; percent: number }, now = Date.now(), weak: { from: number; to: number; name: string }[] = []): Tip[] {
  const out: Tip[] = [], done = pieces.filter((p) => p.state.last), by = new Map(stats?.pieces.map((p) => [p.piece_id, p]) ?? []), seen = (p: Piece) => Math.max(p.practiced_at ?? 0, p.state.last?.at ?? 0), latest = [...done].sort((a, b) => seen(b) - seen(a))[0];
  if (!latest) return out;
  if (stats && !stats.days.some((d) => (d.by.tuning ?? 0) + (d.by.bowing ?? 0) > 60_000)) out.push({ name: "조율과 긴 활", why: "최근 일주일 동안 조율이나 운궁 기록이 없습니다", to: "/tune?tab=tune", minutes: 3 });
  const w = weak[0], ls = latest.state.last?.score_id;
  if (w && ls) out.push({ name: `${latest.title} ${w.name}`, why: weak.length > 1 ? `취약 구간으로 표시한 곳 ${weak.length}군데 가운데 하나입니다` : "취약 구간으로 표시한 곳입니다", to: `/practice/${ls}?from=${w.from}&to=${w.to}`, minutes: 5 });
  const slow = done.filter((p) => p !== latest && p.goal).sort((a, b) => seen(a) - seen(b))[0];
  if (slow) out.push({ name: slow.title, why: `다음 목표: ${slow.goal}`, to: lastUrl(slow), minutes: 10 });
  const old = done.filter((p) => p !== latest && p !== slow && (p.practicing || p.favorite) && seen(p) < now - 5 * DAY).sort((a, b) => seen(a) - seen(b))[0];
  if (old) out.push({ name: old.title, why: `${Math.floor((now - seen(old)) / DAY)}일 동안 켜지 않았습니다`, to: lastUrl(old), minutes: 5 });
  const s = by.get(latest.id), l = latest.state.last!;
  if (s && s.rounds >= 5 && l.score_id) out.push({ name: `${latest.title} 처음부터 끝까지`, why: `이번 주에 구간을 ${s.rounds}번 켰습니다. 이어서 켜 볼 때입니다`, to: `/practice/${l.score_id}`, minutes: 5 });
  if (lesson && lesson.percent > 1 && lesson.percent < 90) out.push({ name: lesson.title, why: `강의를 ${Math.floor(lesson.percent)}%까지 봤습니다`, to: `/learn/${lesson.id}`, minutes: 0 });
  return out.slice(0, 4);
}
