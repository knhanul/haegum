import type { Piece } from "../lib/types";

/** 마지막으로 연습하던 악보와 구간의 주소 */
export const lastUrl = (p: Piece) => { const l = p.state.last; if (!l) return `/pieces/${p.id}`; const q = l.from !== undefined ? `?from=${l.from}&to=${l.to ?? l.from}` : ""; return l.score_id ? `/practice/${l.score_id}${q}` : l.doc_id ? `/jeonggan/${l.doc_id}/practice${q}` : `/pieces/${p.id}`; };
