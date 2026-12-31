import { useCallback, useEffect, useRef, useState } from "react";
import { backOnline, kept } from "./offline";
import type { Me, Progress } from "./types";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly body: unknown) {
    super(message);
  }
}

let csrf = "";
export const setCsrf = (v: string) => { csrf = v; };
export const csrfToken = () => csrf;

/** 세션이 끝났을 때 앱 전체를 비우도록 알린다 */
export const sessionLost = new EventTarget();

export async function errorOf(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => null);
  const e = (body as { error?: { code: string; message: string } } | null)?.error;
  const err = new ApiError(res.status, e?.code ?? "http", e?.message ?? "서버가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.", body);
  if (res.status === 401 || err.code === "not_owner") sessionLost.dispatchEvent(new Event("lost"));
  return err;
}

export async function api<T>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  const write = method !== "GET";
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      ...init,
      headers: write ? { "content-type": "application/json", "x-csrf-token": csrf } : {},
      body: write ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    const own = write ? null : await kept(path);
    if (own) return JSON.parse(await own.text()) as T;
    throw new ApiError(0, "network", "서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.", null);
  }
  if (!res.ok) throw await errorOf(res);
  if (!write) backOnline();
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const get = <T,>(path: string, signal?: AbortSignal) => api<T>("GET", path, undefined, { signal });

/** 악보 본문이나 파일을 받는다. 끊긴 곳에서는 이 기기에 둔 것을 쓴다 */
export async function getBlob(path: string): Promise<Blob> {
  let res: Response;
  try { res = await fetch(`/api/v1${path}`); } catch { const own = await kept(path); if (own) return own; throw new ApiError(0, "network", "서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.", null); }
  if (!res.ok) throw await errorOf(res);
  return res.blob();
}
export const getText = async (path: string) => (await getBlob(path)).text();

export async function loadMe(): Promise<Me> {
  const me = await get<Me>("/auth/me");
  setCsrf(me.csrf_token);
  return me;
}

export interface Loaded<T> { data: T | undefined; error: string; reload: () => void; set: (v: T) => void }

/** 화면을 열 때 한 번 읽는다. path 가 null 이면 읽지 않는다 */
export function useGet<T>(path: string | null): Loaded<T> {
  const [state, setState] = useState<{ path: string | null; data?: T; error: string }>({ path, error: "" });
  const [n, setN] = useState(0);
  const current = useRef(path);
  current.current = path;
  useEffect(() => {
    if (!path) return;
    const ac = new AbortController();
    get<T>(path, ac.signal).then(
      (data) => setState({ path, data, error: "" }),
      (e: Error) => { if (e.name !== "AbortError") setState((s) => ({ path, data: s.path === path ? s.data : undefined, error: e.message })); },
    );
    return () => ac.abort();
  }, [path, n]);
  const fresh = state.path === path;
  return {
    data: fresh ? state.data : undefined,
    error: fresh ? state.error : "",
    reload: useCallback(() => setN((v) => v + 1), []),
    set: useCallback((data: T) => setState({ path: current.current, data, error: "" }), []),
  };
}

export type ProgressPatch = { complete?: boolean; favorite?: boolean };

/** 목록에서 완료나 즐겨찾기만 바꾼다. 다른 기기와 겹치면 최신 버전으로 한 번 더 저장한다 */
export async function patchProgress(lessonId: string, version: number, patch: ProgressPatch): Promise<Progress> {
  const send = (base: number) => api<Progress>("PUT", `/lessons/${lessonId}/progress`, { request_id: uuid(), base_version: base, ...patch });
  try {
    return await send(version);
  } catch (e) {
    const current = e instanceof ApiError && e.code === "version_conflict" ? (e.body as { current: Progress }).current : null;
    if (!current) throw e;
    return send(current.version);
  }
}

/** crypto.randomUUID 는 https 와 localhost 에서만 있다. 같은 조건에서만 이 앱이 열린다 */
export const uuid = () => crypto.randomUUID();
