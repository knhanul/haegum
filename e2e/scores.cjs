// PDF 와 사진 등록, 변환 전 연습, 사용자 격리, 자동 인식. 인식 단계는 OMR_BIN 에 Audiveris 실행 파일을 주면 실제로 돌린다.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { execFileSync } = require("node:child_process");

module.exports = async ({ step, open, login, call, shot, until, sleep, origin, root, tmp, assert, browser, spawnTool }) => {
  const p = await open({ viewport: { width: 1366, height: 768 } });
  await login(p);
  await p.locator("main").waitFor();
  const get = async (url, who = p) => (await call(who, "/api/v1" + url)).body;
  const send = (who, method, url, data) => who.evaluate(async ([method, url, data]) => { const me = await (await fetch("/api/v1/auth/me")).json(); const r = await fetch("/api/v1" + url, { method, headers: { "content-type": "application/json", "x-csrf-token": me.csrf_token }, body: JSON.stringify(data ?? {}) }); return { status: r.status, body: await r.json().catch(() => null) }; }, [method, url, data]);
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const xml = fs.readFileSync(path.join(root, "e2e", "fixtures", "single.musicxml"), "utf8");
  const pdf = path.join(tmp, "한 줄 악보.pdf"), page = path.join(tmp, "page.png"), photo = path.join(tmp, "사진.jpg"), blank = path.join(tmp, "글만.png");

  // 정답을 아는 악보를 인쇄한 PDF, 비스듬히 찍은 사진, 오선이 없는 쪽을 만든다
  {
    const at = (f) => import(pathToFileURL(path.join(root, "web", "node_modules", "verovio", "dist", f)).href);
    const [{ default: load }, { VerovioToolkit }] = [await at("verovio-module.mjs"), await at("verovio.mjs")];
    const tk = new VerovioToolkit(await load());
    tk.setOptions({ pageWidth: 1700, pageHeight: 2500, scale: 45, footer: "none", header: "none", breaks: "auto" });
    tk.loadData(xml);
    const g = await browser.newPage({ viewport: { width: 1240, height: 1754 }, deviceScaleFactor: 2 });
    await g.setContent(`<body style="margin:0;background:#fff"><h1 style="text-align:center;font:700 40px serif;margin:70px 0 0">한 줄 인식 시험</h1><div style="padding:30px 90px">${tk.renderToSVG(1)}</div>`);
    await g.evaluate(() => { const s = document.querySelector("svg"); s.setAttribute("viewBox", `0 0 ${parseFloat(s.getAttribute("width"))} ${parseFloat(s.getAttribute("height"))}`); s.setAttribute("width", "1060"); s.removeAttribute("height"); });
    await g.pdf({ path: pdf, width: "1240px", height: "1754px", printBackground: true });
    await g.screenshot({ path: page });
    const src = "data:image/png;base64," + fs.readFileSync(page).toString("base64");
    await g.setContent(`<body style="margin:0;background:#6b5d4f;overflow:hidden"><div style="perspective:2600px;position:absolute;inset:0"><img src="${src}" style="width:1080px;margin:80px;transform:rotateX(7deg) rotateY(-5deg) rotateZ(1.5deg);filter:sepia(.25) brightness(.93)"></div><div style="position:absolute;inset:0;background:linear-gradient(115deg,rgb(0 0 0/30%),transparent 55%)"></div>`);
    await g.locator("img").evaluate((i) => i.decode());
    const r = await g.locator("img").evaluate((i) => { // 화면에 보이는 종이의 네 꼭짓점
      const m = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => { const d = document.createElement("i"); d.style.cssText = "position:absolute;width:1px;height:1px"; const w = i.parentElement; const box = document.createElement("div"); const s = getComputedStyle(i); box.style.cssText = `position:absolute;left:80px;top:80px;width:${i.width}px;height:${i.height}px;transform:${s.transform}`; d.style.left = x * i.width + "px"; d.style.top = y * i.height + "px"; box.append(d); w.append(box); const b = d.getBoundingClientRect(); box.remove(); return [b.x / innerWidth, b.y / innerHeight]; });
      return m;
    });
    fs.writeFileSync(path.join(tmp, "corners.json"), JSON.stringify(r));
    await g.screenshot({ path: photo, type: "jpeg", quality: 82 });
    await g.setContent(`<body style="font:30px sans-serif;padding:90px;line-height:2">${"오선이 없는 글입니다. ".repeat(120)}`);
    await g.screenshot({ path: blank });
    if (process.env.SAMPLE) fs.copyFileSync(page, process.env.SAMPLE);
    await g.close();
  }
  const upload = async (files, title) => {
    await p.goto(origin + "/scores/new");
    await p.locator("input[type=file]").first().setInputFiles([files].flat().map((f) => ({ name: path.basename(f), mimeType: "application/octet-stream", buffer: fs.readFileSync(f) }))); // 한글 경로는 C 로캘의 Chromium 이 열지 못한다
    await p.getByLabel("곡 이름").fill(title);
  };
  const saved = async () => { await btn("등록하기").click(); await p.waitForURL(/\/pieces\//); const id = p.url().split("/").pop(); return { id, d: await get(`/pieces/${id}`) }; };
  let fromPdf, fromPhoto;

  await step("PDF 악보 등록, 변환 전에도 넘겨 보며 메트로놈 연습", async () => {
    await upload(pdf, "PDF 시험곡");
    const { d } = await saved();
    fromPdf = d.scores[0];
    assert.equal(fromPdf.format, "pdf");
    assert.equal(fromPdf.version_id, null);
    await p.goto(`${origin}/practice/${fromPdf.id}`);
    await p.locator(".bench canvas").first().waitFor();
    await until(() => p.locator(".bench canvas").first().evaluate((c) => c.width > 300 && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 0 && v < 90)), "악보 그림");
    await sleep(300);
    await shot(p, "60-pdf-practice");
  });

  await step("사진 여러 장: 순서, 돌리기, 꼭짓점 맞추기, 묶음 나누기", async () => {
    await upload([photo, page], "사진 시험곡");
    await btn("자르기, 돌리기").first().click();
    await p.getByRole("dialog").locator("canvas").first().waitFor();
    await sleep(300);
    const corners = JSON.parse(fs.readFileSync(path.join(tmp, "corners.json"), "utf8"));
    const names = ["왼쪽 위", "오른쪽 위", "오른쪽 아래", "왼쪽 아래"], box = await p.getByRole("dialog").locator("canvas").first().boundingBox();
    for (const [i, [x, y]] of corners.entries()) {
      const h = await p.getByRole("button", { name: names[i] + " 꼭짓점" }).boundingBox();
      await p.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await p.mouse.down(); await p.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 4 }); await p.mouse.up();
    }
    await btn("보정한 모습 보기").click();
    await sleep(500);
    await shot(p, "61-photo-adjust");
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await p.locator("li select").nth(1).selectOption("2");
    const { d } = await saved();
    assert.equal(d.scores.length, 2, "묶음마다 악보 하나");
    fromPhoto = d.scores.find((s) => s.files[0].name === "사진.jpg");
    const v = fromPhoto.files[0].view.corners;
    v.forEach((c, i) => c.forEach((n, k) => assert(Math.abs(n - corners[i][k]) < 0.01, `꼭짓점 ${i} ${n} ${corners[i][k]}`)));
    await p.goto(`${origin}/practice/${fromPhoto.id}`);
    await p.locator(".bench canvas, .bench img").first().waitFor();
    await sleep(500);
    await shot(p, "62-photo-practice");
  });

  await step("다른 관리자는 내 악보와 파일을 볼 수도 고칠 수도 없음", async () => {
    const o = await open({ viewport: { width: 1000, height: 700 } });
    await login(o, "#admin");
    await o.locator("main").waitFor();
    const file = fromPhoto.files[0].file_id;
    for (const u of [`/files/${file}/content`, `/scores/${fromPhoto.id}`, `/pieces/${fromPhoto.piece_id}`]) assert.equal((await call(o, "/api/v1" + u)).status, 404, u);
    assert(!(await get("/pieces", o)).some((x) => /시험곡/.test(x.title)), "목록에도 없어야 함");
    const r = await send(o, "POST", "/conversions", { score_id: fromPhoto.id, key: "a".repeat(64), options: {}, pages: [{ file_id: file, label: "1쪽" }] });
    assert(r.status >= 400 && r.status < 500, "남의 악보 변환 " + r.status);
    assert.equal((await fetch(`${origin}/api/v1/files/${file}/content`)).status, 401);
    await o.context().close();
  });

  await step("정간보 원본 위에 칸 자리를 표시하면 같은 칸을 오감", async () => {
    const d = await send(p, "POST", "/docs", { kind: "jeonggan", name: "원본 견주기", piece_id: fromPdf.piece_id, score_id: fromPdf.id, data: { title: "원본 견주기", hwang: 63, bpm: 60, per: 4, groups: [], columns: [{ cells: Array.from({ length: 4 }, () => [[{ k: "hold" }]]) }] } });
    await p.goto(`${origin}/jeonggan/${d.body.id}`);
    await btn("원본").click();
    const c = p.locator(".bench-sheet canvas").first();
    await until(() => c.evaluate((x) => x.width > 300), "원본 그림");
    await sleep(500);
    await btn("칸 자리 표시하기").click();
    const b = await c.boundingBox();
    await p.mouse.click(b.x + b.width * 0.9, b.y + b.height * 0.1);
    await p.mouse.click(b.x + b.width * 0.1, b.y + b.height * 0.3);
    await p.getByRole("button", { name: /^원본 \d+각/ }).first().waitFor();
    assert.equal(await p.getByRole("button", { name: /^원본 \d+각/ }).count(), 40);
    // 오른쪽 맨 위가 첫 칸, 그 왼쪽 줄이 다음 각
    const one = await p.getByRole("button", { name: "원본 1각 1정간" }).boundingBox(), two = await p.getByRole("button", { name: "원본 2각 1정간" }).boundingBox(), low = await p.getByRole("button", { name: "원본 1각 2정간" }).boundingBox();
    assert(one.x > two.x && Math.abs(one.y - two.y) < 2 && low.y > one.y && Math.abs(low.x - one.x) < 2, "읽는 순서");
    await p.getByRole("button", { name: "원본 3각 2정간" }).click();
    await p.getByText("3각 2정간").first().waitFor();
    await p.getByLabel("정간 내용").fill("임");
    await p.getByLabel("정간 내용").press("Enter");
    await p.getByText("저장됨").waitFor();
    await shot(p, "68-jeonggan-source");
    const saved = (await get(`/docs/${d.body.id}`)).data;
    assert.equal(saved.columns.length, 10); assert.equal(saved.grids.length, 1);
  });

  if (!process.env.OMR_BIN) { console.log("건너뜀 자동 인식: OMR_BIN 에 Audiveris 실행 파일이 없습니다"); await p.context().close(); return; }

  const bin = path.join(tmp, "omr-worker");
  execFileSync("go", ["build", "-o", bin, "./cmd/omr-worker"], { cwd: root, stdio: "inherit" });
  const worker = () => spawnTool(bin, [], { OMR_SERVER: origin, OMR_BIN: process.env.OMR_BIN, OMR_NAME: "e2e", OMR_TIMEOUT: "1m", TMPDIR: tmp, _JAVA_OPTIONS: "-Xms64m -Xmx800m -XX:+UseSerialGC -Djava.awt.headless=true" });
  const music = (x) => [...x.matchAll(/<note[\s>][\s\S]*?<\/note>/g)].map(([n]) => (/<rest/.test(n) ? "R" : `${n.match(/<step>(.)/)[1]}${n.match(/<alter>(-?\d)/)?.[1] ?? 0}/${n.match(/<octave>(\d)/)[1]}`) + ":" + n.match(/<type>(\w+)/)?.[1] + (/<dot\/>/.test(n) ? "." : ""));
  const truth = music(xml);
  const result = async (id) => { const s = await get(`/scores/${id}`); assert(s.version_id, "새 판"); assert.equal(s.reviewed, false, "사람이 확인하기 전에는 검토 필요"); const r = await p.context().request.get(`${origin}/api/v1/versions/${s.version_id}/xml`); return music(await r.text()); };
  let w;

  await step("작업기가 없을 때 맡긴 일은 기다리고, 두 번 눌러도 하나만 생김", async () => {
    await p.goto(`${origin}/convert/${fromPdf.id}`);
    await p.getByText("변환기가 지금 쉬고 있습니다").waitFor();
    await btn("1쪽 변환하기").click();
    await p.getByRole("heading", { name: "변환 차례를 기다리는 중" }).waitFor({ timeout: 20000 });
    const j = (await get(`/scores/${fromPdf.id}`)).job;
    const same = await get(`/conversions/find?score_id=${fromPdf.id}&key=${j.key ?? ""}`);
    if (same?.id) assert.equal(same.id, j.id);
    assert.equal((await get("/conversions/status")).queued, 1);
    await shot(p, "63-convert-wait");
  });

  await step("인쇄 PDF 를 실제로 읽어 음높이와 길이가 원본과 모두 같음", async () => {
    w = worker();
    await p.getByText("사람이 아직 확인하지 않았으니").waitFor({ timeout: 60000 });
    await shot(p, "64-convert-done");
    assert.deepEqual(await result(fromPdf.id), truth);
    await p.getByRole("link", { name: "원본과 견주어 검토하기" }).click();
    await p.locator(".sheet-svg g.note").first().waitFor({ timeout: 15000 });
    await sleep(800);
    await shot(p, "65-review");
    // 사람이 한 음을 고치고, 들어 보고, 새 판으로 저장한다
    const before = await result(fromPdf.id);
    await p.locator(".sheet-svg g.note .notehead").nth(3).click();
    await btn("한 칸 위").click();
    await btn("이 마디 듣기").click();
    await sleep(600);
    await btn("저장").click();
    await p.getByText("2판으로 저장했습니다").waitFor();
    const s2 = await get(`/scores/${fromPdf.id}`), fixed = music(await (await p.context().request.get(`${origin}/api/v1/versions/${s2.version_id}/xml`)).text());
    assert.equal(fixed.filter((n, i) => n !== before[i]).length, 1, "고친 음 하나만 달라짐");
    await p.goto(`${origin}/practice/${fromPdf.id}`);
    await p.locator(".sheet-svg g.note").first().waitFor({ timeout: 15000 });
    await shot(p, "66-converted-practice");
  });

  await step("비스듬히 찍은 사진을 펴서 읽기, 오선 없는 쪽은 이유를 알림", async () => {
    await p.goto(`${origin}/convert/${fromPhoto.id}`);
    await btn("1쪽 변환하기").click();
    await p.getByText("사람이 아직 확인하지 않았으니").waitFor({ timeout: 60000 });
    const got = await result(fromPhoto.id), hit = truth.filter((n, i) => got[i] === n).length;
    console.log(`     사진 인식: ${truth.length}개 가운데 ${hit}개 일치`);
    assert(hit / truth.length > 0.9 && got.length === truth.length, JSON.stringify(got));
    await upload(blank, "글만 있는 쪽");
    const { d } = await saved();
    await p.goto(`${origin}/convert/${d.scores[0].id}`);
    await btn("1쪽 변환하기").click();
    await p.getByText(/오선 악보를 찾지 못했습니다/).first().waitFor({ timeout: 60000 });
    await shot(p, "67-convert-none");
  });

  await step("읽는 도중 취소하면 인식 프로그램까지 멈추고, 다시 맡길 수 있음", async () => {
    await upload(page, "취소 시험곡");
    const { d } = await saved(), id = d.scores[0].id, state = async () => (await get(`/scores/${id}`)).job?.state;
    const alive = () => { try { return execFileSync("pgrep", ["-f", `Audiveris -batch.*${tmp}/omr-`]).toString().trim(); } catch { return ""; } };
    await p.goto(`${origin}/convert/${id}`);
    await btn("1쪽 변환하기").click();
    await until(async () => (await state()) === "running" && alive(), "인식 시작", 20000);
    await btn("취소").click();
    await until(async () => (await state()) === "cancelled", "취소");
    await until(() => !alive() || null, "인식 프로그램 종료", 15000);
    // 작업기가 죽어도 새 작업기가 기한이 지난 일을 이어받는다
    await btn("그대로 다시").click();
    await until(async () => (await state()) === "running" && alive(), "다시 시작", 20000);
    process.kill(-w.pid, "SIGKILL");
    for (const pid of alive().split("\n").filter(Boolean)) try { process.kill(Number(pid), "SIGKILL"); } catch { /* 이미 끝남 */ }
    execFileSync("python3", ["-c", `import sqlite3; c=sqlite3.connect("${tmp}/data/music.db",timeout=5); c.execute("UPDATE conversion_jobs SET lease_until=1 WHERE state='running'"); c.commit()`]); // 90초 기한을 당긴다
    w = worker();
    await until(async () => (await state()) === "review", "이어받아 완료", 60000);
    assert.deepEqual(await result(id), truth);
    assert.equal((await get(`/scores/${id}`)).job.attempt, 2);
  });
  if (w) try { process.kill(-w.pid, "SIGTERM"); } catch { /* 이미 끝남 */ }
  await p.context().close();
};
