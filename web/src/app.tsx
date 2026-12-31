import { createContext, lazy, Suspense, use, useEffect, useLayoutEffect, useState } from "react";
import { BrowserRouter, Link, NavLink, Outlet, Route, Routes, useLocation, useNavigationType } from "react-router";
import { api, get, loadMe, sessionLost } from "./lib/api";
import type { Me, Settings } from "./lib/types";
import { Failed, Icon, Loading, Page } from "./components/ui";
import { Home } from "./pages/home";
import { Lessons } from "./pages/lessons";
import { Journal } from "./pages/journal";
import { Library } from "./pages/library";
import { RoutineBand } from "./components/routine-band";
import { loadPrefs } from "./lib/prefs";
import { usePhone } from "./lib/phone";
import { flushLogs } from "./practice/log";

// PDF.js, 악보 그리기, 피아노 음원은 크기가 커서 쓰는 화면을 열 때만 받는다
const Learn = lazy(() => import("./pages/learn"));
const ScoreView = lazy(() => import("./pages/scores").then((m) => ({ default: m.ScorePage })));
const Practice = lazy(() => import("./pages/practice"));
const PracticeJeonggan = lazy(() => import("./pages/practice").then((m) => ({ default: () => <m.default jeonggan /> })));
const Jeonggan = lazy(() => import("./pages/jeonggan-edit"));
const Edit = lazy(() => import("./pages/edit"));
const Convert = lazy(() => import("./pages/convert"));
const PieceView = lazy(() => import("./pages/piece").then((m) => ({ default: m.PiecePage })));
const Upload = lazy(() => import("./pages/upload").then((m) => ({ default: m.UploadPage })));
const Follow = lazy(() => import("./pages/follow"));
const Videos = lazy(() => import("./pages/videos").then((m) => ({ default: m.VideosPage })));
const Basics = lazy(() => import("./pages/basics"));
const RecordingView = lazy(() => import("./pages/recording"));
const SettingsView = lazy(() => import("./pages/settings").then((m) => ({ default: m.SettingsPage })));

interface Session { me: Me; settings: Settings; saveSettings: (s: Partial<Settings>) => void; logout: () => void }
const Ctx = createContext<Session | null>(null);
export const useSession = () => use(Ctx)!;

export function App() {
  const [boot, setBoot] = useState<{ me: Me; settings: Settings } | null>(null);
  const [error, setError] = useState("");
  // ended 가 되면 모든 화면을 내려 영상과 메모를 메모리에서도 지운다
  const [ended, setEnded] = useState<"" | "lost" | "logout">("");

  const start = () => {
    setError("");
    Promise.all([loadMe(), get<Settings>("/settings")]).then(async ([me, settings]) => {
      await loadPrefs().catch(() => {}); // 개인 설정을 못 읽어도 기본값으로 쓸 수 있다
      setBoot({ me, settings });
      void flushLogs();
    }).catch((e: Error) => setError(e.message));
  };
  useEffect(start, []);
  useEffect(() => {
    const lost = () => setEnded((v) => v || "lost");
    // 뒤로 가기로 되살아난 화면은 로그인 상태가 옛것일 수 있다
    const shown = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    sessionLost.addEventListener("lost", lost);
    addEventListener("pageshow", shown);
    return () => { sessionLost.removeEventListener("lost", lost); removeEventListener("pageshow", shown); };
  }, []);

  useEffect(() => {
    if (ended !== "logout") return;
    // 학습 화면이 내려가며 보낸 마지막 기록이 먼저 도착하게 잠깐 기다린다
    const t = setTimeout(() => {
      api<{ redirect: string }>("POST", "/auth/logout").then((r) => location.replace(r.redirect), () => location.replace("/login"));
    }, 400);
    return () => clearTimeout(t);
  }, [ended]);

  if (ended === "logout") return <main className="p-6"><Loading what="로그아웃하는 중입니다" /></main>;
  if (ended === "lost") {
    return (
      <main className="mx-auto max-w-md p-6 pt-24">
        <h1 className="text-2xl">로그인이 끝났습니다</h1>
        <p className="mt-2 text-muted">마지막으로 저장한 위치에서 이어 볼 수 있습니다.</p>
        <a className="btn btn-primary mt-6" href={`/auth/nuni/login?next=${encodeURIComponent(location.pathname)}`}>누니 ID로 다시 로그인</a>
      </main>
    );
  }
  if (error) return <main className="p-6"><Failed message={error} retry={start} /></main>;
  if (!boot) return <main className="p-6"><Loading /></main>;

  const saveSettings = (patch: Partial<Settings>) => {
    setBoot((b) => b && { ...b, settings: { ...b.settings, ...patch } });
    api("PUT", "/settings", patch).catch(() => {}); // 배치 저장 실패는 학습을 막지 않는다
  };
  return (
    <Ctx value={{ me: boot.me, settings: boot.settings, saveSettings, logout: () => setEnded("logout") }}>
      <BrowserRouter>
        <Suspense fallback={<main className="p-6"><Loading /></main>}>
        <Routes>
          <Route path="/learn/:id" element={<Learn />} />
          <Route path="/practice/:id" element={<Practice />} />
          <Route path="/jeonggan/:id" element={<Jeonggan />} />
          <Route path="/jeonggan/:id/practice" element={<PracticeJeonggan />} />
          <Route path="/follow/:lessonId/:linkId" element={<Follow />} />
          <Route path="/edit/:id" element={<Edit />} />
          <Route path="/convert/:id" element={<Convert />} />
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            <Route path="/lessons" element={<Lessons />} />
            <Route path="/videos" element={<Videos />} />
            <Route path="/scores" element={<Library />} />
            <Route path="/basics" element={<Basics />} />
            <Route path="/scores/new" element={<Upload />} />
            <Route path="/pieces/:id" element={<PieceView />} />
            <Route path="/recordings/:id" element={<RecordingView />} />
            <Route path="/journal" element={<Journal />} />
            <Route path="/scores/:id" element={<ScoreView />} />
            <Route path="/my" element={<Journal first="progress" />} />
            <Route path="/settings" element={<SettingsView />} />
            <Route path="*" element={<Page title="찾을 수 없는 화면입니다"><NavLink className="btn" to="/">홈으로</NavLink></Page>} />
          </Route>
        </Routes>
        </Suspense>
        <RoutineBand />
      </BrowserRouter>
    </Ctx>
  );
}

