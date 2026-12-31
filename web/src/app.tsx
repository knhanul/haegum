import { createContext, lazy, Suspense, use, useEffect, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router";
import { api, get, loadMe, sessionLost } from "./lib/api";
import type { Me, Settings } from "./lib/types";
import { Failed, Loading, Page } from "./components/ui";
import { Shell } from "./components/shell";
import { setTakeOwner } from "./audio/recorder";
import { remote } from "./lib/link";
import { wipeOffline, readyOffline } from "./lib/offline";
import { Home } from "./pages/home";
import { Lessons } from "./pages/lessons";
import { Journal } from "./pages/journal";
import { Library } from "./pages/library";
import { RoutineBand } from "./components/routine-band";
import { loadPrefs } from "./lib/prefs";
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
const Import = lazy(() => import("./pages/import"));
const Dictionary = lazy(() => import("./pages/dictionary"));
const Arrange = lazy(() => import("./pages/arrange"));
const Song = lazy(() => import("./pages/song"));
const ArrangeHome = lazy(() => import("./pages/arrange-home"));
const InstrumentView = lazy(() => import("./pages/instrument"));
const Stand = lazy(() => import("./pages/stand"));
const Setlists = lazy(() => import("./pages/setlists"));
const LinkView = lazy(() => import("./pages/link"));
const RemoteView = lazy(() => import("./pages/link").then((m) => ({ default: m.RemotePage })));
const Capture = lazy(() => import("./pages/capture"));
const Record = lazy(() => import("./pages/record"));
const Drills = lazy(() => import("./pages/drills"));
const More = lazy(() => import("./pages/more"));
const Offline = lazy(() => import("./pages/more").then((m) => ({ default: m.OfflinePage })));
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
      void remote.resume();
      void readyOffline(me.user_key);
      setTakeOwner(me.user_key ?? "");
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
    void wipeOffline(); // 로그아웃한 기기에는 저장한 악보도 남기지 않는다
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
          <Route path="/song/:id" element={<Song />} />
          <Route path="/jeonggan/:id" element={<Jeonggan />} />
          <Route path="/jeonggan/:id/practice" element={<PracticeJeonggan />} />
          <Route path="/follow/:lessonId/:linkId" element={<Follow />} />
          <Route path="/edit/:id" element={<Edit />} />
          <Route path="/stand/:id" element={<Stand />} />
          <Route path="/remote" element={<RemoteView />} />
          <Route element={<Shell />}>
            <Route path="/convert/:id" element={<Convert />} />
            <Route path="/import" element={<Import />} />
            <Route path="/dictionary" element={<Dictionary />} />
            <Route path="/arrange" element={<ArrangeHome />} />
            <Route path="/instrument" element={<InstrumentView />} />
            <Route path="/arrange/:id" element={<Arrange />} />
            <Route path="/arrange/:id/again" element={<Arrange again />} />
            <Route path="/setlists" element={<Setlists />} />
            <Route path="/link" element={<LinkView />} />
            <Route path="/capture" element={<Capture />} />
            <Route path="/record" element={<Record />} />
            <Route path="/drills" element={<Drills />} />
            <Route path="/more" element={<More />} />
            <Route path="/offline" element={<Offline />} />
            <Route path="/home" element={<Navigate to="/" replace />} />
            <Route index element={<Home />} />
            <Route path="/lessons" element={<Lessons />} />
            <Route path="/videos" element={<Videos />} />
            <Route path="/scores" element={<Library />} />
            <Route path="/basics" element={<Basics group="basics" />} />
            <Route path="/tune" element={<Basics group="tune" />} />
            <Route path="/jangdan" element={<Basics group="jangdan" />} />
            <Route path="/scores/new" element={<Upload />} />
            <Route path="/pieces/:id" element={<PieceView />} />
            <Route path="/recordings/:id" element={<RecordingView />} />
            <Route path="/journal" element={<Journal />} />
            <Route path="/scores/:id" element={<ScoreView />} />
            <Route path="/my" element={<Journal first="progress" />} />
            <Route path="/settings" element={<SettingsView />} />
            <Route path="*" element={<Page title="찾을 수 없는 화면입니다"><Link className="btn" to="/">홈으로</Link></Page>} />
          </Route>
        </Routes>
        </Suspense>
        <RoutineBand />
      </BrowserRouter>
    </Ctx>
  );
}
