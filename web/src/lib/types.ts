export interface Course {
  id: string; instrument: string; title: string; level: string; sort_order: number; enabled: boolean;
  lecture_count: number; performance_count: number; completed_count: number; watched_ms: number; duration_ms: number;
}
export interface Video {
  id: string; status: "pending" | "ok" | "unsupported" | "failed" | "missing"; note?: string;
  duration_ms: number | null; width: number | null; height: number | null; fps: number | null; video_codec: string | null; audio_codec: string | null;
}
export interface Progress {
  position_ms: number; watched_ms: number; practice_ms: number; playback_rate: number;
  completion_mode: "none" | "auto" | "manual" | "dismissed"; completed: boolean; favorite: boolean; version: number; studied_at: number | null; percent: number;
}
export type LessonType = "lecture" | "performance";
export interface Lesson {
  id: string; course_id: string; course_title: string; lesson_no: number | null; part_no: number | null; week_no: number | null;
  title: string; song_title: string; lesson_type: LessonType; sort_order: number; enabled: boolean;
  video: Video | null; document_count: number; note_count: number; progress: Progress;
}
export interface LessonDocument {
  id: string; lesson_id: string; lesson_title: string; song_title: string; lesson_no: number | null; course_id: string; course_title: string;
  document_id: string; document_name: string; page_count: number | null; document_status: string;
  start_page: number; end_page: number; score_page: number | null; default_page: number; last_page: number | null;
}
export interface Note {
  id: string; lesson_id: string; lesson_title: string; course_title: string; position_ms: number;
  lesson_document_id: string | null; page_no: number | null; content: string; pinned: boolean; created_at: number; updated_at: number;
}
export type Layout = "split" | "video" | "score" | "score_only";
export interface Settings { default_rate: number; split_percent: number; layout: Layout }
export interface Me { nickname: string; user_key?: string; csrf_token: string; expires_at: number }
export interface Dashboard { last_lesson: Lesson | null; courses: Course[]; recent_notes: Note[] }

export interface AdminFile {
  id: string; kind: "video" | "document"; name: string; size_bytes: number; status: string; note: string; duration_ms: number | null;
  video_codec: string | null; audio_codec: string | null; width: number | null; height: number | null; page_count: number | null; lesson_count: number;
}
export interface ScanCounts { found: number; videos: number; documents: number; new: number; changed: number; missing: number; duplicate: number; review: number; unchanged: number }
export interface ScanRun { id: string; state: "running" | "ready" | "applied" | "failed" | "superseded"; started_at: number; finished_at: number | null; counts: ScanCounts; error: string }
export interface Suggestion { course_title: string; lesson_type: LessonType; lesson_no: number | null; part_no: number | null; week_no: number | null; title: string; song_title: string }
export interface ScanItem {
  id: string; change: "new" | "changed" | "missing" | "returned"; kind: "video" | "document"; name: string; folder: string; size_bytes: number;
  suggestion?: Suggestion; reasons?: string[]; duplicate_of?: string; relink?: { media_id: string; name: string; reason: string }[]; default_action: string;
}
export interface StorageStatus {
  storage: { state: string; last_ok_at: number | null; last_attempt_at: number | null; reads_in_use: number; reads_max: number; scan_running: boolean };
  message: string; last_scan: ScanRun | null; last_successful_scan: ScanRun | null; media: Record<string, number>;
}

