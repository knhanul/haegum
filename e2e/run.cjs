// 합성 영상·PDF 와 가짜 누니 ID 로 실제 실행 파일을 띄우고 Chromium 으로 확인한다.
// 실행: node e2e/run.cjs   (go, ffmpeg, playwright 필요. SHOTS=폴더 를 주면 화면을 저장한다)
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nuni-music-e2e-"));
const nas = path.join(tmp, "nas"), data = path.join(tmp, "data"), bin = path.join(tmp, "nuni-music");
const port = Number(process.env.E2E_PORT ?? 3180); // 여러 벌을 함께 돌릴 때 바꾼다
const origin = `http://localhost:${port}`, idp = `127.0.0.1:${port + 1}`;
const shots = process.env.SHOTS;
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), PUBLIC_ORIGIN: origin, DATA_DIR: data, MEDIA_ROOT: nas, MEDIA_EXPECT_SOURCE: "local",
  NUNI_ID_ISSUER: `http://${idp}`, NUNI_ID_CLIENT_ID: "nuni-music-web", NUNI_ID_CLIENT_SECRET: "e2e-client-secret", SESSION_SECRET: "e2e-session-secret-e2e-session-secret",
  NUNI_MUSIC_OWNER_ID: "00000000-0000-7000-8000-000000000001", OMR_WORKER_TOKEN: "e2e-worker-token-e2e-worker-token",
  SCORES_ROOT: path.join(tmp, "scores"), SCORES_EXPECT_SOURCE: "local", // 악보 원본 폴더. 앱은 읽기만 한다
};
const procs = [];
const start = (cmd, args) => { const p = spawn(cmd, args, { cwd: root, env, stdio: ["ignore", fs.openSync(path.join(tmp, path.basename(cmd) + ".log"), "a"), "inherit"] }); procs.push(p); return p; };
const spawnTool = (cmd, args, more) => { const p = spawn(cmd, args, { cwd: tmp, detached: true, env: { PATH: process.env.PATH, OMR_WORKER_TOKEN: env.OMR_WORKER_TOKEN, ...more }, stdio: ["ignore", fs.openSync(path.join(tmp, path.basename(cmd) + ".log"), "a"), "inherit"] }); procs.push(p); return p; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`기다리다 끝남: ${what}`); await sleep(100); } };

// 만든 영상은 다음 실행에서 다시 쓴다
const cache = path.join(os.tmpdir(), "nuni-music-e2e-media");
function video(to, seconds, title, size = "320x180", fps = 5) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.mkdirSync(cache, { recursive: true });
  const file = path.join(cache, `${title}-${seconds}-${size}-${fps}.mp4`);
  if (fs.existsSync(file)) return fs.copyFileSync(file, to);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=size=${size}:rate=${fps}`, "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=22050", "-t", String(seconds), "-c:v", "libx264", "-preset", "ultrafast", "-g", String(fps * 2), "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "32k", "-metadata", `title=${title}`, `${file}.${process.pid}.tmp.mp4`]);
  fs.renameSync(`${file}.${process.pid}.tmp.mp4`, file);
  fs.copyFileSync(file, to);
}

function noisy(to) {
  const file = path.join(cache, "noisy-4k-60.mp4");
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.mkdirSync(cache, { recursive: true });
  if (!fs.existsSync(file)) {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30,noise=alls=12:allf=t,scale=3840:2160", "-f", "lavfi", "-i", "sine=frequency=440", "-t", "60", "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "3700k", "-maxrate", "4500k", "-bufsize", "8M", "-pix_fmt", "yuv420p", "-c:a", "aac", `${file}.${process.pid}.tmp.mp4`]);
    fs.renameSync(`${file}.${process.pid}.tmp.mp4`, file);
  }
  fs.copyFileSync(file, to);
}

let passed = 0;
async function step(name, fn) {
  if (process.env.STEP && passed >= 4 && !/등록/.test(name) && !new RegExp(process.env.STEP).test(name)) return; // 고치는 동안 일부만 돌린다
  const t = Date.now();
  try { await fn(); } catch (e) { if (!process.env.STEP) throw e; console.log(`실패 ${name}\n${e.stack.split("\n").slice(0, 8).join("\n")}`); return; }
  passed++;
  console.log(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(1)}초)`);
}

