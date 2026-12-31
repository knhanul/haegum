import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { get } from "../lib/api";
import { setLook, useLook } from "../lib/look";
import { useRemote } from "../lib/link";
import { usePhone } from "../lib/phone";
import { useSpot } from "../lib/spot";
import { Icon } from "./ui";

const menu = [
  ["", [["/", "이어하기", "home"]]],
  ["악보", [["/scores", "악보실", "score"], ["/import", "악보 등록", "import"], ["/dictionary", "운지 사전", "dict"], ["/setlists", "공연 순서", "list2"]]],
  ["연습", [["/basics", "기초연습", "basics"], ["/drills", "문제 풀기", "drill"], ["/record", "녹음", "rec"], ["/journal", "연습일지", "journal"]]],
  ["배우기", [["/lessons", "강의실", "lesson"]]],
] as const;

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
function DeskShell() {
  const small = useSlim(), look = useLook(), narrow = look.narrow || small, { pathname } = useLocation(), eng = useEngine(), rem = useRemote(), nav = narrow ? "narrow" : "wide";
  const on = (to: string) => (to === "/" ? pathname === "/" : pathname.startsWith(to) || (to === "/scores" && /^\/(pieces|arrange|compare)/.test(pathname)) || (to === "/lessons" && pathname.startsWith("/videos")) || (to === "/record" && pathname.startsWith("/recordings")) || (to === "/journal" && pathname === "/my"));
  return (
    <div className="app" data-nav={nav}>
      <nav className="nav" data-nav={nav} aria-label="메뉴">
        <div className="nav-head"><img src="/favicon.svg" alt="" width="24" height="24" /><span className="word">누니 뮤직</span></div>
        {menu.map(([h, items]) => <div key={h}>{h && <h2>{h}</h2>}{items.map(([to, name, icon]) => <Link key={to} to={to} title={narrow ? name : undefined} aria-label={name} aria-current={on(to) ? "page" : undefined}><Icon name={icon} size={18} /><span className="word">{name}</span></Link>)}</div>)}
        <div className="nav-foot">
          {eng && (eng.queued + eng.running > 0 || !eng.online) && <p className="word mb-1 rounded-lg bg-tint px-2 py-1.5 text-xs text-muted" role="status">{eng.queued + eng.running > 0 ? `변환 ${eng.queued + eng.running}건 남음${eng.online ? "" : ", 변환기 쉬는 중"}` : "변환기가 꺼져 있습니다"}</p>}
          <NavLink to="/link" title="휴대폰 연결" aria-label="휴대폰 연결"><Icon name="link" size={18} /><span className="word">{rem.state === "on" && rem.phones ? `휴대폰 ${rem.phones}대 연결됨` : "휴대폰 연결"}</span></NavLink>
          <NavLink to="/settings" title="설정" aria-label="설정"><Icon name="gear" size={18} /><span className="word">설정</span></NavLink>
          {!small && <button className="nav-act text-muted" aria-label={narrow ? "메뉴 넓히기" : "메뉴 좁히기"} title={narrow ? "메뉴 넓히기" : "메뉴 좁히기"} onClick={() => setLook({ narrow: !narrow })}><Icon name="side" size={18} /><span className="word">메뉴 좁히기</span></button>}
        </div>
      </nav>
      <Outlet />
    </div>
  );
}

/** 휴대전화 아래쪽 메뉴. 곡이나 녹음처럼 안으로 들어간 화면에서도 어디에 있는지 보인다 */
const bottom = [["/", "홈", "home", /^\/$/], ["/scores", "악보", "score", /^\/(scores|pieces|import|arrange|compare)/], ["/basics", "연습", "basics", /^\/(basics|drills)/], ["/record", "녹음", "rec", /^\/record/], ["/more", "더보기", "tools", /^\/(more|journal|my|lessons|videos|dictionary|setlists|link|remote|settings|offline)/]] as const;
function PhoneShell() {
  useSpot();
  const { pathname } = useLocation();
  return <><Outlet /><nav className="tabbar" aria-label="메뉴">{bottom.map(([to, label, icon, at]) => <Link key={to} to={to} aria-current={at.test(pathname) ? "page" : undefined}><Icon name={icon} size={24} />{label}</Link>)}</nav></>;
}
