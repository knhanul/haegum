import { csrfToken, errorOf } from "./api";
import { spell } from "../music/edit";

export interface Batch { id: string; name: string; origin: "upload" | "nas"; folder: string; state: "preview" | "scanning" | "running" | "paused" | "done" | "failed"; message: string; instrument: string; created_at: number; total: number; counts: Record<string, number>; verdicts: Record<string, number> }
export interface Item { id: string; path: string; format: string; size_bytes: number; file_id: string | null; title: string; composer: string; measures: number; verdict: "new" | "same" | "edition" | "error"; reason: string; match_piece_id: string | null; match_title: string | null; match_score_id: string | null; link: boolean; selected: boolean; state: "preview" | "waiting" | "converting" | "review" | "ready" | "failed" | "skipped"; error: string; attempt: number; piece_id: string | null; score_id: string | null; version_id: string | null }
export const verdictName: Record<Item["verdict"], string> = { new: "신규", same: "같은 파일", edition: "판본 후보", error: "읽기 실패" };
export const stateName: Record<Item["state"], string> = { preview: "고르는 중", waiting: "대기", converting: "변환 중", review: "확인 필요", ready: "사용 가능", failed: "실패", skipped: "건너뜀" };

export interface System { id: string; name: string; kind: "textbook" | "teacher" | "personal"; tuning: { inner?: number; outer?: number }; rev: number; songs: number; cases: number; meanings: number }
export const kindName: Record<System["kind"], string> = { textbook: "교재", teacher: "선생님", personal: "개인" };
export type Role = "fingering" | "bow" | "solfege" | "lyric" | "other" | "unknown";
export const roleName: Record<Role, string> = { fingering: "운지 표시", bow: "활 표시", solfege: "계이름", lyric: "노랫말", other: "다른 글자", unknown: "아직 모름" };
export interface SymbolLine { version_id: string; part: number; line: string; shape: string; hint: string; stats: { count: number; aligned: number; top: { raw: string; n: number }[]; sample: number }; role: Role; system_id: string | null; confirmed: boolean }
export interface Group { shape: string; hint: string; songs: number; count: number; confirmed: number; top: { raw: string; n: number }[]; items: (SymbolLine & { piece_id: string; score_id: string; title: string; scanned: boolean })[] }
export interface Meaning { raw: string; alias: string; data: { position?: string; string?: string; finger?: string; bow?: string; technique?: string; text?: string }; same_as: string; version: number; count: number; songs: number; class: string; known: boolean }
export interface Case { version_id: string; score_id: string; piece_id: string; title: string; note_id: string; measure: number; midi: number; prev: number | null; next: number | null; prev_raw: string; raw: string; source: string }
export interface Finger { note_id: string; system_id: string; measure: number; midi: number; raw: string; source: "manual" | "apply" | "carry"; locked: boolean; learned: boolean; state: string; rev: number }
export interface FBatch { id: string; kind: string; count: number; created_at: number; undone: boolean }
export interface Layer { version_id: string; rev: number; part: number; fingers: Finger[]; original: { note_id: string; line: string; raw: string; role: Role; hint: string; confirmed: boolean }[]; batches: FBatch[] }
export interface Candidate { raw: string; songs: number; out_of: number; count: number; level: "personal" | "same" | "similar" | "pitch" | "chart" | "chart_alt"; reasons: string[]; sources: { piece_id: string; version_id: string; note_id: string; title: string; measure: number; user: boolean }[]; rejected: boolean }
export interface PNote { note_id: string; measure: number; at: number; midi: number; name: string; state: "open" | "protected"; why: string; current: string; status: "sufficient" | "review" | "weak" | "held"; hold: string; candidates: Candidate[] }
export interface Preview { id: string; version_id: string; system_id: string; base_rev: number; dict_rev: number; notes: PNote[]; changes: number; drafts: number; candidates: number; held: number; protected: number; unknown: string[] }
export interface ChartRow { midi: number; raw: string; alt: string }
export const statusName: Record<PNote["status"], string> = { sufficient: "근거 충분", review: "확인 필요", weak: "근거 부족", held: "보류" };
export interface Analysis { source: string; version: string; measures: number; seconds: number; meters: { measure: number; text: string }[]; keys: { measure: number; text: string }[]; tempos: { measure: number; text: string; value?: number }[]; tonic: { name: string; confidence: number } | null; chords: number; melody: number; accomp: number[]; repeats: boolean; parts: { name: string; instrument: string; program: number; clef: string; hidden: boolean; muted: boolean; notes: number; sung: number; low: number; high: number; leaps: number; leap_bars: number[]; accidentals: number; lyrics?: number; fastest?: number; duplicate?: number }[]; lines: SymbolLine["stats"][]; level?: { score: number; reasons: string[] } }
export interface Facts { piece_id: string; score_id: string; version_id: string; title: string; src_format: string; instrument: string; arranged: boolean; analysis: Analysis; unknown_lines: number; marked: number }
export interface Setlist { id: string; name: string; held_on: string; items: { score_id: string; title: string; note?: string }[]; version: number; updated_at: number }

/** 파일 본문을 그대로 보낸다. 진행률은 XHR 로만 알 수 있다 */
export function send<T>(path: string, body: Blob, step?: (p: number) => void): Promise<T> {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/v1${path}`);
    x.setRequestHeader("x-csrf-token", csrfToken());
    x.setRequestHeader("content-type", "application/octet-stream");
    x.upload.onprogress = (e) => step?.(e.loaded / Math.max(1, e.total));
    x.onload = () => { if (x.status < 300) ok(JSON.parse(x.responseText) as T); else void errorOf(new Response(x.responseText, { status: x.status })).then(no); };
    x.onerror = () => no(new Error("파일을 올리지 못했습니다. 네트워크를 확인해 주세요."));
    x.send(body);
  });
}
export const wakeJobs = () => dispatchEvent(new Event("haegum:jobs"));
export const midiText = (m: number, fifths = 0) => { const p = spell(m, fifths); return `${p.step}${p.alter === 1 ? "♯" : p.alter === -1 ? "♭" : ""}${p.octave}`; };
/** 파일 이름에 쓸 수 없는 글자를 뺀다 */
export const fileName = (s: string) => s.replace(/[\\/:*?"<>|]/g, " ").trim() || "악보";
export const saveBlob = (b: Blob, name: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); };
