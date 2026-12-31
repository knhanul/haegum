import { useEffect, useState } from "react";
import { readScore, type Score } from "../music/model";
import { errorOf, get } from "./api";
import type { Score as ScoreRow } from "./types";

export interface OpenScore { row: ScoreRow; xml: string; score: Score }
/** 연주할 수 있는 악보를 지금 쓰는 판으로 읽는다 */
export function useScore(id: string | null | undefined): { data: OpenScore | null; error: string; reload: () => void } {
  const [state, setState] = useState<{ id: string; data: OpenScore | null; error: string } | null>(null), [n, setN] = useState(0);
  useEffect(() => {
    if (!id) return;
    let live = true;
    (async () => {
      const row = await get<ScoreRow>(`/scores/${id}`);
      if (!row.version_id) throw new Error("아직 연주용으로 바꾸지 않은 악보입니다.");
      const r = await fetch(`/api/v1/versions/${row.version_id}/xml`);
      if (!r.ok) throw await errorOf(r);
      const xml = await r.text();
      return { row, xml, score: readScore(xml) };
    })().then((data) => { if (live) setState({ id, data, error: "" }); }, (e: Error) => { if (live) setState({ id, data: null, error: e.message }); });
    return () => { live = false; };
  }, [id, n]);
  const fresh = state && state.id === id ? state : null;
  return { data: fresh?.data ?? null, error: fresh?.error ?? "", reload: () => setN((v) => v + 1) };
}
