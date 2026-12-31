import { useSyncExternalStore } from "react";

/** 휴대전화 화면으로 볼 크기. styles.css 의 phone 변형과 같은 조건이다. 가로로 눕힌 휴대전화도 넣는다 */
const mq = matchMedia("(max-width: 640px), (orientation: landscape) and (max-height: 500px)");
export const isPhone = () => mq.matches;
export const usePhone = () => useSyncExternalStore((f) => { mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, isPhone);
