import { createContext, lazy, Suspense, use, useEffect, useState } from "react";
import { BrowserRouter, NavLink, Outlet, Route, Routes } from "react-router";
import { api, get, loadMe, sessionLost } from "./lib/api";
import type { Me, Settings } from "./lib/types";
import { Failed, Loading, Page } from "./components/ui";
import { Home } from "./pages/home";
import { Lessons } from "./pages/lessons";
import { My } from "./pages/my";
import { SettingsPage } from "./pages/settings";

// PDF.js 는 크기가 커서 학습 화면과 악보실을 열 때만 받는다
const Learn = lazy(() => import("./pages/learn"));
const Scores = lazy(() => import("./pages/scores").then((m) => ({ default: m.ScoreList })));
const ScoreView = lazy(() => import("./pages/scores").then((m) => ({ default: m.ScorePage })));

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
    Promise.all([loadMe(), get<Settings>("/settings")]).then(([me, settings]) => setBoot({ me, settings }), (e: Error) => setError(e.message));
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
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            <Route path="/lessons" element={<Lessons />} />
            <Route path="/scores" element={<Scores />} />
            <Route path="/scores/:id" element={<ScoreView />} />
            <Route path="/my" element={<My />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Page title="찾을 수 없는 화면입니다"><NavLink className="btn" to="/">홈으로</NavLink></Page>} />
          </Route>
        </Routes>
        </Suspense>
      </BrowserRouter>
    </Ctx>
  );
}

const menu = [["/", "홈"], ["/lessons", "강의"], ["/scores", "악보실"], ["/my", "내 학습"], ["/settings", "설정"]];

function Shell() {
  const { logout } = useSession();
  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line bg-white">
        <div className="mx-auto flex h-[52px] max-w-[1080px] items-center gap-1 px-2 sm:gap-3 sm:px-6">
          <NavLink to="/" aria-label="누니 뮤직 홈" className="flex-none p-1.5"><img src="/favicon.svg" alt="" width="28" height="28" /></NavLink>
          <nav className="flex min-w-0 flex-1 overflow-x-auto">
            {menu.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === "/"} className="flex h-[52px] flex-none items-center px-2 font-semibold whitespace-nowrap text-muted hover:text-ink aria-[current=page]:text-blue-dark sm:px-3">{label}</NavLink>
            ))}
          </nav>
          <button className="hidden flex-none px-2 text-sm font-semibold text-muted hover:text-ink sm:block" onClick={logout}>로그아웃</button>
        </div>
      </header>
      <Outlet />
    </>
  );
}
