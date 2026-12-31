import { useRef } from "react";
import { Link } from "react-router";
import { setPrefs, usePrefs } from "../lib/prefs";
import type { Score as Row } from "../lib/types";
import type { SongKit } from "../lib/use-songs";
import type { Plan } from "../practice/phase";
import { Check, Level } from "./ui";

/** 연습 화면의 반주 음원 칸. 켜면 피아노가 울리는 차례에 함께 울리고, 연습 속도와 조를 따라간다 */
export function SongSection({ kit, row, here, parts, plan, setPlan, onStop }: { kit: SongKit; row: Row; here: string; parts: number; plan: Plan; setPlan: (p: Partial<Plan>) => void; onStop: () => void }) {
  const pf = usePrefs(), kept = useRef<Record<number, number> | null>(null), all = Array.from({ length: parts }, (_, i) => i), silent = parts > 0 && all.every((i) => (plan.parts[i] ?? 1) === 0), to = (id = "") => `/song/${row.id}?${id ? `id=${id}&` : ""}back=${encodeURIComponent(here)}`;
  const { pick, list } = kit;
  return <section className="grid gap-2" aria-label="반주 음원"><div className="flex items-baseline justify-between gap-2"><h2 className="text-base">반주 음원</h2><Link className="text-sm font-semibold text-blue-dark underline" to={to(pick?.id)}>{list.length ? "음원과 마디 맞추기" : "음원 넣기"}</Link></div>
    {!list.length ? <p className="text-sm text-muted">따로 받은 반주 파일을 넣고 마디에 맞추면, 연습 속도와 조에 맞춰 함께 들립니다.</p> : <>
      {list.length > 1 || !pick ? <select className="field field-small" aria-label="쓸 반주 음원" value={pick?.id ?? ""} onChange={(e) => { onStop(); kit.choose(e.target.value); }}><option value="">쓰지 않음</option>{list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        : <Check label={pick.name} on={kit.on} onChange={() => { onStop(); kit.choose(""); }} />}
      {pick && kit.trouble && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{kit.trouble} <Link className="font-semibold underline" to={to(pick.id)}>맞추러 가기</Link></p>}
      {kit.error && <p className="text-sm text-loop" role="alert">{kit.error}</p>}
      {kit.busy && <p className="text-sm text-muted" role="status">음원을 읽는 중입니다. 준비되기 전에 시작하면 반주 없이 들립니다.</p>}
      {kit.on && <>
        <Level label="반주 음원 크기" value={pf.volumes.song} onChange={(v) => setPrefs({ volumes: { ...pf.volumes, song: v } })} />
        <Check label="악보 소리는 끄고 음원만 듣기" on={silent} onChange={(v) => { if (v) { kept.current = plan.parts; setPlan({ parts: Object.fromEntries(all.map((i) => [i, 0])) }); } else { setPlan({ parts: kept.current ?? {} }); kept.current = null; } }} />
        {kit.semis !== 0 && <p className="text-sm text-muted">음원을 {Math.abs(kit.semis)}반음 {kit.semis > 0 ? "올려" : "내려"} 틉니다.{Math.abs(kit.semis) > 4 && " 많이 옮기면 소리가 거칠어집니다."}</p>}
        {(plan.mode === "alone" || plan.mode === "perform") && <p className="text-sm text-muted">혼자 켜는 방법에서는 반주 음원도 울리지 않습니다. 함께 켜기를 고르면 들립니다.</p>}
      </>}
    </>}
  </section>;
}
