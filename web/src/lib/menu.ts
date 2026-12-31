import type { GlyphName } from "../components/glyph";

/**
 * 메뉴의 뼈대. 악기와 상관없이 쓰는 일은 common 에, 한 악기를 배우는 일은 그 악기 아래에 둔다.
 * 악기를 더하려면 instruments 에 한 덩어리를 더하면 된다. PC 의 왼쪽 메뉴, 휴대전화의 악기 화면, 홈의 바로 가기가 함께 바뀐다.
 * strings 는 구분선에 그릴 줄 수다. 줄이 없는 악기는 0 으로 둔다.
 */
export interface Entry { to: string; name: string; short?: string; glyph: GlyphName; tip: string; at: RegExp } // at: 이 메뉴에 들어 있는 주소
export interface Instrument { id: string; name: string; strings: number; glyph: GlyphName; items: Entry[] }
export const common: Entry[] = [
  { to: "/", name: "이어하기", glyph: "segno", tip: "마지막으로 하던 곡과 강의", at: /^\/$/ },
  { to: "/scores", name: "악보실", glyph: "clef", tip: "내 악보와 교재 곡", at: /^\/(scores|pieces|import|setlists|convert|capture)(\/|$)/ },
  { to: "/arrange", name: "편곡", glyph: "bass", tip: "다른 악기용 악보로 바꾸기", at: /^\/(arrange|compare)(\/|$)/ },
  { to: "/record", name: "녹음", glyph: "wave", tip: "연주를 남기고 비교하기", at: /^\/record/ },
  { to: "/journal", name: "연습일지", glyph: "repeat", tip: "연습한 시간과 메모", at: /^\/(journal|my)$/ },
  { to: "/tune", name: "조율·메트로놈", short: "조율", glyph: "tempo", tip: "조율, 박자, 기준음, 청음", at: /^\/tune$/ },
];
export const instruments: Instrument[] = [
  { id: "haegum", name: "해금", strings: 2, glyph: "haegum", items: [
    { to: "/lessons", name: "강의실과 교재", short: "강의실", glyph: "fermata", tip: "강의 영상과 교재를 함께 보기", at: /^\/(lessons|videos)(\/|$)/ },
    { to: "/basics", name: "기초연습", glyph: "down", tip: "운궁, 운지와 음계, 악보 읽기 문제", at: /^\/(basics|drills)$/ },
    { to: "/jangdan", name: "장단", glyph: "drum", tip: "장구 장단을 듣고 맞추기", at: /^\/jangdan$/ },
    { to: "/dictionary", name: "운지 사전", glyph: "strings", tip: "선생님과 교재의 표시를 모은 사전", at: /^\/dictionary$/ },
  ] },
];
/** 연습 도구의 옛 주소(/basics?tab=)도 새 자리로 이어진다 */
export const toolPath = (tab: string) => (tab === "jangdan" ? "/jangdan" : `${["bow", "scale"].includes(tab) ? "/basics" : "/tune"}?tab=${tab}`);
