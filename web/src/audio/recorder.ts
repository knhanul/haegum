import { api, csrfToken, errorOf, get, setCsrf } from "../lib/api";
import type { Backing, Me, Recording } from "../lib/types";
import { now } from "./engine";
import { mic } from "./mic";

export interface TakeInfo { piece_id: string | null; score_id: string | null; title: string; range: unknown; bpm: number | null; duration_ms: number; offset_ms: number; created_at: number; backing?: Backing }
export interface Pending { id: string; blob: Blob; info: TakeInfo; error: string; user?: string }
let owner = "";
/** 다른 계정으로 들어왔을 때 앞사람의 녹음을 보이지 않는다. 지우지는 않는다 */
export const setTakeOwner = (u: string) => { owner = u; };
const kinds = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

/** 실제 연주를 파일로 담는다. 시작한 오디오 시각을 함께 두어 악보와 맞춘다 */
export class TakeRecorder {
  private rec: MediaRecorder | null = null;
  private parts: Blob[] = [];
  startedAt = 0;
  get active() { return this.rec?.state === "recording"; }
  start(): boolean {
    const mime = typeof MediaRecorder === "undefined" ? undefined : kinds.find((k) => MediaRecorder.isTypeSupported(k));
    if (!mic.stream || !mime) return false;
    this.parts = [];
    this.rec = new MediaRecorder(mic.stream, { mimeType: mime, audioBitsPerSecond: 128_000 });
    this.rec.ondataavailable = (e) => { if (e.data.size) this.parts.push(e.data); };
    this.rec.onstart = () => { this.startedAt = now(); };
    this.startedAt = now();
    this.rec.start(1000); // 1초마다 받아 두어 중간에 끊겨도 앞부분이 남는다
    return true;
  }
  async stop(): Promise<{ blob: Blob; ms: number } | null> {
    const r = this.rec;
    if (!r) return null;
    const ms = Math.round((now() - this.startedAt) * 1000);
    if (r.state !== "inactive") { const done = new Promise((ok) => { r.onstop = ok; }); r.stop(); await done; }
    this.rec = null;
    return this.parts.length ? { blob: new Blob(this.parts, { type: r.mimeType.split(";")[0] }), ms } : null;
  }
}

const db = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("haegum", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("takes", { keyPath: "id" });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try { return await new Promise<T>((ok, no) => { const r = fn(d.transaction("takes", mode).objectStore("takes")); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); } finally { d.close(); }
}
export const pendingTakes = () => tx<Pending[]>("readonly", (s) => s.getAll()).then((l) => l.filter((p) => !p.user || p.user === owner)).catch(() => [] as Pending[]);
export const dropPending = (id: string) => tx("readwrite", (s) => s.delete(id));

export async function uploadFile(blob: Blob, kind: string, name: string, onProgress?: (p: number) => void): Promise<{ id: string; name: string; mime: string; size_bytes: number }> {
  const url = `/api/v1/files?kind=${kind}&name=${encodeURIComponent(name)}${blob.type.startsWith("video/") ? "&video=1" : ""}`;
  if (!onProgress) {
    const send = () => fetch(url, { method: "POST", headers: { "x-csrf-token": csrfToken() }, body: blob });
    let res = await send().catch(() => { throw new Error("서버에 연결할 수 없습니다."); });
    if (res.status === 403) { setCsrf((await get<Me>("/auth/me")).csrf_token); res = await send(); }
    if (!res.ok) throw await errorOf(res);
    return res.json();
  }
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open("POST", url);
    x.setRequestHeader("x-csrf-token", csrfToken());
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onerror = () => no(new Error("올리는 중 연결이 끊겼습니다. 다시 시도해 주세요."));
    x.onload = async () => { if (x.status === 201) ok(JSON.parse(x.responseText)); else no(await errorOf(new Response(x.responseText, { status: x.status || 500 }))); };
    x.send(blob);
  });
}

/** 저장에 실패하면 이 기기에 남겨 두고 나중에 다시 올린다 */
export async function saveTake(id: string, blob: Blob, info: TakeInfo): Promise<Recording> {
  await tx("readwrite", (s) => s.put({ id, blob, info, error: "", user: owner } satisfies Pending)).catch(() => {}); // 먼저 이 기기에 둔다
  try {
    const f = await uploadFile(blob, "recording", `${info.title || "녹음"}.${blob.type === "video/mp4" ? "mp4" : blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm"}`);
    const r = await api<Recording>("POST", "/recordings", { ...info, file_id: f.id });
    await dropPending(id).catch(() => {});
    return r;
  } catch (e) {
    await tx("readwrite", (s) => s.put({ id, blob, info, error: (e as Error).message, user: owner } satisfies Pending)).catch(() => {});
    throw e;
  }
}
export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement("a"), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
