import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { clock } from "../lib/format";
import { holdRoutine, leftOf, nextStep, stepLink, stepNames, stopRoutine, useRoutine } from "../practice/routine";

export function RoutineBand() {
  const r = useRoutine(), go = useNavigate(), [, tick] = useState(0);
  useEffect(() => { if (!r || r.until === null) return; const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t); }, [r]);
  if (!r) return null;
  const s = r.routine.steps[r.i], next = r.routine.steps[r.i + 1], left = leftOf(r), over = left <= 0;
  return (
    <div className="band" role="region" aria-label="오늘 루틴">
      <button className="min-w-0 flex-1 truncate text-left" title="이 순서의 화면으로" onClick={() => void go(stepLink(s.kind, r.links))}><b>{r.i + 1}/{r.routine.steps.length} {s.name ?? stepNames[s.kind]}</b> <span className="tabular-nums" data-testid="routine-left">{over ? "시간이 다 됐습니다" : clock(left + 999)}</span></button>
      <button className="hidden sm:block" onClick={holdRoutine}>{r.until === null ? "이어서" : "잠깐 멈춤"}</button>
      <button className={over ? "bg-blue!" : ""} onClick={() => { const to = nextStep(); void go(to ?? "/"); }}>{next ? `다음: ${next.name ?? stepNames[next.kind]}` : "마침"}</button>
      <button aria-label="루틴 그만두기" onClick={stopRoutine}>✕</button>
    </div>
  );
}
