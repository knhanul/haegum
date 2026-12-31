// 누니 뮤직 3.0: 일괄 등록, 운지 사전과 추천, 첼로판, MuseScore 저장, 휴대폰 연결, 보면대, 인터넷 없이 보기.
// MSCORE_BIN 에 MuseScore 3.6.2 실행 파일(과 MSCORE_LIB)을 주면 실제로 변환한다. LONG=1 이면 17~24마디를 40에서 70까지 실제 시간으로 켠다.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

module.exports = async ({ step, open, login, call, shot, until, sleep, origin, root, tmp, assert, env, spawnTool, lessons }) => {
  if (!process.env.MSCORE_BIN) { console.log("건너뜀 3.0 작업실: MSCORE_BIN 에 MuseScore 실행 파일이 없습니다"); return; }
  const p = await open({ viewport: { width: 1366, height: 768 } });
  await login(p);
  await p.locator("main").waitFor();
  const get = async (url, who = p) => (await call(who, "/api/v1" + url)).body;
  const send = (method, url, data, who = p) => who.evaluate(async ([method, url, data]) => { const me = await (await fetch("/api/v1/auth/me")).json(); const r = await fetch("/api/v1" + url, { method, headers: { "content-type": "application/json", "x-csrf-token": me.csrf_token }, body: JSON.stringify(data ?? {}) }); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; }, [method, url, data]);
  const go = async (url, who = p) => { await who.goto(origin + url); await who.locator("main, .bench, .stand").first().waitFor(); };
  const btn = (name, who = p, exact = true) => who.getByRole("button", { name, exact });
  const notes = (who = p) => who.locator(".sheet-svg g.note").first().waitFor({ timeout: 20000 });
  const src = env.SCORES_ROOT, tree = () => fs.readdirSync(src, { recursive: true }).sort().map((f) => { const s = fs.statSync(path.join(src, f)); return s.isFile() ? `${f} ${s.size} ${s.mtimeMs} ${crypto.createHash("md5").update(fs.readFileSync(path.join(src, f))).digest("hex")}` : f; }).join("\n");
  const xmlOf = async (v) => (await p.context().request.get(`${origin}/api/v1/versions/${v}/xml`)).text();
  const pitches = (x) => [...x.matchAll(/<note[\s>][\s\S]*?<\/note>/g)].map(([n]) => n.match(/<step>(.)<\/step>/) && 12 * (+n.match(/<octave>(-?\d)/)[1] + 1) + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[n.match(/<step>(.)/)[1]] + Number(n.match(/<alter>(-?\d)/)?.[1] ?? 0)).filter((n) => n !== null);
  const worker = path.join(tmp, "omr-worker-studio");
  execFileSync("go", ["build", "-o", worker, "./cmd/omr-worker"], { cwd: root, stdio: "inherit" });
  const w = spawnTool(worker, [], { OMR_SERVER: origin, OMR_NAME: "studio", TMPDIR: tmp, OMR_BIN: process.env.OMR_BIN ?? "/bin/false", MSCORE_BIN: process.env.MSCORE_BIN, MSCORE_LIB: process.env.MSCORE_LIB ?? "" });
  const before = tree();
  let facts, plain, sample;

  await step("작업실: NAS 악보 폴더를 미리 보고 한꺼번에 등록, 그동안 강의 영상이 바로 나옴", async () => {
    await go("/import");
    await btn("NAS에서 찾기").click();
    await btn("이 폴더에서 찾기").click();
    await p.getByRole("button", { name: /개 등록하기/ }).waitFor({ timeout: 30000 });
    await until(async () => (await p.getByText("읽는 중").count()) === 0, "미리보기");
    await shot(p, "100-import");
    await p.getByRole("button", { name: /개 등록하기/ }).click();
    const video = `${origin}/api/v1/videos/${lessons[0].video.id}/stream`, ms = []; let end = false;
    const watch = (async () => { while (!end) { const t = Date.now(), r = await p.context().request.get(video, { headers: { range: "bytes=0-65535" } }); assert.equal(r.status(), 206); ms.push(Date.now() - t); await sleep(120); } })();
    await p.getByText(/끝남, 28개/).waitFor({ timeout: 90000 });
    end = true; await watch;
    ms.sort((a, b) => a - b); console.log(`     변환하는 동안 영상 첫 64KB: ${ms.length}번, 가운데 ${ms[ms.length >> 1]}ms, 가장 늦은 것 ${ms.at(-1)}ms`);
    assert(ms[Math.floor(ms.length * 0.95)] < 500, "변환 때문에 영상이 늦어짐 " + ms.slice(-5));
    facts = await get("/facts");
    assert.equal(facts.length, 28);
    assert.equal((await get("/pieces")).filter((x) => /시험용|운지를/.test(x.title)).length, 14, "MSCZ 와 MusicXML 은 한 곡으로");
    plain = facts.find((f) => /새 악보/.test(f.title)); sample = facts.find((f) => /87/.test(f.title));
    assert.equal(tree(), before, "원본 폴더가 바뀌면 안 됨");
  });

  await step("작업실: 다시 찾으면 모두 이미 있는 악보", async () => {
    await go("/import");
    await btn("NAS에서 찾기").click();
    await btn("이 폴더에서 찾기").click();
    const id = (await get("/imports"))[0].id;
    const items = await until(async () => { const d = await get(`/imports/${id}`); return d.items.length === 28 && d.items.every((i) => i.verdict !== "") && d.items; }, "다시 살핌", 30000);
    assert.deepEqual([...new Set(items.map((i) => i.verdict))], ["same"]);
    assert.equal((await get("/facts")).length, 28);
  });

  let sys;
  await step("작업실: 뜻을 정하기 전에는 추천하지 않고, 정하면 내 사례로 추천", async () => {
    assert.equal((await get("/fingering/systems")).length, 0, "운지 뜻을 스스로 정하면 안 됨");
    await go("/dictionary");
    await btn("표기 체계 만들기").first().click();
    await p.getByPlaceholder("예: 학원 교재 표기").fill("시험 교재 표기");
    await btn("저장").click();
    await until(async () => (sys = (await get("/fingering/systems"))[0]), "체계 저장");
    assert.equal(sys.cases ?? 0, 0);
    await go("/dictionary?tab=lines");
    await p.getByText("운지 표시", { exact: true }).click();
    await p.getByRole("button", { name: /줄에 정하기/ }).click();
    sys = await until(async () => { const s = (await get("/fingering/systems"))[0]; return s.cases > 1000 && s; }, "사례 색인", 30000);
    await shot(p, "101-dictionary");
    await go("/dictionary");
    await btn("추천 정확도").click();
    await p.getByRole("dialog", { name: /추천 정확도/ }).getByText("견준 곡과 음").first().waitFor({ timeout: 20000 });
    await shot(p, "102-accuracy");
  });

  await step("작업실: 빈 악보에 추천, 일괄 적용, 되돌리기. 추천은 사례로 세지 않음", async () => {
    await go(`/practice/${plain.score_id}?tab=finger`);
    await notes();
    await btn("곡 전체 미리보기").click();
    const b = p.getByRole("button", { name: /충분한 근거만 일괄 적용/ });
    await b.waitFor({ timeout: 20000 });
    const n = Number((await b.innerText()).match(/\((\d+)\)/)[1]);
    assert(n > 20, "근거 있는 음 " + n);
    await shot(p, "103-suggest");
    await b.click();
    await p.getByRole("button", { name: new RegExp(`방금 넣은 ${n}개 되돌리기`) }).waitFor();
    assert.equal((await get("/fingering/systems"))[0].cases, sys.cases, "추천이 스스로 근거가 되면 안 됨");
    await p.getByRole("button", { name: /되돌리기/ }).last().click();
    await until(async () => (await get("/facts")).find((f) => f.score_id === plain.score_id).marked === 0, "묶음 되돌리기");
    await btn("곡 전체 미리보기").click();
    await b.click();
    await p.getByRole("button", { name: /개 되돌리기/ }).waitFor();
  });

  let cello;
  await step("작업실: 첼로판은 선율만 한 옥타브 아래, 조와 반주는 그대로. 저장하면 원본과 따로", async () => {
    await go(`/arrange/${sample.score_id}`);
    await notes();
    await p.getByText("B2~A4").waitFor();
    await shot(p, "104-arrange");
    await btn("새 악보로 저장").click();
    await btn("저장").click();
    await p.waitForURL(/\/practice\//);
    cello = p.url().match(/practice\/([\w-]+)/)[1];
    await notes();
    const a = await xmlOf(sample.version_id), b = await xmlOf((await get(`/scores/${cello}`)).version_id), one = (x, i) => pitches(x.split("<part id=")[i + 1]);
    assert.deepEqual(one(b, 0), one(a, 0).map((m) => m - 12));
    assert.deepEqual(one(b, 1), one(a, 1), "피아노는 그대로");
    assert.equal(b.match(/<fifths>(-?\d+)/)[1], a.match(/<fifths>(-?\d+)/)[1]);
    assert.equal(await xmlOf((await get(`/scores/${sample.score_id}`)).version_id), a, "원본은 그대로");
  });

  await step("작업실: 고친 악보를 MuseScore 파일로 만들고 다시 열어 견줌", async () => {
    await go(`/pieces/${sample.piece_id}`);
    await btn("곡 정보").click(); await p.getByRole("button", { name: /파일 관리$/ }).first().click();
    await p.getByRole("combobox", { name: "파일 형식" }).selectOption("mscz");
    await btn("만들기").click();
    await p.getByText(/다시 열어 비교했/).waitFor({ timeout: 40000 });
    await shot(p, "105-export");
    const [d] = await Promise.all([p.waitForEvent("download"), p.locator("li", { hasText: ".mscz" }).getByRole("link", { name: "받기" }).click()]);
    assert.equal(fs.readFileSync(await d.path()).subarray(0, 2).toString(), "PK");
  });

  // 휴대전화는 다른 로그인으로 들어온다
  const m = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ["microphone"] });
  await login(m);
  await m.locator("main").waitFor();
  await step("작업실: 휴대폰에서 PC 연습을 켜고 멈춤. 끊겼다 이어지면 지금 상태를 다시 받음", async () => {
    await go("/link");
    await btn("연결 코드 만들기").click();
    const code = (await p.getByTestId("pair-code").textContent()).replace(/\D/g, "");
    await go("/link", m);
    await m.getByLabel("연결 번호").fill(code);
    await btn("연결", m).click();
    await m.waitForURL("**/remote");
    await go(`/practice/${sample.score_id}?from=16&to=23`);
    await notes();
    await m.getByText("시험용 87마디").first().waitFor();
    await btn("끝 마디 앞으로", m).click();
    await p.getByText("17~23마디", { exact: true }).first().waitFor();
    await btn("끝 마디 뒤로", m).click();
    await p.getByText("17~24마디", { exact: true }).first().waitFor();
    await m.getByLabel("반주 크기").fill("0.4");
    await until(async () => (await p.getByLabel(/Piano 음량/).first().inputValue()) === "0.4", "반주 크기");
    await btn("재생", m).click();
    await btn("일시정지").waitFor();
    await shot(m, "106-remote");
    await m.context().setOffline(true);
    await sleep(500);
    await btn("일시정지").click();
    await btn("이어서 재생").waitFor();
    await m.context().setOffline(false);
    await btn("재생", m).waitFor({ timeout: 25000 }); // 끊긴 동안 PC 에서 멈춘 것을 따라온다
    // 한 번 쓴 번호로는 다시 들어올 수 없다
    const again = await send("POST", "/remotes/join", { code, name: "다른 기기" }, m);
    assert(again.status >= 400, "쓴 번호 " + again.status);
    await btn("멈춤").click().catch(() => {});
  });

  await step("작업실: 휴대폰으로 PC 보면대를 넘기고, 눕힌 휴대폰의 보면대는 폭에 맞춰 내려 가며 봄", async () => {
    await go(`/stand/${sample.score_id}`);
    const at = (who) => who.locator(".stand-foot [role=status]").first().textContent();
    await until(async () => /^1/.test(await at(p)), "보면대");
    await btn("다음 쪽", m).click();
    await until(async () => !/^1[ ,]/.test(await at(p)), "휴대폰으로 넘김");
    await btn("이전 쪽", m).click();
    await until(async () => /^1/.test(await at(p)), "휴대폰으로 되넘김");
    const l = await open({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    await login(l); await l.locator("main").waitFor(); await go(`/stand/${sample.score_id}`, l);
    await l.locator(".stand-page g.note").first().waitFor({ timeout: 20000 });
    const box = l.getByTestId("stand-pages"), top = () => box.evaluate((e) => e.scrollTop);
    assert((await l.locator(".stand-page").boundingBox()).width > 800, "폭에 맞춤");
    await btn("다음 쪽", l).click(); await until(async () => (await top()) > 100, "내려감");
    assert.match(await at(l), /^1 /, "한 쪽을 다 보기 전에는 넘기지 않음");
    for (let k = 0; k < 12 && /^1 /.test(await at(l)); k++) { await btn("다음 쪽", l).click(); await sleep(450); }
    assert.match(await at(l), /^2 /); assert((await top()) < 5, "다음 쪽은 위에서 시작");
    await l.context().close();
  });

  await step("작업실: 40에서 5씩 70까지 일곱 번 켜고 스스로 멈춤", async () => {
    const d = await get(`/pieces/${sample.piece_id}`);
    await send("PATCH", `/pieces/${sample.piece_id}`, { state: { ...d.state, last: undefined, plan: { mode: "together", rounds: 3, countIn: 1, restSec: 0, bpm: 40, ramp: { on: true, step: 5, target: 70, stop: true }, fade: { on: false, levels: [100] }, chunk: 2, click: true, clickInAnswer: true, record: "none", answerPiano: 0, parts: {} } } });
    await go(`/practice/${sample.score_id}?from=16&to=${process.env.LONG ? 23 : 16}`);
    await notes();
    await p.getByText("모두 7회").waitFor();
    await p.getByText(process.env.LONG ? "17~24마디" : "17마디", { exact: true }).first().waitFor();
    await btn("연습 시작").click();
    const seen = new Set(), end = p.getByRole("dialog", { name: "연습 결과" });
    await until(async () => { if (await end.count()) return true; seen.add(Number((await p.getByRole("group", { name: "연습 속도" }).innerText()).replace(/\D/g, ""))); return false; }, "일곱 번", process.env.LONG ? 330000 : 60000);
    assert.deepEqual([...seen], [40, 45, 50, 55, 60, 65, 70]);
    assert.match(await end.innerText(), /끝까지 7회, 70BPM/);
    await shot(p, "107-ramp");
    await btn("정확했어요").click();
  });

  await step("작업실: 공연 순서, 보면대 넘기기, 필기가 다시 열어도 남음", async () => {
    await go("/setlists");
    await btn("공연 순서 만들기").click();
    await p.getByLabel("공연 이름").fill("봄 발표회");
    for (const q of ["시험용 87", "새 악보"]) {
      await p.getByLabel("넣을 곡 찾기").fill(q);
      await p.locator("ul li button", { hasText: q.includes("87") ? "시험용 87마디" : "운지를 찾을" }).first().click();
      const pick = p.getByLabel("악보 고르기");
      if (await pick.waitFor({ timeout: 1500 }).then(() => true, () => false)) await pick.getByRole("button").first().click();
    }
    await btn("저장").click();
    const set = await until(async () => (await get("/setlists"))[0], "공연 저장");
    const t = await open({ viewport: { width: 1194, height: 834 }, hasTouch: true, storageState: await m.context().storageState() });
    await t.goto(`${origin}/setlists?id=${set.id}`);
    await t.getByRole("link", { name: "보면대에서 열기" }).click();
    await t.locator(".stand-page svg g.note").first().waitFor({ timeout: 20000 });
    const at = () => t.getByRole("status").first().innerText();
    const first = await at();
    await t.keyboard.press("PageDown"); // 블루투스 페달이 보내는 키
    await until(async () => (await at()) !== first, "다음 쪽");
    await t.keyboard.press("PageUp");
    await until(async () => (await at()) === first, "앞 쪽");
    await btn("필기", t).click();
    await btn("손가락으로 쓰기", t).click();
    const c = await t.locator(".stand-page canvas.ink").first().boundingBox();
    await t.mouse.move(c.x + 100, c.y + 100); await t.mouse.down(); for (let i = 1; i < 12; i++) await t.mouse.move(c.x + 100 + i * 12, c.y + 100 + (i % 3) * 8); await t.mouse.up();
    const score = t.url().includes(sample.score_id) ? sample.score_id : (await get(`/setlists/${set.id}`)).items[0].score_id;
    await until(async () => (await get(`/scores/${score}/ink`)).some((x) => x.strokes.length === 1), "필기 저장");
    await shot(t, "108-stand");
    await t.reload();
    await t.locator(".stand-page canvas.ink").first().waitFor();
    await until(() => t.locator(".stand-page canvas.ink").first().evaluate((c) => c.width > 0 && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0)), "남은 필기");
    for (let i = 0; i < 6; i++) { await t.keyboard.press("PageDown"); await sleep(250); }
    await t.getByText("운지를 찾을 새 악보").first().waitFor(); // 마지막 쪽 다음은 다음 곡
    await t.context().close();
  });

  await step("작업실: 저장한 악보는 인터넷 없이 열리고, 로그아웃하면 지워짐", async () => {
    await go(`/pieces/${sample.piece_id}`, m);
    await btn("곡 정보", m).tap(); await m.getByRole("button", { name: /파일 관리$/ }).first().tap();
    await btn("이 기기에 저장", m).tap();
    await m.getByText(/이 기기에 저장했습니다/).waitFor({ timeout: 20000 });
    await m.goto(origin + "/"); await m.locator("main").waitFor(); await sleep(500);
    await m.context().setOffline(true);
    await m.goto(`${origin}/practice/${sample.score_id}`);
    await notes(m);
    await shot(m, "109-offline");
    await m.goto(`${origin}/practice/${plain.score_id}`); // 저장하지 않은 악보
    await sleep(1500);
    assert.equal(await m.locator(".sheet-svg g.note").count(), 0);
    await m.context().setOffline(false);
    await go("/settings?tab=account", m);
    await btn("로그아웃", m).tap();
    await m.waitForURL(/\/login/);
    assert.deepEqual(await m.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (/\/api\//.test(r.url)) out.push(r.url); return out; }), [], "로그아웃 뒤 남은 악보");
  });

  await step("작업실: NAS 폴더가 끊겨도 악보는 지워지지 않고 연습할 수 있음", async () => {
    fs.renameSync(src, src + "-off");
    try {
      await send("POST", "/watches/scan");
      await sleep(1500);
      assert.equal((await get("/facts")).filter((f) => !f.arranged).length, 28);
      await go(`/practice/${sample.score_id}`);
      await notes();
    } finally { fs.renameSync(src + "-off", src); }
    assert.equal(tree(), before, "원본 폴더가 바뀌면 안 됨");
  });

  await step("작업실: PC 와 태블릿 크기에서 화면이 넘치지 않음", async () => {
    const bad = [];
    for (const [w, h] of [[1366, 768], [1920, 1080], [834, 1194], [1194, 834]]) {
      await p.setViewportSize({ width: w, height: h });
      for (const u of ["/", "/arrange", "/tune", "/jangdan", "/scores", "/import", "/dictionary", "/dictionary?tab=cases", "/setlists", "/drills", "/record", "/link", "/capture", "/settings", `/pieces/${sample.piece_id}`, `/arrange/${sample.score_id}`, `/practice/${sample.score_id}?tab=finger`, `/stand/${sample.score_id}`]) {
        await go(u);
        await sleep(/practice|stand|arrange/.test(u) ? 900 : 250);
        const over = await p.evaluate((w) => ({ x: document.documentElement.scrollWidth - w, cut: [...document.querySelectorAll("button, .btn, h1")].filter((e) => e.checkVisibility() && !e.closest(".strip, .rows, .scroll, .tabs") && (e.getBoundingClientRect().right > w + 1 || (e.matches(".btn") && e.scrollWidth > e.clientWidth + 2))).map((e) => e.textContent.slice(0, 20)) }), w);
        if (over.x > 0 || over.cut.length) bad.push(`${w}x${h} ${u} ${JSON.stringify(over)}`);
      }
    }
    assert.deepEqual(bad, []);
  });
  try { process.kill(-w.pid, "SIGTERM"); } catch { /* 이미 끝남 */ }
  await m.context().close();
  await p.context().close();
};
