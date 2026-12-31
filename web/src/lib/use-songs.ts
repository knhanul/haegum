import { useEffect, useMemo, useState } from "react";
import { loadSong, setSong, type Song } from "../audio/song";
import type { Score } from "../music/model";
import { buildTimeline, type Timeline } from "../music/timeline";
import { songMap, wholeVisits, type SongMap } from "../practice/backing";
import { useGet } from "./api";
import { setPrefs, usePrefs } from "./prefs";
import type { Score as Row, SongFile } from "./types";

/** 왜 지금 틀 수 없는지. 비어 있으면 틀 수 있다 */
export const songTrouble = (s: SongFile, visits: number) => (s.state !== "ready" ? "음원 파일을 찾을 수 없습니다." : !s.sync.length ? "아직 마디에 맞추지 않았습니다." : s.visits !== visits ? "이 악보와 마디 차례가 달라 다시 맞춰야 합니다." : "");

export interface SongKit { list: SongFile[]; pick: SongFile | null; on: boolean; trouble: string; busy: boolean; error: string; semis: number; choose: (id: string) => void; play: { visits: number[]; map: SongMap } | null }
/** 연습 화면에서 쓸 반주 음원. 같은 곡의 다른 판에 맞춘 음원도 마디 차례가 같으면 그대로 쓰고, 조가 다르면 옮긴다 */
export function useSongs(row: Row | null, score: Score | null, line: Timeline | null, semis: number): SongKit {
  const pf = usePrefs(), got = useGet<SongFile[]>(row?.version_id ? `/backings?score_id=${row.id}` : null), list = got.data ?? [];
  const whole = useMemo(() => { try { return score ? buildTimeline(score, 0, score.measures.length - 1) : null; } catch { return null; } }, [score]), count = whole?.visits.length ?? 0;
  const mine = pf.songs?.[row?.id ?? ""], pick = list.find((s) => s.id === mine) ?? (mine === "" ? null : list.find((s) => !songTrouble(s, count))) ?? null, trouble = pick ? songTrouble(pick, count) : "", ok = !!pick && !trouble;
  const shift = pick ? semis + (Number((row?.arrange as { key?: number })?.key) || 0) - pick.key : 0, [state, setState] = useState<{ file: string; song?: Song; error?: string } | null>(null), file = ok ? pick.file_id : "";
  useEffect(() => { if (!file) return setState(null); let live = true; setState({ file }); loadSong(file).then((song) => { if (live) setState({ file, song }); }, (e: Error) => { if (live) setState({ file, error: e.message }); }); return () => { live = false; }; }, [file]);
  const song = state?.file === file ? state?.song : undefined;
  useEffect(() => { setSong(song ?? null, shift); return () => setSong(null); }, [song, shift]);
  const play = useMemo(() => (song && whole && line && pick ? { visits: wholeVisits(line, whole), map: songMap(whole, pick.sync) } : null), [song, whole, line, pick]);
  return { list, pick, on: ok, trouble, busy: ok && !song && !state?.error, error: state?.error ?? got.error, semis: shift, choose: (id) => { if (row) setPrefs({ songs: { ...pf.songs, [row.id]: id } }); }, play };
}
