import { useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router";

const spots = new Map<string, number>();
/** 새 화면은 맨 위부터, 뒤로 가면 보던 자리부터 보인다. 목록은 늦게 오므로 길어질 때까지 잠깐 기다린다 */
export function useSpot() {
  const { key, pathname } = useLocation(), type = useNavigationType();
  useLayoutEffect(() => {
    const to = type === "POP" ? spots.get(key) ?? 0 : 0, end = performance.now() + 2000;
    let id = 0, busy = false;
    const f = () => { scrollTo(0, to); busy = Math.abs(scrollY - to) > 2 && performance.now() < end; if (busy) id = requestAnimationFrame(f); };
    if (type !== "REPLACE") f();
    const keep = () => { if (!busy) spots.set(key, scrollY); }, touch = () => { cancelAnimationFrame(id); busy = false; }; // 되돌리는 동안의 짧은 화면은 기억하지 않는다
    addEventListener("scrollend", keep); addEventListener("touchstart", touch, { passive: true });
    return () => { cancelAnimationFrame(id); removeEventListener("scrollend", keep); removeEventListener("touchstart", touch); };
  }, [key, pathname]);
}