(async () => {
  const web = path.join(root, "web", "dist", "index.html");
  assert(fs.existsSync(web), "먼저 web 에서 npm run build 를 실행하세요");
  execFileSync("go", ["build", "-o", bin, "./cmd/nuni-music"], { cwd: root, stdio: "inherit" });
  execFileSync("go", ["build", "-o", path.join(tmp, "fakeid"), "./e2e/fakeid"], { cwd: root, stdio: "inherit" });
  // 46분 강의는 색인이 파일 끝에 있는 기본 MP4 로 만든다
  video(path.join(nas, "중급", "중급1강.mp4"), 2760, "1");
  video(path.join(nas, "중급", "중급2강.mp4"), 20, "2", "1280x720", 30);
  video(path.join(nas, "중급", "[A Whole New World]4강 2파트 악보 리딩 및 총정리.mp4"), 30, "4");
  if (process.env.ONLY === "slow") noisy(path.join(nas, "고급", "고급1강.mp4")); // 실제 중급 강의처럼 4K, 약 3.7Mbps
  else video(path.join(nas, "고급", "고급1강.mp4"), 25, "5");
  video(path.join(nas, "노니다", "모임.mp4"), 5, "6");
  execFileSync("go", ["run", "./e2e/makescores", env.SCORES_ROOT, "12"], { cwd: root, stdio: "inherit" });
  // 스크롤바가 자리를 차지하는 실제 PC 와 같게 본다. 숨기면 폭이 오가는 문제를 놓친다
  const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
  {
    const p = await browser.newPage();
    await p.setContent(Array.from({ length: 40 }, (_, i) => `<section style="break-after:page;font:80px sans-serif">교재 ${i + 1}쪽<div style="margin-top:40px;height:700px;background:repeating-linear-gradient(#fff 0 18px,#222 18px 20px)"></div></section>`).join(""));
    await p.pdf({ path: path.join(nas, "중급", "중급교재.pdf"), format: "A4" });
    await p.close();
  }
  const id = start(path.join(tmp, "fakeid"), [idp, origin]);
  let server = start(bin, ["serve"]);
  await until(async () => (await fetch(origin + "/healthz")).ok, "서버 시작");

  const errors = [];
  const open = async (opts) => {
    const c = await browser.newContext({ locale: "ko-KR", timezoneId: "Asia/Seoul", deviceScaleFactor: Number(process.env.SHOT_SCALE ?? 1), ...opts });
    const p = await c.newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => { errors.push(e.message); if (process.env.ONLY) console.log("page:", e.stack.slice(0, 400)); });
    p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    return p;
  };
  const shot = async (p, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, name + ".png") }); } };
  const login = async (p, who = "#owner") => { await p.goto(origin + "/"); await p.getByRole("link", { name: /누니 ID/ }).click(); await p.click(who); };
  const call = async (p, url) => { const r = await p.context().request.get(origin + url); return { status: r.status(), body: await r.json().catch(() => null) }; };
  const vid = (p, fn, arg) => p.locator("video").evaluate(fn, arg);
  const now = (p) => vid(p, (v) => v.currentTime);
  const playing = (p) => until(() => vid(p, (v) => !v.paused && v.readyState > 2 && v.currentTime > 0), "재생");
  const seekTo = async (p, t) => { await vid(p, (v, x) => { v.currentTime = x; }, t); await until(() => vid(p, (v) => !v.seeking), "이동"); };
  const press = (p, name) => p.locator(".controls").getByRole("button", { name, exact: true }).click();

  const pc = await open({ viewport: { width: 1366, height: 768 } });
  let lessons;
  const lesson = (no, course = "중급") => lessons.find((l) => l.lesson_no === no && l.course_title === course);

  await step("로그인 전에는 로그인 화면만 보이고 자료는 401", async () => {
    await pc.goto(origin + "/lessons");
    assert.match(pc.url(), /\/login/);
    await shot(pc, "01-login");
    assert.equal((await call(pc, "/api/v1/courses")).status, 401);
  });

  await step("소유자도 관리자도 아닌 회원은 자료를 볼 수 없음", async () => {
    const p = await open({ viewport: { width: 390, height: 844 } });
    await login(p, "#other");
    await p.waitForLoadState();
    await shot(p, "02-denied");
    assert.equal((await call(p, "/api/v1/courses")).status, 403);
    await p.context().close();
  });

  await step("소유자 로그인, 스캔, 미리보기, 등록", async () => {
    await login(pc);
    await pc.getByRole("link", { name: "설정에서 스캔하기" }).click();
    await pc.getByRole("button", { name: "NAS 스캔하기" }).click();
    await pc.getByRole("heading", { name: "바뀐 내용 확인" }).waitFor();
    assert.equal(await pc.getByText("모임.mp4").count(), 0, "제외 폴더가 보이면 안 됨");
    await shot(pc, "03-scan");
    await pc.getByRole("button", { name: /등록하고 반영하기/ }).click();
    await pc.getByText(/^반영했습니다/).waitFor();
    lessons = (await call(pc, "/api/v1/progress")).body;
    assert.equal(lessons.length, 4);
    await until(async () => { lessons = (await call(pc, "/api/v1/progress")).body; return lessons.every((l) => l.video.status === "ok"); }, "영상 분석");
  });

  await step("교재 쪽 매핑 미리보기와 반영", async () => {
    // 표에는 1~30강이 있으므로 등록한 두 강의만 담은 CSV 로 확인한다
    await pc.getByLabel("연결할 과정").selectOption({ label: "중급" });
    await pc.getByLabel("연결할 PDF").selectOption({ index: 1 });
    await pc.locator("input[type=file]").setInputFiles({ name: "쪽.csv", mimeType: "text/csv", buffer: Buffer.from("lesson_no,song_title,start_page,end_page,score_page\n1,첫 곡,3,4,4\n2,둘째 곡,5,6,6\n") });
    await pc.getByRole("button", { name: "쪽.csv 미리보기" }).click();
    await pc.getByRole("button", { name: "2개 연결하기" }).click();
    await until(async () => (await call(pc, "/api/v1/scores")).body.length === 2, "매핑 반영");
    await shot(pc, "04-settings");
  });

  // 중급 2강만 스마트폰용으로 변환한다. 나머지 강의는 원본으로 재생되어야 한다
  const mobile = path.join(nas, ".mobile", "v1");
  const transcode = (lines) => { const list = path.join(tmp, "list.tsv"); fs.mkdirSync(mobile, { recursive: true }); fs.writeFileSync(list, lines.join("\n") + "\n"); return execFileSync("sh", [path.join(root, "deploy", "mobile", "transcode.sh")], { env: { PATH: process.env.PATH, IN: nas, OUT: mobile, LIST: list }, encoding: "utf8" }); };
  await step("스마트폰용 영상 변환, 다시 실행하면 건너뜀", async () => {
    const all = execFileSync(bin, ["mobile-list"], { env, encoding: "utf8" }).trim().split("\n");
    assert.equal(all.length, 4);
    const one = all.filter((l) => l.includes(process.env.ONLY === "slow" ? "고급1강" : "중급2강"));
    assert.match(transcode(one), /만든 것 1, 이미 있던 것 0, 실패 0/);
    assert.match(transcode(one), /만든 것 0, 이미 있던 것 1, 실패 0/);
    assert.throws(() => transcode(["x\t1000\t중급/없는 파일.mp4"]), "없는 원본은 실패로 끝나야 함");
    assert.throws(() => transcode([one[0].replace(/\t\d+\t/, "\t90000\t").replace(/^/, "y")]), "길이가 다르면 실패로 끝나야 함");
    assert.deepEqual(fs.readdirSync(mobile), [one[0].split("\t")[0]], "실패한 것은 남지 않음");
  });

  const kit = { step, open, login, call, shot, until, sleep, origin, root, tmp, data, assert, errors, browser, env, start, spawnTool, get lessons() { return lessons; } };
  if (process.env.ONLY === "slow") { await require("./slow.cjs")(kit); assert.deepEqual(errors, [], "브라우저 오류"); await browser.close(); return; }
  if (process.env.ONLY === "studio") { await require("./studio.cjs")(kit); assert.deepEqual(errors, [], "브라우저 오류"); await browser.close(); return; }
  if (process.env.ONLY === "song") { await require("./song.cjs")(kit); assert.deepEqual(errors, [], "브라우저 오류"); await browser.close(); return; }
  if (process.env.ONLY === "arrange") { await require("./arrange.cjs")(kit); assert.deepEqual(errors, [], "브라우저 오류"); await browser.close(); return; }
  if (process.env.ONLY === "scores") { await require("./scores.cjs")(kit); assert.deepEqual(errors, [], "브라우저 오류"); await browser.close(); return; }
  if (process.env.ONLY === "follow") { await require("./follow.cjs")(kit); assert.deepEqual(errors, [], "브라우저 오류"); await browser.close(); return; }
  if (process.env.ONLY === "phone") { await require("./phone.cjs")(kit); assert.deepEqual(errors, [], "브라우저 오류"); await browser.close(); return; }
  if (process.env.ONLY === "practice") { await require("./practice.cjs")(kit); assert.deepEqual(errors, [], "브라우저 오류"); await browser.close(); return; }

  await step("재생, 46분 끝 이동, 이동한 구간은 기록하지 않음", async () => {
    await pc.goto(`${origin}/learn/${lesson(1).id}`);
    await pc.locator(".controls").waitFor();
    const t = Date.now();
    await press(pc, "재생");
    await playing(pc);
    console.log(`     첫 재생까지 ${Date.now() - t}ms`);
    await sleep(3000);
    const s = Date.now();
    await seekTo(pc, 2700);
    console.log(`     45분 이동 ${Date.now() - s}ms`);
    await sleep(3000);
    await press(pc, "일시정지");
    const pr = await until(async () => { const x = (await call(pc, `/api/v1/lessons/${lesson(1).id}/progress`)).body; return x.position_ms > 2700000 && x; }, "진도 저장");
    assert(pr.watched_ms > 4000 && pr.watched_ms < 9000, `본 구간 ${pr.watched_ms}`);
    assert.equal(pr.completed, false);
  });

  await step("탭과 배치를 바꿔도 같은 영상이 끊기지 않음", async () => {
    await seekTo(pc, 60);
    await vid(pc, (v) => { v.dataset.same = "1"; });
    await press(pc, "재생");
    await playing(pc);
    const before = await now(pc);
    for (const n of [/^메모/, "목록", "악보"]) await pc.getByRole("tab", { name: n }).click();
    for (const n of ["영상", "악보", "악보만", "나란히"]) await pc.getByRole("group", { name: "화면 배치" }).getByRole("button", { name: n, exact: true }).click();
    await sleep(700);
    assert.equal(await vid(pc, (v) => v.dataset.same + v.paused), "1false");
    assert((await now(pc)) > before);
  });

  await step("PDF 악보: 시작 쪽, 다음 쪽, 위치 기억", async () => {
    await pc.locator(".panel canvas").first().waitFor();
    await sleep(800);
    await shot(pc, "05-learn-pc");
    await pc.getByRole("button", { name: "다음 쪽" }).click();
    const id = (await call(pc, `/api/v1/lessons/${lesson(1).id}/documents`)).body[0].id;
    await until(async () => (await call(pc, `/api/v1/lessons/${lesson(1).id}/documents`)).body[0].last_page === 4, "쪽 저장 " + id);
  });

  await step("메모 쓰기와 시각 이동", async () => {
    await press(pc, "일시정지");
    await seekTo(pc, 312);
    await pc.keyboard.press("m");
    await pc.locator("#new-note").fill("활을 길게 쓰기 mab r");
    await pc.locator(".panel").getByRole("button", { name: "저장" }).click();
    await pc.getByText("활을 길게 쓰기").waitFor();
    await seekTo(pc, 20);
    await pc.locator(".panel").getByRole("button", { name: "5:12", exact: true }).click();
    await until(async () => Math.abs((await now(pc)) - 312) < 1, "메모 시각 이동");
  });

  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await step("휴대전화에서 이어보기, 다른 기기와 겹치면 알림", async () => {
    await until(async () => Math.abs((await call(pc, `/api/v1/lessons/${lesson(1).id}/progress`)).body.position_ms - 312000) < 1500, "위치 저장");
    await login(phone);
    await phone.getByRole("link", { name: /이어보기/ }).waitFor();
    await shot(phone, "07-home-phone");
    await phone.getByRole("link", { name: /이어보기/ }).click();
    await until(async () => Math.abs((await now(phone)) - 312) < 2, "이어보기 위치");
    await phone.locator(".panel canvas").first().waitFor();
    await sleep(800);
    await shot(phone, "08-learn-phone");
    await press(phone, "재생");
    await playing(phone);
    await sleep(1500);
    await seekTo(phone, 500);
    await sleep(800);
    await press(phone, "일시정지");
    await sleep(500);
    await pc.bringToFront();
    await press(pc, "재생");
    await playing(pc);
    await press(pc, "일시정지");
    await pc.getByText(/다른 기기에서 8:2\d까지 봤습니다/).waitFor();
    await shot(pc, "09-conflict");
    await pc.getByRole("button", { name: /로 이동$/ }).click();
    await until(async () => (await now(pc)) >= 500, "최신 위치로 이동");
  });

  // 다른 강의를 쓰므로 화면 크기 확인과 함께 돌린다
  const looping = step("A-B 반복 20회, 배속별 경계", async () => {
    const pc = await open({ viewport: { width: 1366, height: 768 }, storageState: await phone.context().storageState() });
    await pc.goto(`${origin}/learn/${lesson(1, "고급").id}`);
    await until(() => vid(pc, (v) => v.readyState > 1), "영상 정보");
    await seekTo(pc, 10);
    await pc.keyboard.press("a");
    await seekTo(pc, 11.5);
    await pc.keyboard.press("b");
    await vid(pc, (v) => {
      const s = (window.loopStat = { back: 0, max: 0, min: 1e9, last: v.currentTime });
      const f = () => { const t = v.currentTime; if (!v.seeking) { if (t < s.last - 0.5) s.back++; s.max = Math.max(s.max, t); s.min = Math.min(s.min, t); s.last = t; } if (!window.stopStat) requestAnimationFrame(f); };
      v.currentTime = 10; f();
    });
    await press(pc, "재생");
    for (const rate of ["0.5", "1", "2"]) { await pc.getByLabel("재생 속도").selectOption(rate); const n = await pc.evaluate(() => window.loopStat.back); await until(() => pc.evaluate((x) => window.loopStat.back >= x + 3, n), `${rate}배속 반복`, 20000); assert.equal(await vid(pc, (v) => v.playbackRate), Number(rate)); }
    await until(() => pc.evaluate(() => window.loopStat.back >= 20), "반복 20회", 40000);
    const s = await pc.evaluate(() => { window.stopStat = 1; return window.loopStat; });
    console.log(`     반복 ${s.back}회, 가장 멀리 간 위치 ${s.max.toFixed(2)}초(B=11.50), 가장 앞 ${s.min.toFixed(2)}초`);
    assert(s.max < 11.9 && s.min > 9.8);
    await shot(pc, "06-loop");
    await press(pc, "일시정지");
    await pc.getByLabel("재생 속도").selectOption("1");
    await press(pc, "반복 해제");
    await pc.context().close();
  });

  await step("휴대전화 세로·가로·작은 화면에서 넘침이 없음", async () => {
    for (const [w, h] of [[390, 844], [360, 640], [844, 390], [820, 1180]]) {
      await phone.setViewportSize({ width: w, height: h });
      for (const url of [`/learn/${lesson(1).id}`, "/", "/lessons", "/scores", "/my", "/journal", "/settings", "/settings?tab=library"]) {
        await phone.goto(origin + url);
        await phone.locator("main").waitFor();
        await sleep(url.startsWith("/learn") ? 1200 : 300);
        const over = await phone.evaluate((w) => Math.max(document.documentElement.scrollWidth, innerWidth) - w, w);
        if (over > 0) console.log(await phone.evaluate((w) => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > w + 1).slice(-6).map((e) => e.outerHTML.slice(0, 160)), w));
        assert(over <= 0, `${w}x${h} ${url} 가로 넘침 ${over}`);
        await shot(phone, `10-${w}x${h}${url.replace(/\/learn.*/, "-learn").replace("/", "-").replace(/\W+/g, "-")}`);
      }
    }
    await phone.setViewportSize({ width: 390, height: 844 });
  });

  await looping;

  await step("짧은 강의를 끝까지 보면 자동 완료, 끝 구간 반복도 동작", async () => {
    await pc.goto(`${origin}/learn/${lesson(2).id}`);
    await pc.locator(".controls").waitFor();
    await press(pc, "재생");
    await playing(pc);
    await until(() => vid(pc, (v) => v.ended), "끝까지 재생", 30000);
    await until(async () => (await call(pc, `/api/v1/lessons/${lesson(2).id}/progress`)).body.completion_mode === "auto", "자동 완료");
    await seekTo(pc, 18.5);
    await pc.keyboard.press("a");
    await seekTo(pc, 20);
    await pc.keyboard.press("b");
    await press(pc, "재생");
    await sleep(4000);
    const t = await now(pc);
    assert(t >= 18.3 && !(await vid(pc, (v) => v.paused)), `끝 반복 ${t}`);
    await press(pc, "일시정지");
  });

  await step("NAS 가 끊기면 안내하고, 돌아오면 같은 자리에서 다시 재생", async () => {
    await pc.goto(`${origin}/learn/${lesson(1).id}?t=600000`);
    await until(async () => (await now(pc)) >= 600, "위치");
    fs.renameSync(nas, nas + "-off");
    await pc.goto(`${origin}/learn/${lesson(1).id}?t=700000`);
    await pc.getByRole("button", { name: "다시 시도" }).first().waitFor();
    await shot(pc, "11-nas-down");
    assert.equal((await fetch(origin + "/healthz")).status, 200);
    assert.equal((await call(pc, "/api/v1/progress")).status, 200);
    const status = (await call(pc, "/api/v1/admin/storage/status")).body;
    assert.notEqual(status.storage.state, "ok");
    fs.renameSync(nas + "-off", nas);
    await until(async () => (await call(pc, "/api/v1/admin/storage/status")).body.storage.state === "ok", "NAS 복구", 40000);
    await pc.locator(".stage").getByRole("button", { name: "다시 시도" }).click();
    await until(async () => Math.abs((await now(pc)) - 700) < 2, "같은 자리");
    await press(pc, "재생");
    await playing(pc);
  });

  // CADDY=실행 파일 경로 를 주면 배포 예시 블록을 그대로 써서 앱 직접 응답과 비교한다
  if (process.env.CADDY) await step("Caddy 를 거친 응답이 앱 직접 응답과 같음", async () => {
    const log = path.join(tmp, "caddy.log");
    const block = fs.readFileSync(path.join(root, "deploy/caddy/haegum.caddy"), "utf8").replace("haegum.nuni.co.kr {", "http://localhost:3190 {").replace("haegum:3180", `127.0.0.1:${port}`).replace("log {", `log {\n\t\toutput file ${log}`);
    fs.writeFileSync(path.join(tmp, "Caddyfile"), `{\n\tadmin off\n}\n${block}`);
    const proxy = start(process.env.CADDY, ["run", "--config", path.join(tmp, "Caddyfile"), "--adapter", "caddyfile"]);
    const via = "http://localhost:3190";
    await until(async () => (await fetch(via + "/healthz")).ok, "Caddy 시작");
    const cookie = (await pc.context().cookies(origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const book = (await call(pc, "/api/v1/admin/storage/files?kind=document")).body[0].id;
    const size = fs.statSync(path.join(nas, "중급", "중급1강.mp4")).size;
    const url = `/api/v1/videos/${lesson(1).video.id}/stream`;
    const ask = async (base, u, method, range, auth) => {
      const r = await fetch(base + u, { method, headers: { ...(range && { range }), ...(auth && { cookie }), "accept-encoding": "gzip, zstd, br" } });
      const pick = {};
      for (const k of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control", "content-encoding", "etag"]) pick[k] = r.headers.get(k);
      const sum = require("node:crypto").createHash("sha256").update(Buffer.from(await r.arrayBuffer())).digest("hex");
      return { status: r.status, ...pick, sum };
    };
    for (const [u, method, range, auth, status] of [
      [url, "HEAD", "", true, 200], [url, "GET", "bytes=0-1023", true, 206], [url, "GET", "bytes=-65536", true, 206], [url, "GET", `bytes=${size - 2000000}-`, true, 206],
      [url, "GET", `bytes=${size}-`, true, 416], [url, "HEAD", "", false, 401], [url, "GET", "bytes=0-1023", false, 401],
      [`/api/v1/documents/${book}/content`, "GET", "", true, 200], [`/api/v1/documents/${book}/content`, "GET", "bytes=0-99", true, 206],
    ]) {
      const a = await ask(origin, u, method, range, auth), b = await ask(via, u, method, range, auth);
      assert.equal(a.status, status);
      assert.deepEqual(b, a, `${method} ${range}`);
    }
    await fetch(`${via}/auth/nuni/callback?code=SECRETCODE&state=SECRETSTATE`, { redirect: "manual" });
    await fetch(`${via}/auth/nuni/login`, { redirect: "manual" });
    await sleep(300);
    const text = fs.readFileSync(log, "utf8");
    assert(text.includes("/auth/nuni/callback") && !/SECRETCODE|SECRETSTATE|code_challenge/.test(text) && !text.includes(cookie.split("=")[1]), "Caddy 기록에 로그인 값이 있음");
    proxy.kill();
  });

  if (process.env.ONLY !== "core") await require("./practice.cjs")(kit);
  if (process.env.ONLY !== "core") await require("./scores.cjs")(kit);
  if (process.env.ONLY !== "core") await require("./follow.cjs")(kit);
  if (process.env.ONLY !== "core") await require("./phone.cjs")(kit);
  if (process.env.ONLY !== "core") await require("./studio.cjs")(kit);
  if (process.env.ONLY !== "core") await require("./arrange.cjs")(kit);
  if (process.env.ONLY !== "core") await require("./song.cjs")(kit);

  await step("서버를 다시 시작해도 로그인과 기록이 남고, 누니 ID 가 멈춰도 계속 봄", async () => {
    id.kill();
    server.kill();
    await new Promise((r) => server.once("exit", r));
    server = start(bin, ["serve"]);
    await until(async () => (await fetch(origin + "/healthz")).ok, "서버 재시작");
    await pc.goto(origin + "/");
    await pc.getByRole("link", { name: /이어보기/ }).waitFor();
    await sleep(500);
    await shot(pc, "12-home-pc");
  });

  await step("로그아웃하면 다른 창에서도 자료가 막힘", async () => {
    start(path.join(tmp, "fakeid"), [idp, origin]);
    await sleep(300);
    const other = await pc.context().newPage();
    await other.goto(`${origin}/learn/${lesson(2).id}`);
    await pc.goto(`${origin}/settings?tab=account`);
    await pc.getByRole("button", { name: "로그아웃" }).click();
    await pc.waitForURL(/\/login/);
    assert.equal((await call(other, "/api/v1/courses")).status, 401);
    await other.goBack().catch(() => {});
    await pc.goto(`${origin}/learn/${lesson(2).id}`);
    assert.match(pc.url(), /\/login/);
  });

  assert.deepEqual(errors, [], "브라우저 오류");
  for (const f of ["NUNI_ID_CLIENT_SECRET", "SESSION_SECRET", "NUNI_MUSIC_OWNER_ID"]) assert(!fs.readFileSync(path.join(tmp, "nuni-music.log"), "utf8").includes(env[f]), `로그에 ${f} 값이 있음`);
  await browser.close();
  console.log(`\n${passed}개 통과`);
})().then(() => 0, (e) => { console.error("\n실패:", e); return 1; }).then((code) => {
  for (const p of procs) p.kill();
  if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(code);
});
