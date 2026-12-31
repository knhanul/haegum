import { useSyncExternalStore } from "react";

/** 화면 밝기와 화면 틀은 기기마다 다르게 둔다 */
export type Theme = "auto" | "light" | "dark";
export type Frame = "auto" | "pc" | "phone" | "tablet";
const dark = matchMedia("(prefers-color-scheme: dark)"), subs = new Set<() => void>();
const read = <T extends string>(k: string, all: readonly T[]): T => { const v = localStorage.getItem(k) as T | null; return v && all.includes(v) ? v : all[0]; };
let look = { theme: read<Theme>("haegum.theme", ["auto", "light", "dark"]), frame: read<Frame>("haegum.frame", ["auto", "pc", "phone", "tablet"]), narrow: localStorage.getItem("haegum.nav") === "narrow" };
function paint() {
  const d = look.theme === "dark" || (look.theme === "auto" && dark.matches);
  document.documentElement.dataset.theme = d ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", d ? "#1a2130" : "#fbfcfc");
  // 화면 틀을 고정하면 이 기기의 화면 폭을 그 틀의 폭으로 본다. 손가락으로 쓰는 기기에서만 듣는다
  const w = look.frame === "pc" ? "1280" : look.frame === "tablet" ? "834" : look.frame === "phone" ? "400" : "device-width";
  document.querySelector('meta[name="viewport"]')?.setAttribute("content", `width=${w}, ${look.frame === "auto" ? "initial-scale=1, " : ""}viewport-fit=cover, interactive-widget=resizes-content`);
  subs.forEach((f) => f());
}
dark.addEventListener("change", paint);
paint();
export function setLook(p: Partial<typeof look>) {
  look = { ...look, ...p };
  localStorage.setItem("haegum.theme", look.theme); localStorage.setItem("haegum.frame", look.frame); localStorage.setItem("haegum.nav", look.narrow ? "narrow" : "wide");
  paint();
}
export const getLook = () => look;
export const onLook = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useLook = () => useSyncExternalStore(onLook, getLook);
