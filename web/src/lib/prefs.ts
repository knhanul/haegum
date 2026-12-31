import { useSyncExternalStore } from "react";
import { defaultVolumes, setVolume, type Bus } from "../audio/engine";
import { setClickKind, setTuning, type ClickKind } from "../audio/sounds";
import { defaultSetup, type Setup } from "../music/haegum";
import { api, ApiError, get } from "./api";
import type { Action } from "./keys";
import type { Doc } from "./types";

export type Show = "finger" | "string" | "bow" | "solfege" | "yul" | "position" | "beat" | "memo" | "weak" | "ornament" | "slur" | "section";
export const showNames: Record<Show, string> = { finger: "운지 번호", string: "줄", bow: "활 방향", position: "포지션", solfege: "계이름", yul: "율명", beat: "박 번호", memo: "메모", weak: "취약 구간", ornament: "시김새", slur: "한 활", section: "구간 이름" };
export interface Preset { name: string; show: Show[]; hide?: boolean }
export const presets: Record<string, Preset> = {
  first: { name: "입문", show: ["finger", "string", "bow", "solfege", "beat", "memo", "weak", "ornament", "slur", "section", "position"] },
  basic: { name: "초급", show: ["finger", "string", "bow", "memo", "weak", "ornament", "slur", "section"] },
  middle: { name: "중급", show: ["finger", "memo", "weak", "ornament", "section"] },
  plain: { name: "기본 악보", show: [] },
  memory: { name: "암보", show: [], hide: true },
};
export interface Prefs {
  a4: number; hwang: number; tolerance: number; hold: number; vibrato: number; volumes: Record<Bus, number>; click: ClickKind; keys: Partial<Record<Action, string>>;
  setup: Setup; preset: string; show: Show[]; zoom: number; follow: boolean; weakScale: Record<number, number>; octave: number; solo?: boolean; tones?: boolean; lyrics?: boolean; fixedDo?: boolean; profiles?: Record<string, object>; grade?: string; pane?: "" | "finger" | "info"; easy?: object; songs?: Record<string, string>; drills?: Record<string, { right: number; wrong: number; miss: Record<string, number> }>; routine?: { id: string; day: string; done: number[] };
}
export const defaults: Prefs = {
  a4: 440, hwang: 63, tolerance: 10, hold: 1.5, vibrato: 45, volumes: defaultVolumes, click: "click", keys: {}, setup: defaultSetup, preset: "basic", show: presets.basic.show, zoom: 1, follow: true, weakScale: {}, octave: 4,
};

let value: Prefs = defaults, doc: Doc<Partial<Prefs>> | null = null, dirty: Partial<Prefs> = {}, timer: ReturnType<typeof setTimeout> | undefined, saving = false;
const subs = new Set<() => void>();
function apply(p: Partial<Prefs>) {
  value = { ...value, ...p };
  for (const [b, v] of Object.entries(value.volumes)) setVolume(b as Bus, v);
  setTuning(value.a4);
  setClickKind(value.click);
  subs.forEach((f) => f());
}
export async function loadPrefs() {
  const list = await get<Doc<Partial<Prefs>>[]>("/docs?kind=prefs");
  doc = list.find((d) => d.name === "main") ?? (await api<Doc<Partial<Prefs>>>("POST", "/docs", { kind: "prefs", name: "main", data: {} }));
  apply({ ...defaults, ...doc.data, volumes: { ...defaultVolumes, ...doc.data.volumes } });
}
async function flush() {
  if (saving || !doc || !Object.keys(dirty).length) return;
  saving = true;
  const patch = dirty;
  dirty = {};
  const send = () => api<Doc<Partial<Prefs>>>("PUT", `/docs/${doc!.id}`, { kind: "prefs", data: { ...doc!.data, ...patch }, base_version: doc!.version }, { keepalive: true });
  try {
    try { doc = await send(); }
    catch (e) {
      if (!(e instanceof ApiError) || e.code !== "version_conflict") throw e;
      doc = (e.body as { current: Doc<Partial<Prefs>> }).current; // 다른 기기가 바꾼 것 위에 내가 바꾼 것만 얹는다
      doc = await send();
    }
  } catch { dirty = { ...patch, ...dirty }; timer = setTimeout(() => void flush(), 15_000); }
  saving = false;
  if (Object.keys(dirty).length) { clearTimeout(timer); timer = setTimeout(() => void flush(), 1500); }
}
export function setPrefs(p: Partial<Prefs>) {
  dirty = { ...dirty, ...p };
  apply(p);
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), 800);
}
addEventListener("pagehide", () => void flush());
export const prefs = () => value;
export const usePrefs = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => value);

/** 소리 지연은 기기마다 다르므로 이 기기에만 둔다 */
export const latency = { get: () => Number(localStorage.getItem("haegum.latency") ?? NaN), set: (v: number | null) => { if (v === null) localStorage.removeItem("haegum.latency"); else localStorage.setItem("haegum.latency", String(v)); } };
