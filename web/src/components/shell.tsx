import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { get } from "../lib/api";
import { setLook, useLook } from "../lib/look";
import { useRemote } from "../lib/link";
import { common, instruments, type Entry, type Instrument } from "../lib/menu";
import { usePhone } from "../lib/phone";
import { useSpot } from "../lib/spot";
import { Glyph } from "./glyph";
import { Icon } from "./ui";

interface Engine { online: boolean; queued: number; running: number }
/** 변환 일이 남았을 때만 자주 묻는다 */
export function useEngine() {
  const [v, set] = useState<Engine | null>(null);
  useEffect(() => {
    let live = true, t: ReturnType<typeof setTimeout>;
    const ask = async () => { const e = await get<Engine>("/engine").catch(() => null); if (!live) return; if (e) set(e); t = setTimeout(() => void ask(), e && e.queued + e.running > 0 ? 4000 : 60_000); };
    void ask();
    const wake = () => { clearTimeout(t); void ask(); };
    addEventListener("haegum:jobs", wake);
    return () => { live = false; clearTimeout(t); removeEventListener("haegum:jobs", wake); };
  }, []);
  return v;
}

export function Shell() {
  if (usePhone()) return <PhoneShell />;
  return <DeskShell />;
}

const slim = matchMedia("(max-width: 1023px)");
const useSlim = () => useSyncExternalStore((f) => { slim.addEventListener("change", f); return () => slim.removeEventListener("change", f); }, () => slim.matches);
const Item = ({ e, path }: { e: Entry; path: string }) => <Link to={e.to} aria-label={e.name} title={e.tip} aria-current={e.at.test(path) ? "page" : undefined}><Glyph name={e.glyph} /><span className="word">{e.name}</span><span className="tiny">{e.short ?? e.name}</span></Link>;
/** 구분선은 그 악기의 줄이다. 해금은 두 줄, 첼로를 더하면 네 줄이 된다. 그 악기의 화면을 고르면 줄이 한 번 떤다 */
function Strings({ of, path }: { of: Instrument; path: string }) {
  const on = of.items.some((e) => e.at.test(path)), first = useRef(path), moved = first.current !== path;
  return <h2><span>{of.name}</span><i key={path} className={`strings ${on && moved ? "pluck" : ""}`} aria-hidden="true">{Array.from({ length: of.strings || 1 }, (_, i) => <b key={i} />)}</i></h2>;
}
function DeskShell() {
  const small = useSlim(), look = useLook(), narrow = look.narrow || small, { pathname } = useLocation(), eng = useEngine(), rem = useRemote(), nav = narrow ? "narrow" : "wide";
  return (
    <div className="app" data-nav={nav}>
      <nav className="nav" data-nav={nav} aria-label="메뉴">
        <div className="nav-head"><i className="staff" aria-hidden="true"><b /><b /><b /><b /><b /></i><Glyph name="clef" size={50} /><span className="word">누니 뮤직</span></div>
        <div>{common.map((e) => <Item key={e.to} e={e} path={pathname} />)}</div>
        {instruments.map((m) => <div key={m.id}><Strings of={m} path={pathname} />{m.items.map((e) => <Item key={e.to} e={e} path={pathname} />)}</div>)}
        <div className="nav-foot">
          {eng && (eng.queued + eng.running > 0 || !eng.online) && <p className="word nav-note" role="status">{eng.queued + eng.running > 0 ? `변환 ${eng.queued + eng.running}건 남음${eng.online ? "" : ", 변환기 쉬는 중"}` : "변환기가 꺼져 있습니다"}</p>}
          <NavLink to="/link" title="휴대폰 연결" aria-label="휴대폰 연결"><Icon name="link" size={18} /><span className="word">{rem.state === "on" && rem.phones ? `휴대폰 ${rem.phones}대 연결됨` : "휴대폰 연결"}</span></NavLink>
          <NavLink to="/settings" title="설정" aria-label="설정"><Icon name="gear" size={18} /><span className="word">설정</span></NavLink>
          {!small && <button className="nav-act" aria-label={narrow ? "메뉴 넓히기" : "메뉴 좁히기"} title={narrow ? "메뉴 넓히기" : "메뉴 좁히기"} onClick={() => setLook({ narrow: !narrow })}><Icon name="side" size={18} /><span className="word">메뉴 좁히기</span></button>}
        </div>
      </nav>
      <Outlet />
    </div>
  );
}

/** 휴대전화 아래쪽 메뉴. 악기가 하나면 그 이름을, 여럿이면 악기를 고르는 화면을 연다 */
const mine = instruments.length === 1 ? instruments[0] : null;
const bottom = [
  { to: "/", name: "홈", glyph: "segno", on: (p: string) => p === "/" },
  { to: "/scores", name: "악보", glyph: "clef", on: (p: string) => [common[1], common[2]].some((e) => e.at.test(p)) },
  { to: "/record", name: "녹음", glyph: "wave", on: (p: string) => common[3].at.test(p) },
  { to: "/instrument", name: mine?.name ?? "악기", glyph: mine?.glyph ?? "strings", on: (p: string) => p.startsWith("/instrument") || instruments.some((m) => m.items.some((e) => e.at.test(p))) },
  { to: "/more", name: "더보기", glyph: "", on: (p: string) => /^\/(more|journal|my|tune|link|remote|settings|offline)/.test(p) },
] as const;
function PhoneShell() {
  useSpot();
  const { pathname } = useLocation();
  if (/^\/(arrange|pieces)\/./.test(pathname)) return <Outlet />; // 악보와 재생 단추가 화면을 모두 쓴다
  return <><Outlet /><nav className="tabbar" aria-label="메뉴">{bottom.map((t) => <Link key={t.to} to={t.to} aria-current={t.on(pathname) ? "page" : undefined}>{t.glyph ? <Glyph name={t.glyph} size={23} /> : <Icon name="tools" size={23} />}{t.name}</Link>)}</nav></>;
}
