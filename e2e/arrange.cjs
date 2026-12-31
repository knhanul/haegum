// 다른 악기로 편곡: 열두 악기를 화면에서 골라 저장하고, 저장한 악보의 실제 음과 마디 길이를 원본과 견준다.
// MSCORE_BIN 이 있으면 저장한 판을 모두 MuseScore 파일로 만들고 다시 열어 비교한다.
const path = require("node:path");
const { execFileSync } = require("node:child_process");

module.exports = async ({ step, open, login, call, shot, until, sleep, origin, root, tmp, assert, spawnTool }) => {
  const p = await open({ viewport: { width: 1366, height: 768 } });
  await login(p);
  await p.locator("main").waitFor();
  const get = async (url) => (await call(p, "/api/v1" + url)).body;
  const send = (method, url, data) => p.evaluate(async ([method, url, data]) => { const me = await (await fetch("/api/v1/auth/me")).json(); const r = await fetch("/api/v1" + url, { method, headers: { "content-type": "application/json", "x-csrf-token": me.csrf_token }, body: JSON.stringify(data ?? {}) }); return { status: r.status, body: await r.json().catch(() => null) }; }, [method, url, data]);
  const go = async (url) => { await p.goto(origin + url); await p.locator("main, .bench").first().waitFor(); };
  const btn = (name, exact = true) => p.getByRole("button", { name, exact });
  const notes = () => p.locator(".sheet-svg g.note").first().waitFor({ timeout: 20000 });
  const xmlOf = async (v) => (await p.context().request.get(`${origin}/api/v1/versions/${v}/xml`)).text();
  const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  /** 파트마다 실제로 울리는 음과 마디 길이. 이조 악기는 적힌 음에 transpose 를 더한다 */
  const read = (x) => { const names = [...x.matchAll(/<part-name[^>]*>([^<]*)</g)].map((m) => m[1]); return x.split(/<part id=/).slice(1).map((t, i) => { let up = 0, div = 1; const midis = [], bars = []; for (const m of t.split("<measure ").slice(1)) { const tr = m.match(/<transpose>([\s\S]*?)<\/transpose>/); if (tr) up = Number(tr[1].match(/<chromatic>(-?\d+)/)[1]) + 12 * Number(tr[1].match(/<octave-change>(-?\d+)/)?.[1] ?? 0); div = Number(m.match(/<divisions>(\d+)/)?.[1] ?? div); let at = 0, top = 0; for (const [e] of m.matchAll(/<(note|backup|forward)[\s>][\s\S]*?<\/\1>/g)) { const d = Number(e.match(/<duration>(\d+)/)?.[1] ?? 0); if (e.startsWith("<backup")) at -= d; else if (!/<chord\/>/.test(e)) at += d; top = Math.max(top, at); const s = e.match(/<step>(.)/); if (s && !/<grace/.test(e)) midis.push(12 * (Number(e.match(/<octave>(-?\d)/)[1]) + 1) + SEMI[s[1]] + Number(e.match(/<alter>(-?\d)/)?.[1] ?? 0) + up); } bars.push(top / div); } return { name: names[i], midis, bars }; }); };
  let piece, src, base;
  await step("편곡: 메뉴에서 악기를 고르고 곡을 연다", async () => {
    await go("/scores/new");
    await p.locator("input[type=file]").first().setInputFiles(path.join(root, "e2e/fixtures/practice.musicxml"));
    await p.getByLabel("곡 이름").fill("편곡할 곡");
    await btn("등록하기").click();
    await p.waitForURL(/\/pieces\//);
    piece = p.url().split("/").pop(); src = (await get(`/pieces/${piece}`)).scores[0]; base = read(await xmlOf(src.version_id));
    await p.getByRole("navigation", { name: "메뉴" }).getByRole("link", { name: "편곡" }).click();
    await p.getByRole("button", { name: /^비올라/ }).click();
    await p.getByRole("row", { name: /편곡할 곡/ }).getByRole("link", { name: "편곡하기" }).click();
    await p.waitForURL(/\/arrange\/.*to=viola/);
    await notes();
    assert.equal(await p.getByRole("combobox", { name: "악기", exact: true }).inputValue(), "viola");
    await shot(p, "120-arrange-viola");
  });

  const made = [], tab = (n) => p.getByRole("tab", { name: n }).click();
  const all = [["haegum", "해금"], ["cello", "첼로"], ["violin", "바이올린"], ["viola", "비올라"], ["flute", "플루트"], ["recorder", "리코더 (소프라노)"], ["altosax", "알토 색소폰"], ["tenorsax", "테너 색소폰"], ["piano", "피아노"], ["voice", "노래"], ["guitar", "기타 (타브)"]];
  const save = async () => { await btn("새 악보로 저장").click(); await btn("저장").click(); await p.waitForURL(/\/(practice|edit)\//); const id = p.url().match(/\/(?:practice|edit)\/([\w-]+)/)[1], s = await get(`/scores/${id}`); await notes(); return { s, xml: await xmlOf(s.version_id) }; };
  for (const [id, name] of all) await step(`편곡: ${name}판을 만들어 저장하고 연습 화면에서 연다`, async () => {
    await go(`/arrange/${src.id}?to=${id}`);
    await notes();
    await tab("연주 후보");
    const take = btn("보이는 후보 모두 넣기"), some = ["cello", "violin", "viola", "flute", "recorder", "altosax", "tenorsax", "voice", "guitar"].includes(id);
    assert.equal(await take.count(), some ? 1 : 0);
    if (["recorder", "altosax"].includes(id)) { await p.getByText(/따로 숨 쉴 곳이 필요하지 않습니다/).waitFor(); for (let i = 0; i < 8 && await take.isDisabled(); i++) await btn("한 숨에 부는 길이 줄이기").click(); }
    if (some) { await take.click(); await until(async () => /남은 후보 0개/.test(await p.getByTestId("hint-count").textContent()), "후보 넣기"); }
    await sleep(500);
    await shot(p, `121-${id}`);
    const { s, xml } = await save(), r = read(xml), o = r[0];
    assert.equal(s.instrument, id);
    assert.equal(o.name, name);
    if (id === "piano") {
      assert.match(xml, /<staves>2<\/staves>/);
      assert.deepEqual([...o.midis].sort((a, b) => a - b), [...base[0].midis, ...base[1].midis].sort((a, b) => a - b), "양손에 원본의 음이 모두");
    } else {
      const d = o.midis[0] - base[0].midis[0];
      assert.equal(Math.abs(d % 12), 0, "옥타브만 옮긴다");
      assert.deepEqual(o.midis, base[0].midis.map((m) => m + d));
      assert.deepEqual(r.at(-1).midis, base[1].midis, "반주는 그대로");
    }
    assert.deepEqual(o.bars, base[0].bars, "마디 길이");
    if (["cello", "violin", "viola"].includes(id)) assert.match(xml, /<fingering[\s\S]*<(up|down)-bow|<(up|down)-bow[\s\S]*<fingering/);
    if (["flute", "recorder", "altosax", "tenorsax", "voice"].includes(id)) assert.match(xml, /<breath-mark/);
    if (!["haegum", "cello", "violin", "viola"].includes(id)) assert.doesNotMatch(xml, /<(up|down)-bow/);
    if (id === "guitar") assert.match(xml, /<string>\d<\/string>\s*<fret>/);
    made.push({ id, name, s, xml });
  });
  await step("편곡: 원본은 바뀌지 않고, 편곡 메뉴에 만든 판이 모인다", async () => {
    assert.equal((await get(`/scores/${src.id}`)).version_id, src.version_id);
    assert.deepEqual(read(await xmlOf(src.version_id)), base);
    await go("/arrange?to=cello");
    await p.getByRole("row", { name: /편곡할 곡/ }).getByRole("link", { name: /첼로판$/ }).waitFor();
  });

  await step("편곡: 후보를 하나만 넣으면 하나만 적히고, 조를 옮기면 넣은 운지를 비운다", async () => {
    await go(`/arrange/${src.id}?to=cello`); await notes(); await tab("연주 후보");
    await p.getByTestId("hints").getByRole("button", { name: "넣기" }).first().click();
    await p.getByText(/넣은 것 1개/).waitFor();
    await tab("악기와 높이"); await btn("조옮김 늘리기").click();
    await p.getByText(/넣었던 운지 1개를 비웠습니다/).waitFor();
    await tab("연주 후보"); await p.getByText(/넣은 것 0개/).waitFor();
  });
  await step("편곡: 쉬운 판에서 고른 마디만 원래대로, 새 성부와 빈 성부는 이름표를 달고 저장하면 적는 화면으로", async () => {
    await go(`/arrange/${src.id}?to=violin`); await notes(); await tab("성부");
    await p.getByRole("combobox", { name: "난이도" }).selectOption("easy");
    const eased = p.getByTestId("eased").getByRole("listitem"), n = await eased.count();
    if (n) { await eased.first().getByRole("button", { name: "원래대로" }).click(); await eased.first().getByRole("button", { name: "쉽게" }).waitFor(); }
    await p.getByLabel("3도 아래 성부").check();
    await btn("다른 악보에서 가져오기").click();
    const d = p.getByRole("dialog", { name: "성부 가져오기" });
    await d.getByRole("button", { name: "편곡할 곡" }).click(); await d.getByRole("button", { name: /첼로판/ }).first().click(); await d.getByRole("button", { name: /^첼로/ }).click();
    await btn("빈 성부 두기").click();
    const list = await p.getByTestId("made").getByRole("listitem").allInnerTexts();
    for (const w of ["원본 선율", "새로 쓴 성부", "가져온 성부", "직접 적을 성부"]) assert(list.some((t) => t.includes(w)), w);
    await shot(p, "122-voices");
    const { s, xml } = await save(), r = read(xml);
    assert.match(p.url(), /\/edit\//);
    assert.deepEqual(r.map((x) => x.name), ["바이올린", "3도 아래 성부", "첼로", "새 성부 1", "반주"]);
    for (const x of r) assert.deepEqual(x.bars, base[0].bars, x.name);
    made.push({ id: "ensemble", name: "합주", s, xml });
  });
  await step("편곡: 피아노를 한 파트에서 높이로 나누고, 헷갈리는 음은 손을 바꾼다", async () => {
    await go(`/arrange/${src.id}?to=piano`); await notes(); await tab("성부");
    await p.getByRole("combobox", { name: "양손 나누기" }).selectOption("self");
    for (let i = 0; i < 12; i++) await btn("오른손이 시작하는 음 올리기").click();
    await p.getByLabel("큰보표 하나로 묶기").uncheck();
    const near = p.getByTestId("near").getByRole("listitem");
    await near.first().waitFor();
    await near.first().getByRole("button", { name: "왼손" }).click();
    await shot(p, "123-hands");
    const { s, xml } = await save(), r = read(xml);
    assert.deepEqual(r.slice(0, 2).map((x) => x.name), ["피아노 오른손", "피아노 왼손"]);
    assert.deepEqual([...r[0].midis, ...r[1].midis].sort((a, b) => a - b), [...base[0].midis].sort((a, b) => a - b));
    made.push({ id: "hands", name: "양손", s, xml });
  });
  await step("편곡: 목록에 없는 악기를 더해 저장하고, 다시 열어도 남아 있다", async () => {
    await go(`/arrange/${src.id}?to=guitar`); await notes();
    await p.getByRole("combobox", { name: "악기", exact: true }).selectOption("+");
    const d = p.getByRole("dialog", { name: "악기 더하기" });
    await d.getByLabel("악기 이름").fill("만돌린");
    await d.getByRole("button", { name: "높은 줄 빼기" }).click(); await d.getByRole("button", { name: "높은 줄 빼기" }).click();
    await d.getByRole("button", { name: "저장" }).click();
    await p.getByText("만돌린 편곡").waitFor(); await notes();
    const { s, xml } = await save();
    assert.match(s.instrument, /^own-/); assert.match(xml, /<staff-lines>4</);
    made.push({ id: "own", name: "만돌린", s, xml });
    await sleep(1200);
    await go("/arrange"); await p.getByRole("button", { name: /^만돌린/ }).waitFor();
  });

  if (process.env.MSCORE_BIN) {
    const worker = path.join(tmp, "omr-worker-arrange");
    execFileSync("go", ["build", "-o", worker, "./cmd/omr-worker"], { cwd: root, stdio: "inherit" });
    const w = spawnTool(worker, [], { OMR_SERVER: origin, OMR_NAME: "arrange", TMPDIR: tmp, OMR_BIN: process.env.OMR_BIN ?? "/bin/false", MSCORE_BIN: process.env.MSCORE_BIN, MSCORE_LIB: process.env.MSCORE_LIB ?? "" });
    await step("편곡: 모든 판을 MuseScore 파일로 만들고 다시 열어 견준다", async () => {
      for (const m of made) assert((await send("POST", "/exports", { version_id: m.s.version_id, format: "mscz", settings: "", xml: "" })).status < 300, m.name);
      const bad = [];
      for (const m of made) { let j; await until(async () => { j = (await get(`/exports?score_id=${m.s.id}`))[0]; return ["done", "failed"].includes(j?.state); }, `${m.name} 내보내기`, 60000); const r = j.report; if (j.state !== "done" || !r.ok) bad.push(`${m.name}: ${j.state} ${j.message} ${JSON.stringify(r).slice(0, 300)}`); }
      assert.deepEqual(bad, []);
    });
    try { process.kill(-w.pid, "SIGTERM"); } catch { /* 이미 끝남 */ }
  }
  await step("편곡: 저장한 편곡을 그때 설정 그대로 다시 열고, 고쳐서 새 판으로 쌓는다", async () => {
    await go(`/arrange/${src.id}?to=violin`);
    await notes();
    await btn("조옮김 늘리기").click();
    await tab("성부");
    await p.getByRole("checkbox", { name: /3도/ }).first().check();
    await btn("다른 악보에서 가져오기").click();
    await p.getByRole("dialog").getByRole("button", { name: "편곡할 곡" }).click();
    await p.getByRole("dialog").locator("li button").first().click();
    await p.getByRole("dialog").locator("li button").first().click();
    await tab("연주 후보");
    await btn("보이는 후보 모두 넣기").click();
    await sleep(500);
    const { s, xml } = await save(), kept = await get(`/arrangements/${s.id}`);
    assert.equal(kept.settings.spec.key, 1);
    assert.ok(!JSON.stringify(kept.settings).includes("score-partwise"), "가져온 악보는 판 번호만 적는다");
    await go(`/pieces/${piece}`);
    await p.locator(`a[href="/arrange/${s.id}/again"]`).click();
    await notes();
    assert.equal(await p.getByRole("combobox", { name: "악기", exact: true }).inputValue(), "violin");
    await p.getByText(`${s.title} 고치는 중`).waitFor();
    await shot(p, "125-again");
    // 아무것도 바꾸지 않고 저장하면 음표 하나 다르지 않다
    const over = async (name) => { await btn("저장").first().click(); const d = p.getByRole("dialog"); await d.getByText("새 판으로 쌓입니다").waitFor(); if (name) await d.getByLabel("이름").fill(name); await d.getByRole("button", { name: "저장", exact: true }).click(); await p.waitForURL(new RegExp(`/practice/${s.id}`)); return get(`/scores/${s.id}`); };
    const two = await over();
    assert.equal(two.version_no, 2);
    assert.equal(await xmlOf(two.version_id), xml);
    await go(`/arrange/${s.id}/again`);
    await notes();
    await btn("선율 옥타브 늘리기").click();
    const three = await over("바이올린 높은 판"), high = read(await xmlOf(three.version_id));
    assert.equal(three.version_no, 3); assert.equal(three.title, "바이올린 높은 판");
    assert.deepEqual(high[0].midis, read(xml)[0].midis.map((m) => m + 12));
    // 원본에 새 판이 생기면 알리고, 고르기 전에는 편곡할 때의 원본으로 연다
    const raw = await xmlOf(src.version_id);
    assert.equal((await send("POST", `/scores/${src.id}/versions`, { xml: raw, origin: "edit", parent_id: src.version_id, reviewed: true })).status, 201);
    await go(`/arrange/${s.id}/again`);
    await notes();
    await btn("새 원본에 이 설정 쓰기").click();
    await p.getByText("그사이 새 판이").waitFor({ state: "detached" }).catch(() => {});
    await until(async () => !(await btn("새 원본에 이 설정 쓰기").count()), "새 원본");
    await notes();
    const four = await over();
    assert.notEqual(four.arranged_from, src.version_id);
    // 설정을 다 적지 않던 때의 편곡도 되살릴 수 있는 만큼 연다
    const old = await send("POST", "/arrangements", { version_id: src.version_id, title: "옛 첼로판", instrument: "cello", shift: -12, xml: raw, settings: { profile: "cello", sound: -12, clef: "T", write: 0, timbre: 42, parts: [], moveAll: true, level: "same" } });
    await go(`/arrange/${old.body.id}/again`);
    await notes();
    await p.getByText("설정을 모두 적어 두기 전에").waitFor();
    assert.equal(await p.getByRole("combobox", { name: "음자리표" }).inputValue(), "T");
  });
  await p.context().close();
};
