import { useSyncExternalStore } from "react";

/**
 * 인터넷이 없는 곳에서 쓸 악보를 이 기기에 둔다. 사용자가 고른 악보와 녹음만 남기고, 나머지 화면은 저장하지 않는다.
 * 로그아웃하거나 다른 계정으로 바꾸면 모두 지운다. 30일 동안 한 번도 접속하지 않으면 열지 않는다.
 */
export interface Kept { id: string; title: string; paths: string[]; bytes: number; saved_at: number }
interface Row { path: string; body: Blob; type: string }
const KEEP_MS = 30 * 86400_000, CACHE = "haegum-app";
const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("haegum-offline", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("body", { keyPath: "path" }); r.result.createObjectStore("kept", { keyPath: "id" }); r.result.createObjectStore("meta"); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await open();
  try { return await new Promise<T>((ok, no) => { const r = fn(d.transaction(store, mode).objectStore(store)); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); } finally { d.close(); }
}
let state: { kept: Kept[]; away: boolean } = { kept: [], away: false };
const subs = new Set<() => void>();
const put = (p: Partial<typeof state>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useOffline = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state);
const reload = async () => put({ kept: (await run<Kept[]>("kept", "readonly", (s) => s.getAll())).sort((a, b) => b.saved_at - a.saved_at) });

/** 서버에 닿지 않을 때 이 기기에 둔 것을 찾는다 */
export async function kept(path: string): Promise<Blob | null> {
  try {
    const seen = await run<number | undefined>("meta", "readonly", (s) => s.get("seen"));
    if (!seen || Date.now() - seen > KEEP_MS) return null;
    const r = await run<Row | undefined>("body", "readonly", (s) => s.get(path));
    if (r) put({ away: true });
    return r?.body ?? null;
  } catch { return null; }
}
export const backOnline = () => { if (state.away) put({ away: false }); };

/** 접속할 때마다 주인을 확인하고 유효 기간을 늘린다 */
export async function readyOffline(user: string | undefined) {
  if (!user || state.away) { await reload().catch(() => {}); return; }
  try {
    const old = await run<string | undefined>("meta", "readonly", (s) => s.get("user"));
    if (old && old !== user) await wipeOffline();
    await run("meta", "readwrite", (s) => s.put(user, "user")); await run("meta", "readwrite", (s) => s.put(Date.now(), "seen"));
    await reload();
    if (state.kept.length) await navigator.serviceWorker?.register("/sw.js");
  } catch { /* 저장소를 못 쓰는 브라우저 */ }
}

const base = ["/auth/me", "/settings", "/docs?kind=prefs", "/pieces", "/dashboard"];
export async function keepScore(score: { id: string; piece_id: string; piece_title: string; title: string; version_id: string | null; files: { file_id: string }[]; format: string }, audio: string[], step: (p: number) => void) {
  if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
  const files = score.version_id ? audio : [...score.files.map((f) => f.file_id), ...audio];
  const paths = [...base, `/scores/${score.id}`, `/pieces/${score.piece_id}`, `/scores/${score.id}/annotations`, `/scores/${score.id}/ink`, ...(score.version_id ? [`/versions/${score.version_id}/xml`, `/versions/${score.version_id}/info`] : []), ...files.map((f) => `/files/${f}/content`)];
  let bytes = 0;
  const rows: Row[] = [];
  for (const [i, path] of paths.entries()) {
    const res = await fetch(`/api/v1${path}`);
    if (!res.ok) throw new Error("악보를 이 기기로 받지 못했습니다.");
    const body = await res.blob();
    bytes += body.size; rows.push({ path, body, type: body.type });
    step(((i + 1) / paths.length) * 0.4);
  }
  await navigator.serviceWorker?.register("/sw.js");
  const list = await fetch("/offline.json"); if (!list.ok) throw new Error("앱 화면 목록을 받지 못했습니다. 다시 눌러 보세요.");
  const app = (await list.json()) as string[], c = await caches.open(CACHE), old = await c.keys();
  for (const r of old) { const p = new URL(r.url).pathname; if (p !== "/" && !app.includes(p)) await c.delete(r); } // 지난 배포의 화면은 치운다
  for (const [i, p] of ["/", ...app].entries()) { if (p === "/" || !(await c.match(p))) await c.add(p); step(0.4 + ((i + 1) / (app.length + 1)) * 0.6); }
  for (const r of rows) await run("body", "readwrite", (s) => s.put(r));
  await run("kept", "readwrite", (s) => s.put({ id: score.id, title: score.piece_title === score.title ? score.title : `${score.piece_title} · ${score.title}`, paths: paths.slice(base.length), bytes, saved_at: Date.now() } satisfies Kept));
  await reload();
}
export async function dropScore(id: string) {
  const k = state.kept.find((x) => x.id === id);
  if (!k) return;
  const still = new Set(state.kept.filter((x) => x.id !== id).flatMap((x) => x.paths));
  for (const p of k.paths) if (!still.has(p)) await run("body", "readwrite", (s) => s.delete(p));
  await run("kept", "readwrite", (s) => s.delete(id));
  await reload();
  if (!state.kept.length) await caches.delete(CACHE).catch(() => false);
}
export async function wipeOffline() {
  try {
    for (const s of ["body", "kept", "meta"]) await run(s, "readwrite", (x) => x.clear());
    await caches.delete(CACHE);
    for (const r of (await navigator.serviceWorker?.getRegistrations()) ?? []) await r.unregister();
    put({ kept: [], away: false });
  } catch { /* 저장한 것이 없음 */ }
}