export interface PieceState { last?: { score_id?: string; doc_id?: string; from?: number; to?: number; label?: string; bpm?: number; mode?: string; at: number }; plan?: unknown; tuning?: { inner: number; outer: number; a4?: number }; [k: string]: unknown }
export interface Piece {
  id: string; shared: boolean; title: string; composer: string; form: string; genre: string; level: string; jangdan: string; tags: string[]; trashed_at?: number;
  favorite: boolean; practicing: boolean; rating: number; goal: string; state: PieceState; practiced_at: number | null;
  notations: string; section_jang: string; score_count: number; lesson_count: number; playable: number; unreviewed: number; converting: number; jeonggan_count: number; instruments: string; // 쉼표로 나눈 악기
}
export interface Section { id: string; title: string; jangdan: string }
export interface FileView { rotate?: number; corners?: [number, number][]; contrast?: number; tilt?: number }
export interface ScoreFile { file_id: string; name: string; mime: string; size_bytes: number; state: string; view: FileView }
export interface Job { id: string; score_id: string; state: "queued" | "running" | "review" | "done" | "failed" | "cancelled"; options: unknown; attempt: number; message: string; log: string; version_id: string | null; pages: number; pages_done: number; created_at: number; started_at: number | null; finished_at: number | null }
export interface Score {
  id: string; piece_id: string; piece_title: string; section_id: string | null; shared: boolean; title: string; edition: string; format: "pdf" | "textbook" | "image" | "musicxml" | "midi"; notation: "staff" | "jeonggan";
  document_id: string | null; page_count: number | null; start_page: number | null; end_page: number | null; version_id: string | null; version_no: number | null; reviewed: boolean | null; trashed_at?: number; files: ScoreFile[]; job: Job | null;
  src_format: string; instrument: string; arranged_from: string | null; arrange: Arrangement | Record<string, never>; parts: Record<string, PartSetting>; origin: string | null; engine: EngineJob | null;
}
export interface PartSetting { hidden?: boolean; mute?: boolean; name?: string; role?: string }
export interface Arrangement { profile: string; sound: number; clef: string; write: number; timbre: number; parts: number[]; moveAll: boolean; level?: string; harmony?: string; breath?: number; taken?: number; key?: number; made?: { part: string; how: "extract" | "new" | "move" | "given" | "blank" }[] }
export interface EngineJob { id: string; kind: "import" | "export" | "songbook"; score_id: string | null; version_id: string | null; format: string; name: string; state: "queued" | "running" | "done" | "failed" | "cancelled"; attempt: number; message: string; log: string; engine: string; file_id: string | null; report: Report | Record<string, never>; created_at: number; finished_at: number | null }
export interface Report { ok: boolean; measures: [number, number]; notes: [number, number]; texts: [number, number]; matched: number; counts: Record<string, number>; diffs: { measure: number; part: number; kind: string; before: string; after: string }[]; bars: number[]; hidden_parts: string[]; duplicates: string[]; moved: string[] }
export interface SongFile { id: string; score_id: string; file_id: string; name: string; visits: number; sync: [number, number][]; duration_ms: number; state: "ready" | "missing"; key: number; updated_at: number }
export interface Link {
  id: string; own: boolean; lesson_id: string; lesson_title: string; lesson_no: number | null; lesson_type: LessonType; course_title: string; video_id: string | null;
  piece_id: string; piece_title: string; section_id: string | null; score_id: string | null; start_ms: number | null; end_ms: number | null; anchor: { from?: number; to?: number; page?: number; play?: boolean; once?: boolean; sync?: [number, number][] }; label: string; // play 면 연주 영상 구간이다
}
export interface PieceDetail extends Piece { sections: Section[]; scores: Score[]; links: Link[] }
export interface LessonScore { name: string; title: string; measures: number; lesson_ids: string[]; piece_id: string; piece_title: string; score_id: string; state: "new" | "replace" | "same" | "unmatched" | "error" | "skip"; error?: string; version_id?: string; previous_version_id?: string }
export interface Version { id: string; score_id: string; no: number; parent_id: string | null; origin: "omr" | "import" | "edit" | "restore" | "midi"; label: string; reviewed: boolean; current: boolean; created_at: number }
export type MarkKind = "finger" | "string" | "bow" | "slur" | "position" | "ornament" | "yul" | "jangdan" | "memo" | "weak" | "section";
export interface Anchor { m?: number; b?: number; note?: string; p?: number; to?: number; page?: number; x?: number; y?: number; file?: string }
export interface Annotation { id: string; version_id: string | null; kind: MarkKind; anchor: Anchor; data: { v?: string; [k: string]: unknown }; state: "ok" | "review"; updated_at: number }
export interface Doc<T = Record<string, unknown>> { id: string; kind: string; name: string; piece_id: string | null; score_id: string | null; data: T; version: number; trashed_at?: number; updated_at: number }
export interface PracticeSession { id: string; activity: string; piece_id: string | null; piece_title: string | null; score_id: string | null; mode: string; range: { from?: number; to?: number; label?: string }; bpm: number | null; rounds: number; finished: boolean; accurate: boolean | null; active_ms: number; note: string; started_at: number }
export interface PracticeStats { days: { day: string; ms: number; by: Record<string, number> }[]; pieces: { piece_id: string; title: string; ms: number; best_bpm: number | null; rounds: number; last_at: number; rating: number; goal: string }[] }
export interface PitchRow { id: string; piece_id: string | null; score_id: string | null; created_at: number; data: PitchData }
export interface PitchData { cents: number | null; timing: number | null; judged: number; held: number; range?: string; bpm?: number; notes: { midi: number; cents?: number; verdict: string; finger?: string; string?: string; onset?: number; m?: number }[] }
export interface Recording { id: string; file_id: string; mime: string; size_bytes: number; piece_id: string | null; piece_title: string | null; score_id: string | null; title: string; range: { from?: number; to?: number; label?: string; kind?: string; marks?: [number, number, number?][] }; bpm: number | null; duration_ms: number; offset_ms: number; note: string; trashed_at?: number; created_at: number; edit: TakeEdit; backing: Backing | Record<string, never> }
export interface TakeEdit { from?: number; to?: number; gain?: number; reverb?: number; denoise?: number; backing?: number; shift?: number } // shift: 반주를 늦추는 초. 카메라마다 소리가 늦게 담기는 만큼 손으로 맞춘다
export interface Backing { version_id: string; bpm: number; from: number; to: number; parts: number[] }
