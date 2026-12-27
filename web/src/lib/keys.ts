import { useEffect, useRef } from "react";

export type Action = "play" | "stop" | "prev" | "next" | "repeat" | "slower" | "faster" | "record" | "full" | "reveal" | "metronome";
export const actionNames: Record<Action, string> = { play: "재생, 일시정지", stop: "멈춤", prev: "이전 마디나 쪽", next: "다음 마디나 쪽", repeat: "반복 켜고 끄기", slower: "느리게", faster: "빠르게", record: "녹음", full: "전체화면", reveal: "가린 악보 잠깐 보기", metronome: "메트로놈 켜고 끄기" };
/** 블루투스 페달은 대개 PageUp, PageDown 키를 보낸다 */
export const defaultKeys: Record<Action, string> = { play: "Space", stop: "Escape", prev: "PageUp", next: "PageDown", repeat: "KeyR", slower: "Minus", faster: "Equal", record: "KeyC", full: "KeyF", reveal: "KeyH", metronome: "KeyM" };
export const keyLabel = (code: string) => ({ Space: "스페이스", Escape: "Esc", PageUp: "Page Up", PageDown: "Page Down", Minus: "-", Equal: "=", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Enter: "Enter" } as Record<string, string>)[code] ?? code.replace(/^(Key|Digit)/, "").replace("Numpad", "숫자판 ");

/** 글을 쓰는 중이거나 버튼을 누르는 중에는 단축키를 듣지 않는다 */
export const typing = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement;
  return e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !!el.closest?.("input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, dialog, [contenteditable]");
};
export function useKeys(keys: Partial<Record<Action, string>>, run: Partial<Record<Action, () => void>>) {
  const ref = useRef({ keys, run });
  ref.current = { keys, run };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (typing(e) || (e.repeat && e.code === "Space")) return;
      const el = e.target as HTMLElement;
      if ((e.code === "Space" || e.code === "Enter") && el.closest?.("button, a, summary, [role=slider]")) return;
      const map = { ...defaultKeys, ...ref.current.keys }, hit = (Object.keys(map) as Action[]).find((a) => map[a] === e.code && ref.current.run[a]);
      if (!hit) return;
      e.preventDefault();
      ref.current.run[hit]!();
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, []);
}

/** 연습하는 동안 화면이 꺼지지 않게 한다 */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null, live = true;
    const ask = () => { if (document.visibilityState === "visible") navigator.wakeLock.request("screen").then((l) => { if (live) lock = l; else void l.release(); }, () => {}); };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => { live = false; document.removeEventListener("visibilitychange", ask); void lock?.release(); };
  }, [on]);
}
