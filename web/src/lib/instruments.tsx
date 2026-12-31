import { useMemo } from "react";
import { allProfiles, familyNames, profiles, type Family, type Profile } from "../music/arrange";
import { usePrefs } from "./prefs";

/** 악보에 붙는 악기 이름. 내가 더한 악기도 함께 찾고, 지운 악기는 기타 악기로 부른다 */
export function useInstruments() {
  const own = usePrefs().profiles;
  return useMemo(() => { const list = allProfiles((own ?? {}) as Record<string, Partial<Profile>>), names = new Map(list.map((p) => [p.id, p.name])); return { list, name: (id: string) => names.get(id || "haegum") ?? "다른 악기" }; }, [own]);
}
export const order: Family[] = ["haegum", "bowed", "wind", "keys", "fret", "voice"];
export const sortInstruments = (l: string[]) => { const at = (x: string) => { const i = profiles.findIndex((p) => p.id === x); return i < 0 ? 99 : i; }; return [...new Set(l)].sort((a, b) => at(a) - at(b)); };
export function InstrumentSelect({ value, onChange, label = "악기", disabled }: { value: string; onChange: (v: string) => void; label?: string; disabled?: boolean }) {
  const { list } = useInstruments(), v = value || "haegum";
  return <select className="field" aria-label={label} value={v} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{order.map((f) => { const l = list.filter((p) => p.family === f); return l.length > 0 && <optgroup key={f} label={familyNames[f]}>{l.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>; })}{!list.some((p) => p.id === v) && <option value={v}>다른 악기</option>}</select>;
}
