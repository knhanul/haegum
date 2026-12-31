// 휴대전화 전용 화면. 손가락으로 누르는 흐름을 처음부터 끝까지 해 본다. run.cjs 가 로그인과 강의 등록을 마친 뒤 부른다
const path = require("node:path");

module.exports = async ({ step, open, login, call, shot, until, sleep, origin, root, assert, lessons }) => {
  const p = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await login(p);
  const get = async (url) => (await call(p, "/api/v1" + url)).body;
  const send = (method, url, data) => p.evaluate(async ([method, url, data]) => { const me = await (await fetch("/api/v1/auth/me")).json(); const r = await fetch("/api/v1" + url, { method, headers: { "content-type": "application/json", "x-csrf-token": me.csrf_token }, body: JSON.stringify(data) }); return r.status === 204 ? null : r.json(); }, [method, url, data]);
  const btn = (name, exact = true) => p.getByRole("button", { name, exact });
  const tab = (name) => p.getByRole("navigation", { name: "메뉴" }).getByRole("link", { name, exact: true });
  const title = (name) => p.getByRole("heading", { level: 1, name, exact: true }).waitFor();
  const dialog = (name) => p.getByRole("dialog", { name });
  const go = async (url) => { await p.goto(origin + url); await p.locator("main, .bench, .follow").first().waitFor(); await until(async () => !(await p.getByText("불러오는 중입니다").count()), "불러오기"); };
  const height = (sel) => p.locator(sel).evaluate((e) => e.getBoundingClientRect().height);
  const lesson = lessons.find((l) => l.lesson_no === 2 && l.course_title === "중급");
  let piece, score;

  await step("휴대전화: 아래 메뉴로 다니고, 뒤로 가면 앞 화면", async () => {
    await go("/");
    await shot(p, "80-home-first");
    for (const [t, h] of [["악보", "악보"], ["녹음", "녹음"], ["해금", "해금"], ["더보기", "더보기"]]) { await tab(t).tap(); await title(h); assert.equal(await tab(t).getAttribute("aria-current"), "page"); }
    await p.getByRole("link", { name: /조율/ }).tap();
    await title("조율·메트로놈");
    await p.getByRole("link", { name: /^조율/ }).tap();
    await title("조율");
    await sleep(200);
    await shot(p, "81-tune");
    await btn("뒤로").tap();
    await title("조율·메트로놈");
    await tab("해금").tap();
    await p.getByRole("link", { name: /기초연습/ }).tap();
    await title("기초연습");
    await p.getByRole("link", { name: /운궁/ }).waitFor();
    await shot(p, "82-basics");
    await go("/basics?tab=tune"); // 주소로 바로 열어도 돌아갈 곳이 있다
    await btn("뒤로").tap();
    await until(() => p.url().endsWith("/tune") || p.url().endsWith("/"), "뒤로");
  });

  await step("휴대전화: 도구의 시작 단추는 엄지 자리에, 설정은 아래에서 올라옴", async () => {
    for (const t of ["bow", "scale", "ear", "metronome", "piano", "jangdan"]) { await go(`/basics?tab=${t}`); await sleep(250); await shot(p, `83-${t}`); }
    await go("/basics?tab=metronome");
    const r = await p.locator(".dock .btn-primary").boundingBox();
    assert(r.y > 844 * 0.7 && r.height >= 48, "시작 단추 자리 " + JSON.stringify(r));
    await btn("설정").tap();
    const d = dialog("메트로놈 설정");
    await d.waitFor();
    await sleep(300);
    await shot(p, "84-metronome-sheet");
    await d.getByRole("button", { name: "3/4", exact: true }).tap();
    const head = await d.locator(".sheet-head").boundingBox(); // 손잡이를 끌어내려 닫는다
    await p.mouse.move(195, head.y + 12); await p.mouse.down(); await p.mouse.move(195, head.y + 160, { steps: 5 }); await p.mouse.up();
    await d.waitFor({ state: "detached" });
    assert.equal(await p.getByLabel("박", { exact: true }).getByRole("button").count(), 3);
    await btn("켜기").tap();
    await btn("일시정지").waitFor();
    await btn("멈춤").tap();
  });

  await step("휴대전화: 변환본으로 재생하고, 화질을 바꿔도 보던 자리에서 이어짐", async () => {
    const v = p.locator("video"), at = () => v.evaluate((e) => e.currentTime), asked = [];
    const watch = (r) => { const m = r.url().match(/videos\/[^/]+\/(.+)$/); if (m) asked.push(m[1]); };
    p.on("request", watch);
    const playing = (what) => until(() => v.evaluate((e) => !e.paused && e.readyState > 2 && e.currentTime > 0), what);
    await go(`/learn/${lesson.id}`);
    await btn("재생").tap();
    await playing("변환본 재생");
    assert(asked.includes("hls/master.m3u8") && !asked.includes("stream"), "원본을 받으면 안 됨: " + asked);
    assert.equal(await v.evaluate((e) => Math.round(e.duration)), 20);
    assert([480, 720].includes(await v.evaluate((e) => e.videoHeight)));
    await v.evaluate((e) => { e.currentTime = 9; });
    await until(async () => (await at()) > 9.3, "이동 뒤 재생");
    for (const [name, h, url] of [["데이터 절약", 480, "hls/480.m3u8"], ["원본", 720, "stream"], ["고화질", 720, "hls/720.m3u8"]]) {
      const before = await at();
      asked.length = 0;
      await btn("강의 화면 설정").tap();
      await p.getByRole("group", { name: "화질" }).getByRole("button", { name, exact: true }).tap();
      await playing(name);
      assert(asked.includes(url), name + ": " + asked);
      assert.equal(await v.evaluate((e) => e.videoHeight), h);
      const now = await at();
      assert(now >= before - 0.5 && now < before + 4, `${name}: ${before} → ${now}`);
    }
    await btn("강의 화면 설정").tap();
    await sleep(300);
    await shot(p, "85-quality");
    await p.getByRole("group", { name: "화질" }).getByRole("button", { name: "자동", exact: true }).tap();
    await playing("자동");
    // 변환하지 않은 강의는 원본으로
    asked.length = 0;
    await go(`/learn/${lessons.find((l) => l.course_title === "고급").id}`);
    await btn("재생").tap();
    await playing("원본 대신 재생");
    assert(asked.includes("stream"));
    p.off("request", watch);
    await go("/");
  });

  await step("휴대전화: 악보 등록하고 곡 화면에서 연습 시작", async () => {
    await tab("악보").tap();
    await p.getByRole("link", { name: "파일로 등록" }).tap();
    await title("악보 등록");
    await shot(p, "85-upload");
    await p.locator("input[type=file][multiple]").setInputFiles(path.join(root, "e2e", "fixtures", "practice.musicxml"));
    await p.getByLabel("곡 이름").fill("저녁 활 연습");
    await btn("등록하기").tap();
    await p.waitForURL(/\/pieces\//);
    piece = p.url().split("/").pop();
    score = (await get(`/pieces/${piece}`)).scores[0].id;
    await p.locator("g.note").first().waitFor();
    await sleep(300);
    await shot(p, "86-piece");
    await btn("곡 정보").tap(); await p.getByRole("button", { name: /파일 관리$/ }).first().waitFor(); await btn("닫기").tap();
    await p.locator(".phone-bar").getByRole("link", { name: "연습하기" }).tap();
    await p.locator(".sheet-svg g.note").first().waitFor({ timeout: 20000 });
  });

  await step("휴대전화: 빠르기, 방법, 반복, 구간을 하나씩 고르고, 켜는 동안 악보가 넓어짐", async () => {
    await sleep(500);
    await shot(p, "87-practice");
    const before = await height(".bench-sheet");
    await btn("빠르기", false).first().tap();
    await dialog("빠르기").getByRole("button", { name: "80%" }).tap();
    const bpm = await dialog("빠르기").locator("[aria-live]").innerText();
    await sleep(250);
    await shot(p, "88-tempo");
    await btn("닫기").tap();
    assert.equal((await p.locator(".bench-chips .pill").nth(1).innerText()).replace(/\D/g, ""), bpm.split("\n")[0].replace(/\D/g, ""));
    await p.locator(".bench-chips .pill").nth(2).tap();
    await dialog("연습 방법").getByRole("button", { name: "듣고 따라 하기" }).tap();
    await sleep(250);
    await shot(p, "89-mode");
    await btn("닫기").tap();
    await p.locator(".bench-chips .pill").nth(3).tap();
    await dialog("반복과 쉬는 시간").getByRole("button", { name: "반복 줄이기" }).tap();
    await btn("닫기").tap();
    await p.locator(".bench-chips .pill", { hasText: "2회" }).waitFor();
    await btn("연습 시작").tap();
    await btn("일시정지").waitFor();
    await sleep(2500);
    await shot(p, "90-playing");
    assert((await height(".bench-sheet")) > before + 80, "켜는 동안 악보가 넓어져야 함");
    await btn("빠르게").tap();
    await btn("일시정지").tap();
    await btn("이어서 재생").waitFor();
    await p.locator(".bench-chips").waitFor();
    await btn("멈춤").tap();
    await btn("연습 도구").tap();
    await p.getByRole("tab", { name: "운지" }).tap();
    await sleep(300);
    await shot(p, "91-tools");
    const low = await height(".bench-panel");
    await btn("도구 넓히기").tap();
    await until(async () => (await height(".bench-panel")) > low + 100, "도구 넓히기");
    await btn("도구 닫기").tap();
    await p.locator(".bench-panel").waitFor({ state: "detached" });
    await until(async () => (await get(`/pieces/${piece}`)).state.last, "마지막 연습 저장");
  });

  await step("휴대전화: 강의를 보며 구간 반복, 메모, 배치 바꾸기", async () => {
    const link = await send("POST", "/links", { lesson_id: lesson.id, piece_id: piece, score_id: score, start_ms: 4000, end_ms: 14000, anchor: { play: true }, label: "첫 단 연주" });
    await go(`/learn/${lesson.id}`);
    await p.locator(".controls").getByRole("button", { name: "재생", exact: true }).tap();
    await until(() => p.locator("video").evaluate((v) => !v.paused && v.currentTime > 0), "재생");
    await p.locator(".panel svg g.measure").first().waitFor({ timeout: 20000 });
    await shot(p, "92-learn");
    await btn("구간 반복").tap();
    await btn("A 지정").tap();
    await sleep(1500);
    await p.getByRole("button", { name: /^B / }).tap();
    await sleep(500);
    await shot(p, "93-learn-loop");
    await btn("반복 해제").tap();
    await p.getByRole("tab", { name: /^메모/ }).tap();
    await btn("지금 위치에 메모하기").tap();
    await p.locator("#new-note").fill("활을 가볍게");
    await btn("저장").tap();
    await p.getByText("활을 가볍게").waitFor();
    await btn("강의 화면 설정").first().tap();
    await sleep(250);
    await shot(p, "94-learn-more");
    assert.equal(await p.locator(".sheet-body").evaluate((e) => e.scrollWidth - e.clientWidth), 0, "창이 옆으로 넘치면 안 됨");
    await btn("악보만 (소리는 계속)").tap();
    assert.equal(await p.locator("video").evaluate((v) => v.paused), false, "배치를 바꿔도 이어져야 함");
    await btn("강의 화면 설정").first().tap();
    await btn("영상과 악보").tap();
    await p.locator(".controls").getByRole("button", { name: "일시정지" }).tap();
    await go(`/follow/${lesson.id}/${link.id}`);
    await p.locator(".follow-sheet svg g.measure").first().waitFor({ timeout: 20000 });
    await sleep(400);
    await shot(p, "95-follow");
    await p.locator(".bench-chips .pill").nth(0).tap();
    await dialog("빠르기").getByRole("button", { name: "0.8배" }).tap();
    await btn("닫기").tap();
    await btn("연습 시작").tap();
    await until(() => p.locator("video").evaluate((v) => !v.paused && v.playbackRate === 0.8), "따라 하기 재생");
    await sleep(1200);
    await shot(p, "96-follow-playing");
    await btn("일시정지").tap();
  });

  await step("휴대전화: 홈에서 한 번에 이어서 연습", async () => {
    await go("/");
    await p.getByRole("link", { name: "이어서 연습" }).waitFor();
    await sleep(300);
    await shot(p, "97-home");
    await p.getByRole("link", { name: "이어서 연습" }).tap();
    await p.waitForURL(new RegExp(`/practice/${score}`));
  });

  await step("휴대전화: 긴 목록에서 들어갔다 돌아오면 보던 자리", async () => {
    await go("/");
    await p.evaluate(() => scrollTo(0, 400));
    await sleep(300);
    const y = await p.evaluate(() => scrollY);
    await p.getByRole("link", { name: /^오늘 .* 연습$/ }).evaluate((e) => e.click());
    await title("연습일지");
    assert.equal(await p.evaluate(() => scrollY), 0);
    await p.goBack();
    await until(async () => Math.abs((await p.evaluate(() => scrollY)) - y) < 3, "보던 자리");
  });

  await step("휴대전화: 어떤 크기에서도 넘치지 않고, 누를 자리가 작지 않음", async () => {
    const bad = [];
    for (const [w, h] of (process.env.SIZES ? JSON.parse(process.env.SIZES) : [[390, 844], [360, 640], [320, 568], [844, 390]])) {
      await p.setViewportSize({ width: w, height: h });
      for (const u of ["/", "/instrument", "/tune", "/basics", "/arrange", ...["tune", "bow", "scale", "ear", "metronome", "piano", "jangdan"].map((t) => `/basics?tab=${t}`), "/scores", `/pieces/${piece}`, `/practice/${score}`, "/lessons", `/learn/${lesson.id}`, "/journal", "/settings", "/settings?tab=sound", "/settings?tab=library", "/videos", "/more", "/record", "/capture", "/drills", "/import", "/dictionary", "/setlists", "/link", "/offline", `/arrange/${score}`]) {
        await go(u);
        await sleep(/learn|practice/.test(u) ? 900 : 150);
        const r = await p.evaluate((w) => ({
          over: Math.max(document.documentElement.scrollWidth, innerWidth) - w,
          // 늘 보이는 단추는 손가락으로 누를 만해야 한다
          small: [...document.querySelectorAll(".tabbar a, .dock .btn, .dock-set, .appbar .iconbtn, .phone-bar button, .controls button, .tile")].filter((e) => e.checkVisibility()).map((e) => [e.textContent || e.ariaLabel, e.getBoundingClientRect()]).filter(([, b]) => b.width < 40 || b.height < 38).map(([t, b]) => `${t} ${Math.round(b.width)}x${Math.round(b.height)}`),
          cut: [...document.querySelectorAll(".dock .btn, .phone-bar button, .tabbar a")].filter((e) => e.checkVisibility() && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > w + 1)).map((e) => e.textContent),
        }), w);
        if (r.over > 0 || r.small.length || r.cut.length) bad.push(`${w}x${h} ${u} ${JSON.stringify(r)}`);
        await shot(p, `98-${w}x${h}-${u.replace(/[a-f0-9-]{30,}/, "").replace(/\W+/g, "-")}`);
      }
    }
    assert.deepEqual(bad, []);
  });

  await step("휴대전화: 앱처럼 설치할 정보를 로그인 없이 받을 수 있음", async () => {
    const m = await fetch(origin + "/app.webmanifest");
    assert.equal(m.headers.get("content-type"), "application/manifest+json");
    for (const i of (await m.json()).icons) { const r = await fetch(origin + i.src); assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "image/png"); }
  });
  await p.context().close();
};
