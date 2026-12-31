import { useSyncExternalStore } from "react";
import { getLook, onLook } from "./look";

/** 휴대전화 화면으로 볼 크기. styles.css 의 phone 변형과 같은 조건이다. 가로로 눕힌 휴대전화도 넣는다 */
const mq = matchMedia("(max-width: 640px), (orientation: landscape) and (max-height: 500px)");
const pad = matchMedia("(pointer: coarse) and (min-width: 641px) and (min-height: 501px)");
export const isPhone = () => mq.matches;
export const usePhone = () => useSyncExternalStore((f) => { mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, isPhone);
/** 태블릿 보면대가 어울리는 기기. 사용자가 화면 틀을 고정했으면 그것을 따른다 */
export const isTablet = () => { const f = getLook().frame; return f === "tablet" || (f === "auto" && pad.matches); };
export const useTablet = () => useSyncExternalStore((f) => { pad.addEventListener("change", f); const off = onLook(f); return () => { pad.removeEventListener("change", f); off(); }; }, isTablet);
