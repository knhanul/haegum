// 반주 음원: 마디마다 음높이가 다른 음원을 만들어 넣고, 화면에서 맞춘 뒤 연습할 때 실제로 어느 자리의 소리가 언제 울리는지 본다.
const path = require("node:path");
const fs = require("node:fs");

module.exports = async ({ step, open, login, call, shot, until, sleep, origin, root, tmp, assert }) => {
  const RATE = 22050, LEAD = 0.7, SLOW = 1.25;
  // 소리 낸 토막을 모두 적는다: 언제, 몇 초, 어떤 높이로
  const spy = () => {
    window.__heard = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset, ...r) {
      const d = this.buffer.getChannelData(0), sr = this.buffer.sampleRate, a = Math.floor(d.length * 0.3), b = Math.min(d.length, a + Math.floor(sr * 0.15)); let first = -1, last = 0, n = 0;
      for (let i = a + 1; i < b; i++) if (d[i - 1] < 0 && d[i] >= 0) { const x = i - d[i] / (d[i] - d[i - 1]); if (first < 0) first = x; else n++; last = x; }
      window.__heard.push({ when, now: this.context.currentTime, wall: performance.now(), sec: d.length / sr / this.playbackRate.value, hz: n > 2 ? (n * sr * this.playbackRate.value) / (last - first) : 0 });
      return start.call(this, when, offset, ...r);
    };
  };
  const p = await open({ viewport: { width: 1366, height: 768 } });
  await p.addInitScript(spy);
  await login(p);
  await p.locator("main").waitFor();
  const get = async (url) => (await call(p, "/api/v1" + url)).body, btn = (name, exact = true) => p.getByRole("button", { name, exact }), notes = () => p.locator(".sheet-svg g.note").first().waitFor({ timeout: 20000 });
  const go = async (url) => { await p.goto(origin + url); await p.locator("main, .bench").first().waitFor(); };
  let piece, src, bars, song;
  const hz = (v) => 300 + 25 * v;

  await step("반주 음원: 곡에서 음원을 넣는다", async () => {
    await go("/scores/new");
    await p.locator("input[type=file]").first().setInputFiles(path.join(root, "e2e/fixtures/practice.musicxml"));
    await p.getByLabel("곡 이름").fill("반주 있는 곡");
    await btn("등록하기").click();
    await p.waitForURL(/\/pieces\//);
    piece = p.url().split("/").pop(); src = (await get(`/pieces/${piece}`)).scores[0];
    await btn("곡 정보").click(); await p.locator("#songs").getByRole("link", { name: "음원 넣기" }).click();
    await p.getByText("함께 켤 반주를 넣으세요").waitFor();
    await shot(p, "130-song-empty");
    // 연주 차례 하나하나에 다른 높이의 소리를 넣는다. 악보보다 느리게 연주한 음원이다
    const info = JSON.parse(fs.readFileSync(path.join(root, "e2e/fixtures/practice.visits.json"), "utf8"));
    bars = info.map((s) => LEAD + s * SLOW);
    const n = Math.round((bars.at(-1) + 0.5) * RATE), pcm = Buffer.alloc(44 + n * 2);
    pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 2, 4); pcm.write("WAVEfmt ", 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22); pcm.writeUInt32LE(RATE, 24); pcm.writeUInt32LE(RATE * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(n * 2, 40);
    for (let v = 0; v < bars.length - 1; v++) for (let i = Math.round(bars[v] * RATE); i < Math.round(bars[v + 1] * RATE) - 900; i++) { const t = i / RATE - bars[v]; pcm.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz(v) * t) * 14000 * Math.min(1, t / 0.004)), 44 + i * 2); }
    await p.locator("input[type=file]").setInputFiles({ name: "느린 반주.wav", mimeType: "audio/wav", buffer: pcm });
    await p.getByTestId("song-wave").waitFor();
    await notes();
    song = (await get(`/backings?score_id=${src.id}`))[0];
    assert.equal(song.name, "느린 반주"); assert.equal(song.visits, bars.length - 1); assert.deepEqual(song.sync, []);
  });

  await step("반주 음원: 들으며 눌러 마디를 맞추고, 끌어서 고친다", async () => {
    const near = async (want) => { // 지금 울리는 자리가 want 초가 될 때까지 기다린다
      const first = await p.evaluate(() => window.__heard[0]);
      await p.waitForFunction(([w, f]) => performance.now() >= f.wall + (f.when - f.now) * 1000 + w * 1000, [want, first], { polling: 10 });
    };
    await p.evaluate(() => { window.__heard.length = 0; });
    await btn("음원 듣기").click();
    await until(async () => (await p.evaluate(() => window.__heard.length)) > 0, "음원 소리");
    const from = Math.max(0, bars[0] - 1.5);
    for (let v = 0; v < 3; v++) { await near(bars[v] - from + 0.09); await p.keyboard.press("Space"); }
    await btn("일시정지").click();
    await until(async () => (await get(`/backings/${song.id}`)).sync.length === 3, "저절로 저장");
    let s = (await get(`/backings/${song.id}`)).sync;
    s.forEach(([v, ms], i) => { assert.equal(v, i); assert.ok(Math.abs(ms - bars[i] * 1000) < 25, `${i}마디 ${ms} ${bars[i] * 1000}`); });
    await btn("끝자리 맞추기").click();
    await p.getByRole("button", { name: "0.01초 뒤" }).click();
    await until(async () => (await get(`/backings/${song.id}`)).sync.length === 4, "끝자리");
    s = (await get(`/backings/${song.id}`)).sync;
    assert.ok(Math.abs(s[3][1] - bars.at(-1) * 1000) < 120, `끝 ${s[3][1]} ${bars.at(-1) * 1000}`);
    await shot(p, "131-song-match");
    // 마디줄을 끌면 그 마디가 옮겨 간다
    await p.getByRole("button", { name: "처음으로" }).click(); await sleep(300);
    const box = await p.getByTestId("song-wave").boundingBox(), at = (ms, now) => { const span = Math.max(4000, box.width * 9), f = Math.max(-500, now - span * 0.35); return box.x + ((ms - f) / span) * box.width; }, y = box.y + 70, x = at(s[1][1], Math.max(0, s[0][1] - 2000));
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 20, y, { steps: 4 }); await p.mouse.up();
    await until(async () => (await get(`/backings/${song.id}`)).sync[1][1] > s[1][1] + 100, "끌어 옮기기");
    const exact = bars.map((b, i) => [i, Math.round(b * 1000)]);
    await p.evaluate(async ([id, sync]) => { const me = await (await fetch("/api/v1/auth/me")).json(); await fetch(`/api/v1/backings/${id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-csrf-token": me.csrf_token }, body: JSON.stringify({ sync }) }); }, [song.id, exact]);
    await btn("돌아가기").click();
    await p.getByText(`마디 ${exact.length}곳 맞춤`).waitFor();
  });

  const listen = async (url, setup) => {
    await go(url); await notes();
    const only = p.getByRole("checkbox", { name: "악보 소리는 끄고 음원만 듣기" });
    await only.waitFor(); if (!(await only.isChecked())) await only.check();
    const click = p.getByRole("checkbox", { name: "메트로놈 소리" }); if (await click.isChecked()) await click.uncheck();
    await until(async () => !(await p.getByText("음원을 읽는 중입니다").count()), "음원 읽기");
    if (setup) await setup();
    await p.evaluate(() => { window.__heard.length = 0; });
    await btn("연습 시작").click();
  };
  const heard = () => p.evaluate(() => window.__heard.map((h) => ({ ...h })));
  await step("반주 음원: 고른 구간과 빠르기에 맞춰 그 마디의 소리가 높이 그대로 울린다", async () => {
    const info = JSON.parse(fs.readFileSync(path.join(root, "e2e/fixtures/practice.visits.json"), "utf8"));
    await listen(`/practice/${src.id}?from=1&to=2`);
    await until(async () => { const h = await heard(); return h.some((x) => Math.abs(x.hz - hz(2)) < 4); }, "둘째 마디까지", 20000);
    await shot(p, "132-song-practice");
    const h = await heard(), bpm = Number(await p.locator('[aria-label="연습 속도"] [aria-live]').textContent()), base = Number((await p.getByText(/악보에 적힌 빠르기/).textContent()).match(/(\d+)BPM/)[1]), k = bpm / base;
    const one = h.find((x) => Math.abs(x.hz - hz(1)) < 4), two = h.find((x) => Math.abs(x.hz - hz(2)) < 4);
    assert.ok(one && two, JSON.stringify(h));
    assert.ok(h.every((x) => Math.abs(x.hz - hz(1)) < 4 || Math.abs(x.hz - hz(2)) < 4 || !x.hz), "다른 마디의 소리가 섞이지 않는다");
    assert.ok(Math.abs(two.when - one.when - (info[2] - info[1]) / k) < 0.02, `마디 사이 ${two.when - one.when}`);
    // 켜는 중에 느리게 해도 높이가 그대로다
    await p.evaluate(() => { window.__heard.length = 0; });
    for (let i = 0; i < 5; i++) await btn("느리게").click();
    await until(async () => (await heard()).filter((x) => x.sec > 0.4).length > 1, "느린 소리");
    assert.ok((await heard()).filter((x) => x.sec > 0.4).every((x) => [1, 2].some((v) => Math.abs(x.hz - hz(v)) < 5)), JSON.stringify(await heard()));
    await btn("멈춤").click();
    await sleep(300); const n = (await heard()).length; await sleep(700); assert.equal((await heard()).length, n, "멈추면 더 울리지 않는다");
  });

  await step("반주 음원: 조옮김한 만큼 음원도 옮기고, 혼자 켜기에서는 울리지 않는다", async () => {
    await listen(`/practice/${src.id}?from=1&to=2`, async () => { await btn("반음 늘리기").click(); await p.getByText("음원을 1반음 올려 틉니다").waitFor(); });
    await until(async () => (await heard()).some((x) => x.hz), "옮긴 소리");
    const want = hz(1) * 2 ** (1 / 12), got = (await heard()).find((x) => x.hz).hz;
    assert.ok(Math.abs(1200 * Math.log2(got / want)) < 20, `${got} ${want}`);
    await btn("멈춤").click();
    await btn("혼자 켜기").click();
    await p.evaluate(() => { window.__heard.length = 0; });
    await btn("연습 시작").click(); await sleep(4500);
    assert.equal((await heard()).length, 0);
    await btn("멈춤").click();
    await btn("함께 켜기").click();
  });

  await step("반주 음원: 조를 옮긴 첼로판에서도 같은 음원을 그 조로 쓴다", async () => {
    await go(`/arrange/${src.id}?to=cello`); await notes();
    await btn("조옮김 늘리기").click(); await sleep(400);
    await btn("새 악보로 저장").click(); await btn("저장").click();
    await p.waitForURL(/\/practice\//); await notes();
    await p.getByText("음원을 1반음 올려 틉니다").waitFor();
  });

  await step("반주 음원: 휴대전화에서 맞추고, 지우면 파일까지 사라진다", async () => {
    const m = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await login(m);
    await m.goto(`${origin}/song/${src.id}`);
    await m.getByTestId("song-wave").waitFor(); await m.locator(".sheet-svg g.note").first().waitFor();
    await shot(m, "133-song-phone");
    await m.getByRole("button", { name: "맞추기 설정" }).click();
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "옆으로 넘치지 않는다");
    await m.getByRole("button", { name: "이 음원 지우기" }).click();
    await m.getByRole("dialog").getByRole("button", { name: "지우기", exact: true }).click();
    await m.getByText("함께 켤 반주를 넣으세요").waitFor();
    assert.equal((await call(p, `/api/v1/files/${song.file_id}/content`)).status, 404);
    await m.context().close();
  });
};
