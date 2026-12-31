import { useSyncExternalStore } from "react";
import { toolPath } from "../lib/menu";
import { prefs, setPrefs } from "../lib/prefs";

export type StepKind = "tune" | "bow" | "scale" | "ear" | "jangdan" | "metronome" | "section" | "whole" | "lesson" | "recordings";
export interface Step { kind: StepKind; minutes: number; name?: string }
export interface Routine { id: string; name: string; steps: Step[] }
export const stepNames: Record<StepKind, string> = { tune: "조율", bow: "긴 활과 운궁", scale: "운지와 음계", ear: "음정과 청음", jangdan: "장단", metronome: "박자", section: "구간 집중", whole: "전체 연주", lesson: "강의", recordings: "녹음 듣고 복습" };
export const routines: Routine[] = [
  { id: "30", name: "30분", steps: [{ kind: "tune", minutes: 2 }, { kind: "bow", minutes: 3 }, { kind: "scale", minutes: 5 }, { kind: "ear", minutes: 5 }, { kind: "section", minutes: 10 }, { kind: "whole", minutes: 5 }] },
  { id: "60", name: "60분", steps: [{ kind: "tune", minutes: 5, name: "조율과 운궁" }, { kind: "scale", minutes: 10 }, { kind: "ear", minutes: 5 }, { kind: "jangdan", minutes: 5 }, { kind: "lesson", minutes: 15 }, { kind: "section", minutes: 15 }, { kind: "recordings", minutes: 5 }] },
];
export const total = (r: Routine) => r.steps.reduce((a, s) => a + s.minutes, 0);
/** 한국 날짜 */
export const today = (ms = Date.now()) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
export const doneToday = (id: string) => { const r = prefs().routine; return r?.id === id && r.day === today() ? r.done : []; };

export interface Links { piece?: string; lesson?: string }
export function stepLink(k: StepKind, l: Links): string {
  if (k === "section") return l.piece ?? "/scores";
  if (k === "whole") return l.piece ? l.piece.replace(/([?&])(from|to)=\d+&?/g, "$1").replace(/[?&]+$/, "") : "/scores";
  if (k === "lesson") return l.lesson ?? "/lessons";
  if (k === "recordings") return "/journal?tab=recordings";
  return toolPath(k);
}

/** 켜 둔 루틴. 새로 고쳐도 이어지게 남은 시간을 이 기기에 둔다 */
export interface Running { routine: Routine; links: Links; i: number; left: number; until: number | null }
const KEY = "haegum.routine", subs = new Set<() => void>();
let cur: Running | null = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; } })();
const put = (r: Running | null) => { cur = r; try { if (r) localStorage.setItem(KEY, JSON.stringify(r)); else localStorage.removeItem(KEY); } catch { /* 저장 공간 없음 */ } subs.forEach((f) => f()); };
export const useRoutine = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => cur);
export const leftOf = (r: Running, t = Date.now()) => (r.until === null ? r.left : Math.max(0, r.until - t));
export function startRoutine(routine: Routine, links: Links, i = 0) { const left = routine.steps[i].minutes * 60_000; put({ routine, links, i, left, until: Date.now() + left }); return stepLink(routine.steps[i].kind, links); }
export function holdRoutine() { if (cur) put(cur.until === null ? { ...cur, until: Date.now() + cur.left } : { ...cur, left: leftOf(cur), until: null }); }
/** 지금 순서를 마치고 다음으로 간다. 마지막이면 null */
export function nextStep(done = true): string | null {
  if (!cur) return null;
  const { routine, links, i } = cur;
  if (done) setPrefs({ routine: { id: routine.id, day: today(), done: [...new Set([...doneToday(routine.id), i])] } });
  if (i + 1 >= routine.steps.length) { put(null); return null; }
  return startRoutine(routine, links, i + 1);
}
export const stopRoutine = () => put(null);