const menu = [["/", "홈"], ["/basics", "기초연습"], ["/scores", "악보실"], ["/lessons", "강의실"], ["/journal", "연습일지"]];

/** 휴대전화 아래쪽 메뉴. 곡이나 녹음처럼 안으로 들어간 화면에서도 어디에 있는지 보인다 */
const bottom = [["/", "홈", "home", /^\/$/], ["/basics", "기초연습", "basics", /^\/basics/], ["/scores", "악보실", "score", /^\/(scores|pieces)/], ["/lessons", "강의실", "lesson", /^\/(lessons|videos)/], ["/journal", "일지", "journal", /^\/(journal|my|recordings)/]] as const;
function TabBar() {
  const { pathname } = useLocation();
  return (
    <nav className="tabbar" aria-label="메뉴">
      {bottom.map(([to, label, icon, at]) => <Link key={to} to={to} aria-current={at.test(pathname) ? "page" : undefined}><Icon name={icon} size={24} />{label}</Link>)}
    </nav>
  );
}

const spots = new Map<string, number>();
/** 새 화면은 맨 위부터, 뒤로 가면 보던 자리부터 보인다. 목록은 늦게 오므로 길어질 때까지 잠깐 기다린다 */
function useSpot() {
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
function PhoneShell() {
  useSpot();
  return <><Outlet /><TabBar /></>;
}

function Shell() {
  if (usePhone()) return <PhoneShell />;
  return (
    <>
      <header className="sticky top-[var(--band,0px)] z-20 border-b border-line bg-white">
        <div className="mx-auto flex h-[52px] max-w-[1080px] items-center gap-1 px-2 sm:gap-3 sm:px-6">
          <NavLink to="/" aria-label="누니 뮤직 홈" className="hidden flex-none p-1.5 sm:block"><img src="/favicon.svg" alt="" width="28" height="28" /></NavLink>
          <nav className="flex min-w-0 flex-1 overflow-x-auto">
            {menu.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === "/"} className="flex h-[52px] flex-none items-center px-2 text-[15px] font-semibold whitespace-nowrap sm:text-base text-muted hover:text-ink aria-[current=page]:text-blue-dark sm:px-3">{label}</NavLink>
            ))}
          </nav>
          <NavLink to="/settings" aria-label="설정" title="설정" className="iconbtn flex-none text-muted aria-[current=page]:text-blue-dark"><Icon name="gear" /></NavLink>
        </div>
      </header>
      <Outlet />
    </>
  );
}
