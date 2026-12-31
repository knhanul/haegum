import { noteName } from "../music/names";

/** 목표음에서 얼마나 떨어졌는지. 색만으로 알리지 않고 글로도 적는다 */
export function PitchMeter({ cents, hz, midi, tolerance, label, big }: { cents: number | null; hz: number; midi: number | null; tolerance: number; label?: string; big?: boolean }) {
  const c = cents === null ? null : Math.max(-50, Math.min(50, cents)), good = cents !== null && Math.abs(cents) <= tolerance;
  const word = cents === null ? (hz ? "" : "소리를 기다리는 중") : good ? "맞음" : Math.abs(cents) > 60 ? `다른 음에 가까움` : cents > 0 ? "높음" : "낮음";
  // 악기를 들고 떨어져서 볼 때는 숫자와 막대를 크게 보인다
  if (big) return (
    <div className="grid gap-3 py-3 text-center">
      <p className={`text-3xl font-bold ${good ? "text-[#0b6b40]" : cents !== null ? "text-loop" : "text-muted"}`} data-testid="pitch-word">{word}</p>
      <div className="relative h-28 overflow-hidden rounded-2xl bg-tint" role="img" aria-label={cents === null ? "음정 표시 없음" : `목표음보다 ${Math.round(cents)}센트`}>
        <i className="absolute inset-y-0 bg-[#c9f0da]" style={{ left: `${50 - tolerance}%`, width: `${tolerance * 2}%` }} />
        <i className="absolute inset-y-0 left-1/2 w-0.5 bg-ink/40" />
        {c !== null && <i className={`absolute inset-y-2 w-2.5 -translate-x-1/2 rounded-full ${good ? "bg-[#0b8f53]" : "bg-loop"}`} style={{ left: `${50 + c}%` }} />}
      </div>
      <div className="flex items-center justify-between text-muted tabular-nums"><span>낮음</span><span className="text-3xl font-bold text-ink" data-testid="pitch-cents">{cents === null ? "" : `${cents > 0 ? "+" : ""}${Math.round(cents)}센트`}<small className="block text-sm font-medium text-muted">{hz ? `${hz.toFixed(1)}Hz` : ""}</small></span><span>높음</span></div>
    </div>
  );
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-2xl font-bold">{label ?? (midi === null ? "" : noteName(midi))}</span>
        <span className={`text-lg font-bold ${good ? "text-[#0b6b40]" : cents !== null ? "text-loop" : "text-muted"}`} data-testid="pitch-word">{word}</span>
      </div>
      <div className="relative mt-2 h-12 overflow-hidden rounded-xl bg-tint" role="img" aria-label={cents === null ? "음정 표시 없음" : `목표음보다 ${Math.round(cents)}센트`}>
        <i className="absolute inset-y-0 bg-[#c9f0da]" style={{ left: `${50 - tolerance}%`, width: `${tolerance * 2}%` }} />
        <i className="absolute inset-y-0 left-1/2 w-0.5 bg-ink/40" />
        {c !== null && <i className={`absolute inset-y-1 w-1.5 -translate-x-1/2 rounded-full ${good ? "bg-[#0b8f53]" : "bg-loop"}`} style={{ left: `${50 + c}%` }} />}
      </div>
      <div className="mt-1 flex justify-between text-sm text-muted tabular-nums"><span>낮음</span><span data-testid="pitch-cents">{cents === null ? "" : `${cents > 0 ? "+" : ""}${Math.round(cents)}센트`}{hz ? ` · ${hz.toFixed(1)}Hz` : ""}</span><span>높음</span></div>
    </div>
  );
}
