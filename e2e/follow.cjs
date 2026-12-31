// 강의별 악보 넣기, 연주 구간 정하기, 박자 맞추기, 따라 하기. run.cjs 가 로그인과 강의 등록을 마친 뒤 부른다
const fs = require("node:fs");
const path = require("node:path");

module.exports = async ({ step, open, login, call, shot, until, sleep, origin, root, assert, lessons }) => {
  const p = await open({ viewport: { width: 1366, height: 768 } });
  await login(p);
  const get = async (url) => (await call(p, "/api/v1" + url)).body;
  const btn = (name, exact = true) => p.getByRole("button", { name, exact });
  const vid = (fn, arg) => p.locator("video").evaluate(fn, arg);
  const seek = async (t) => { await vid((v, x) => { v.currentTime = x; }, t); await until(() => vid((v) => !v.seeking && v.readyState > 1), "이동"); };
  const lesson = lessons.find((l) => l.lesson_no === 2 && l.course_title === "중급");
  const xml = fs.readFileSync(path.join(root, "e2e", "fixtures", "practice.musicxml"));
  let clip;

  await step("강의별 악보: 파일 이름으로 강의를 찾고, 확인한 뒤 넣음", async () => {
    await p.goto(origin + "/lessons");
    await p.getByRole("link", { name: "동영상 관리" }).click();
    await p.getByRole("tab", { name: "강의별 악보 넣기" }).click();
    await p.getByRole("group", { name: "과정" }).getByRole("button", { name: "중급", exact: true }).click();
    await p.locator("input[type=file]").setInputFiles([{ name: "02_1주차2교시_둘째_곡.musicxml", mimeType: "text/xml", buffer: xml }, { name: "모르는_노래.musicxml", mimeType: "text/xml", buffer: Buffer.from(xml.toString().replace("아침 활 연습", "모르는 노래")) }]);
    const box = p.getByRole("region", { name: "미리보기" });
    await box.getByText("2강", { exact: false }).first().waitFor();
    await box.getByText("강의를 골라 주세요").waitFor();
    await shot(p, "70-import-preview");
    assert.equal((await get(`/lessons/${lesson.id}/links`)).filter((l) => l.own && l.score_id).length, 0, "미리보기는 남지 않아야 함");
    await btn("1개 넣기").click();
    await p.getByText("악보 1개를 강의에 이었습니다.").waitFor();
    assert.equal((await get(`/lessons/${lesson.id}/links`)).filter((l) => l.own && l.score_id).length, 1);
  });

  await step("강의 화면에 연주용 악보가 바로 나오고 교재로 바꿀 수 있음", async () => {
    await p.getByRole("link", { name: "강의 열기" }).click();
    await p.locator(".panel .sheet svg, .panel svg g.measure").first().waitFor();
    await sleep(600);
    await shot(p, "71-learn-sheet");
    await btn("교재").click();
    await p.locator(".panel canvas").first().waitFor();
    await btn("연주용 악보").click();
    await p.locator(".panel svg g.measure").first().waitFor();
    await p.locator(".panel").getByRole("link", { name: "연주 구간 정하기" }).click();
  });

  await step("연주 구간의 시작과 끝을 영상에서 정함", async () => {
    await p.getByRole("heading", { name: "새 연주 구간" }).waitFor();
    await until(() => vid((v) => v.readyState > 1), "영상 준비");
    await seek(4);
    await btn("지금을 시작으로").click();
    await seek(14);
    await btn("지금을 끝으로").click();
    await btn("끝 0.1초 늦추기").click();
    assert.equal(await p.getByLabel("시작 시각").inputValue(), "0:04.0");
    assert.equal(await p.getByLabel("끝 시각").inputValue(), "0:14.1");
    await p.getByLabel("끝 시각").fill("0:13"); await p.keyboard.press("Enter");
    await btn("끝 듣기").click();
    await until(() => vid((v) => v.paused && v.currentTime >= 12.9), "끝에서 멈춤", 12000);
    assert((await vid((v) => v.currentTime)) < 13.4, "끝을 지나침");
    await shot(p, "72-clip-editor");
    await btn("저장하고 박자 맞추기").click();
    await p.waitForURL(/\/follow\//);
    clip = (await get("/clips"))[0];
    assert.deepEqual([clip.start_ms, clip.end_ms, clip.anchor.play], [4000, 13000, true]);
  });

  await step("박자 맞추기: 스페이스로 마디마다 눌러 저장", async () => {
    await p.locator(".follow-sheet svg g.measure").first().waitFor();
    await until(() => vid((v) => v.readyState > 1 && Math.abs(v.currentTime - 4) < 0.2), "구간 시작");
    await p.locator(".follow-sheet .lit").first().waitFor(); // 이번에 누를 마디
    await shot(p, "73-sync");
    await p.keyboard.press("Space");
    await until(() => vid((v) => !v.paused && v.currentTime > 4.3), "재생");
    for (let i = 0; i < 9; i++) { await p.keyboard.press("Space"); await sleep(700); }
    await p.getByText("끝까지 맞췄습니다").waitFor();
    await p.locator(".follow-panel").getByRole("button", { name: "저장", exact: true }).click();
    await p.getByText("박자를 저장했습니다.").waitFor();
    const s = (await get("/clips"))[0].anchor.sync;
    assert(s.length === 9 && s.every((x, i) => !i || x[1] > s[i - 1][1]), JSON.stringify(s));
  });

  await step("따라 하기: 구간 안에서 반복하고, 내 차례에는 소리가 꺼짐", async () => {
    await btn("연습 시작").click();
    await until(() => vid((v) => !v.paused && v.currentTime > 5), "재생");
    await p.locator(".follow-sheet .lit").first().waitFor(); // 지금 켜는 음이 악보에 표시됨
    await shot(p, "74-follow");
    await vid((v) => { const s = (window.seen = { back: 0, last: 0, min: 1e9, max: 0, muted: 0, loud: 0 }); setInterval(() => { if (v.seeking || v.paused) return; const t = v.currentTime; if (t < s.last - 0.4) s.back++; s.last = t; s.min = Math.min(s.min, t); s.max = Math.max(s.max, t); if (v.muted) s.muted++; else s.loud++; }, 30); });
    await until(() => p.evaluate(() => window.seen.back >= 1), "처음으로 돌아가기", 15000);
    let s = await p.evaluate(() => window.seen);
    assert(s.min >= 3.8 && s.max < 13.4 && s.muted === 0, JSON.stringify(s));
    await p.getByRole("group", { name: "연습 방법" }).getByRole("button", { name: /듣고 따라/ }).click();
    await p.getByRole("group", { name: "한 번에 들을 길이" }).getByRole("button", { name: "1마디" }).click();
    await p.evaluate(() => { Object.assign(window.seen, { back: 0, last: 0, muted: 0, loud: 0 }); });
    await p.getByText("내 차례", { exact: true }).first().waitFor();
    await shot(p, "75-my-turn");
    await until(() => p.evaluate(() => window.seen.back >= 3 && window.seen.muted > 10 && window.seen.loud > 10), "듣기와 따라 켜기", 15000);
    await btn("일시정지").click();
    await sleep(300);
    assert(await vid((v) => v.paused));
    await btn("돌아가기").click();
  });

  await step("강의, 곡, 동영상 관리에서 따라 하기로 이어지고 휴대전화에서 넘치지 않음", async () => {
    for (const url of ["/videos", `/pieces/${clip.piece_id}`, `/learn/${lesson.id}`]) {
      await p.goto(origin + url);
      if (url.startsWith("/pieces")) await p.getByRole("button", { name: "곡 정보", exact: true }).click();
      await p.locator(`a[href^="/follow/${lesson.id}/${clip.id}"]`).first().waitFor();
    }
    // 강의를 보는 동안에도 연주 구간에서는 악보를 따라간다
    await p.locator(".panel svg g.measure").first().waitFor();
    await seek(6);
    await p.locator(".controls").getByRole("button", { name: "재생", exact: true }).click();
    await p.locator(".panel .lit").first().waitFor();
    const m = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, storageState: await p.context().storageState() });
    for (const [w, h] of [[390, 844], [360, 640], [844, 390]]) {
      await m.setViewportSize({ width: w, height: h });
      for (const [n, url] of [["follow", `/follow/${lesson.id}/${clip.id}`], ["sync", `/follow/${lesson.id}/${clip.id}?sync=1`], ["learn", `/learn/${lesson.id}`], ["videos", "/videos"], ["editor", `/videos?lesson=${lesson.id}&clip=${clip.id}`], ["import", "/videos?tab=scores"]]) {
        await m.goto(origin + url);
        await m.locator(/follow|sync/.test(n) ? ".follow-sheet svg g.measure" : "main").first().waitFor();
        await sleep(500);
        const over = await m.evaluate((w) => Math.max(document.documentElement.scrollWidth, innerWidth) - w, w);
        assert(over <= 0, `${w}x${h} ${n} 가로 넘침 ${over}`);
        await shot(m, `76-${w}x${h}-${n}`);
      }
    }
    await m.context().close();
  });
  await p.context().close();
};
