import { fingerings, type Fing, type Setup } from "../music/haegum";
import { noteName, solfege, yulName, yulOf } from "../music/names";

export type NameStyle = "note" | "solfege" | "yul";
export const nameOf = (midi: number, s: NameStyle, hwang: number, fifths = -2) => (s === "note" ? noteName(midi) : s === "solfege" ? solfege(midi, fifths) : (({ i, oct }) => yulName(i, oct))(yulOf(midi, hwang)));

/** 해금 두 줄. 위가 개방현, 아래로 갈수록 높은 음이다. 고른 자리의 손가락과 목표음을 보여 준다 */
export function Fingerboard({ setup, position, target, style, hwang, fifths, weak, onPick }: { setup: Setup; position: string; target?: number | null; style: NameStyle; hwang: number; fifths?: number; weak?: Record<number, number>; onPick?: (midi: number, f: Fing) => void }) {
  const pos = setup.positions.find((p) => p.id === position) ?? setup.positions[0], W = 260, top = 34, gap = 17, H = top + 27 * gap;
  const strings = [["in", setup.inner, 82, "안줄"], ["out", setup.outer, 178, "바깥줄"]] as const;
  const hit = target ? fingerings(target, setup) : [];
  return (
    <svg viewBox={`0 0 ${W} ${H + 12}`} className="mx-auto block h-auto max-h-[60dvh] w-full max-w-[300px]" role="img" aria-label={`해금 두 줄 운지. ${pos.name}${target ? `, 목표음 ${nameOf(target, style, hwang, fifths)}` : ""}`}>
      {strings.map(([key, open, x, name]) => (
        <g key={key}>
          <text x={x} y={12} textAnchor="middle" fontSize="13" fontWeight="600" fill="#55627d">{name}</text>
          <line x1={x} x2={x} y1={20} y2={H} stroke="#0d1b3d" strokeWidth={key === "in" ? 3 : 2} />
          {[{ midi: open, finger: 0, y: top - 6 }, ...pos.shape.map((f, i) => ({ midi: open + pos.base + f, finger: i + 1, y: top + (pos.base + f) * gap * 0.92 }))].map((d) => {
            const on = hit.some((h) => h.string === key && h.finger === d.finger && (h.finger === 0 || h.position === pos.id)), f = hit.find((h) => h.string === key && h.finger === d.finger && (h.finger === 0 || h.position === pos.id)), left = key === "in", bad = (weak?.[d.midi] ?? 0) > 0.3;
            return (
              <g key={d.finger} className={onPick ? "cursor-pointer" : undefined} onClick={() => onPick?.(d.midi, { string: key, finger: d.finger, position: d.finger ? pos.id : "", near: 0 })}>
                <rect x={left ? 0 : x - 20} y={d.y - 14} width={left ? 102 : 100} height={28} fill="transparent" />
                <circle cx={x} cy={d.y} r={13} fill={on ? "#026ef8" : "#fff"} stroke={on ? "#026ef8" : bad ? "#d9480f" : "#0d1b3d"} strokeWidth={bad ? 3 : 1.6} />
                <text x={x} y={d.y + 5} textAnchor="middle" fontSize="14" fontWeight="700" fill={on ? "#fff" : "#0d1b3d"}>{d.finger || "개"}</text>
                <text x={left ? x - 20 : x + 20} y={d.y + 5} textAnchor={left ? "end" : "start"} fontSize="14" fontWeight={on ? 700 : 500} fill={on ? "#0158c8" : "#0d1b3d"}>{nameOf(d.midi + (f?.near ?? 0), style, hwang, fifths)}{f?.near ? (f.near > 0 ? " ↓" : " ↑") : ""}</text>
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}
export const fingText = (f: Fing, setup: Setup) => (f.finger ? `${f.string === "in" ? "안줄" : "바깥줄"} ${f.finger}지, ${setup.positions.find((p) => p.id === f.position)?.name ?? ""}${f.near ? (f.near > 0 ? " (반음 높게 짚기)" : " (반음 낮게 짚기)") : ""}` : `${f.string === "in" ? "안줄" : "바깥줄"} 개방현`);
