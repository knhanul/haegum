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
export interface Me { nickname: string; csrf_token: string; expires_at: number }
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
