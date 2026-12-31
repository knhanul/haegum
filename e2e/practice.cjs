// 악보, 연습, 녹음, 기초연습 시나리오. run.cjs 가 로그인과 강의 등록을 마친 뒤 부른다
const fs = require("node:fs");
const path = require("node:path");

/** 마이크를 정해진 소리로 바꾸고, 실제로 예약한 소리와 나간 소리의 크기를 잴 수 있게 한다 */
function instrument() {
  const log = (window.__sounds = []), real = AudioNode.prototype.connect;
  for (const C of [AudioBufferSourceNode, OscillatorNode]) {
    const start = C.prototype.start, stop = C.prototype.stop;
    C.prototype.start = function (when = 0, ...r) { this.__e = { type: C.name, when, at: this.context.currentTime, rate: this.playbackRate?.value, len: this.buffer?.duration, end: null }; if (!this.context.__mic) log.push(this.__e); return start.call(this, when, ...r); };
    C.prototype.stop = function (when = 0) { if (this.__e) this.__e.end = Math.max(when, this.context.currentTime); return stop.call(this, when); };
  }
  AudioNode.prototype.connect = function (to, ...r) {
    if (to instanceof AudioDestinationNode && !this.context.__mic && !(this.context instanceof OfflineAudioContext)) { const a = (window.__out = this.context.createAnalyser()); a.fftSize = 2048; real.call(this, a); window.__ctx = this.context; }
    return real.call(this, to, ...r);
  };
  window.__rms = () => { if (!window.__out) return 0; const x = new Float32Array(2048); window.__out.getFloatTimeDomainData(x); return Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length); };
  const m = (window.__mic = { hz: 0, open: 0, deny: false, tracks: [] });
  navigator.mediaDevices.getUserMedia = async () => {
    if (m.deny) throw new DOMException("no", "NotAllowedError");
    if (m.loop) { const c = window.__ctx, d = c.createDelay(1), to = c.createMediaStreamDestination(); d.delayTime.value = m.loop; window.__out.connect(d); real.call(d, to); return to.stream; } // 스피커에서 나간 소리가 늦게 돌아오는 마이크
    const c = (m.ctx ??= Object.assign(new AudioContext(), { __mic: true })); await c.resume();
    if (!m.dest) { m.dest = c.createMediaStreamDestination(); m.osc = c.createOscillator(); m.osc.type = "sawtooth"; m.gain = c.createGain(); m.gain.gain.value = 0; m.osc.connect(m.gain); m.gain.connect(m.dest); m.osc.start(); }
    m.set = (hz) => { m.hz = hz; m.gain.gain.setTargetAtTime(hz ? 0.25 : 0, c.currentTime, 0.004); if (hz) m.osc.frequency.setValueAtTime(hz, c.currentTime); };
    m.set(m.hz);
    const s = m.dest.stream.clone(); m.open++;
    for (const t of s.getTracks()) { const stop = t.stop.bind(t); m.tracks.push(t); t.stop = () => { m.open--; stop(); }; }
    return s;
  };
}

module.exports = async ({ step, open, login, call, shot, until, sleep, origin, root, tmp, assert, lessons }) => {
  const p = await open({ viewport: { width: 1366, height: 768 } });
  await p.context().addInitScript(instrument);
  await login(p);
  const send = (method, url, data) => p.evaluate(async ([method, url, data]) => { const me = await (await fetch("/api/v1/auth/me")).json(); const r = await fetch("/api/v1" + url, { method, headers: { "content-type": "application/json", "x-csrf-token": me.csrf_token }, body: JSON.stringify(data ?? {}) }); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; }, [method, url, data]);
  const get = async (url) => (await call(p, "/api/v1" + url)).body;
  const go = async (url) => { await p.goto(origin + url); await p.locator("main, .bench").first().waitFor(); };
  const btn = (name, exact = true) => p.getByRole("button", { name, exact });
  const fixture = (n) => path.join(root, "e2e", "fixtures", n);
  let piece, score;

  await step("첫 방문 홈과 메뉴", async () => {
    await go("/");
    assert.deepEqual((await p.getByRole("navigation", { name: "메뉴" }).getByRole("link").allInnerTexts()).map((t) => t.trim()), ["이어하기", "악보실", "편곡", "녹음", "연습일지", "조율·메트로놈", "강의실과 교재", "기초연습", "장단", "운지 사전", "휴대폰 연결", "설정"]);
    await sleep(300);
    await shot(p, "20-home-first");
  });

  await step("기존 강의 악보가 곡 단위로 옮겨짐", async () => {
    await go("/scores");
    await sleep(400);
    await shot(p, "21-library");
    const list = await get("/pieces");
    assert(list.length >= 2, "곡 " + list.length);
  });

  await step("MusicXML 등록", async () => {
    await go("/scores/new");
    await shot(p, "22-upload");
    await p.locator("input[type=file]").first().setInputFiles(fixture("practice.musicxml"));
    await p.getByText("practice.musicxml").waitFor();
    await shot(p, "23-upload-picked");
    await p.getByLabel("곡 이름").fill("아침 활 연습");
    await btn("등록하기").click();
    await p.waitForURL(/\/pieces\//);
    piece = p.url().split("/").pop();
    const d = await get(`/pieces/${piece}`);
    score = d.scores[0];
    assert(score.version_id, "바로 연주할 수 있어야 함");
    await p.locator("g.note").first().waitFor();
    await shot(p, "24-piece");
  });

  const sounds = () => p.evaluate(() => window.__sounds.filter((s) => s.end === null || s.end > s.when + 0.005).map((s) => ({ ...s }))); // 거둔 예약은 뺀다
  const clear = () => p.evaluate(() => { window.__sounds.length = 0; });
  const loud = async (ms = 600) => { let m = 0; for (const end = Date.now() + ms; Date.now() < end; ) { m = Math.max(m, await p.evaluate(() => window.__rms())); await sleep(40); } return m; };

  await step("악보 화면이 어떤 창 높이에서도 떨리지 않음", async () => {
    await go(`/practice/${score.id}`);
    await p.locator(".bench-sheet svg g.measure").first().waitFor();
    const shaky = [];
    for (let h = 420; h <= 1000; h += 20) {
      await p.setViewportSize({ width: 1920, height: h });
      await sleep(350); // 바뀐 크기로 한 번 그리는 것은 정상
      const n = await p.evaluate(async () => { let n = 0; const box = document.querySelector(".bench-sheet"), o = new MutationObserver((l) => { n += l.length; }); o.observe(box, { childList: true, subtree: true }); await new Promise((r) => setTimeout(r, 450)); o.disconnect(); return n; });
      if (n) shaky.push(`${h}px ${n}회`);
    }
    await p.setViewportSize({ width: 1366, height: 768 });
    assert.deepEqual(shaky, []);
  });

  await step("악보 연습: 재생하면 실제 피아노 음원이 정해진 시각에 나옴", async () => {
    await go(`/practice/${score.id}`);
    await p.locator(".sheet-svg g.note").first().waitFor({ timeout: 20000 });
    await sleep(500);
    await shot(p, "25-practice");
    assert.equal(await loud(200), 0, "시작 전에는 조용해야 함");
    await btn("연습 시작").click();
    await until(async () => (await sounds()).some((s) => s.len > 2), "피아노 음원");
    const max = await loud(2500);
    assert(max > 0.01, `나간 소리 크기 ${max}`);
    await until(() => p.locator(".sheet-svg .lit").count(), "현재 음 강조");
    await shot(p, "26-playing");
    await btn("일시정지").click();
    await sleep(500);
    const a = (await sounds()).length;
    assert((await loud(400)) < 0.002, "일시정지 뒤 남은 소리");
    assert.equal((await sounds()).length, a, "일시정지 뒤 새 소리");
    await btn("이어서 재생").click();
    await until(async () => (await sounds()).length > a, "이어서 재생");
    await btn("멈춤").click();
    await sleep(400);
    assert((await loud(400)) < 0.002, "멈춘 뒤 남은 소리");
  });

  const plan = async (patch, state = {}) => { const d = await get(`/pieces/${piece}`); await send("PATCH", `/pieces/${piece}`, { state: { ...d.state, last: undefined, plan: { mode: "together", rounds: 3, countIn: 2, restSec: 1, bpm: 0, ramp: { on: false, step: 5, target: 0 }, fade: { on: false, levels: [100, 70, 40, 15, 0] }, chunk: 2, click: true, clickInAnswer: true, record: "none", answerPiano: 0, parts: {}, ...patch }, ...state } }); };
  const ready = async (query = "?from=1&to=1") => { await go(`/practice/${score.id}${query}`); await p.locator(".sheet-svg g.note").first().waitFor({ timeout: 20000 }); };
  const bpm = () => p.getByRole("group", { name: "연습 속도" }).innerText().then((s) => Number(s.replace(/\D/g, "")));

  await step("5회 연습: 회차마다 빨라지고 목표에서 멈추며 피아노가 줄어듦", async () => {
    await plan({ rounds: 5, bpm: 200, ramp: { on: true, step: 30, target: 270 }, fade: { on: true, levels: [100, 70, 40, 15, 0] }, restSec: 0, countIn: 1 });
    await ready();
    await clear();
    await btn("연습 시작").click();
    const seen = new Set();
    await until(async () => { if (await p.getByRole("dialog", { name: "연습 결과" }).count()) return true; seen.add(await bpm()); return false; }, "5회 끝", 25000);
    assert.deepEqual([...seen], [200, 230, 260, 270], [...seen].join());
    assert.match(await p.getByRole("dialog", { name: "연습 결과" }).innerText(), /끝까지 5회, 270BPM/);
    await btn("정확했어요").click();
    const list = await sounds(), notes = list.filter((s) => s.len > 2);
    // 다섯째 회는 피아노 0% 이므로 앞 네 회의 음만 있어야 한다
    assert(notes.length % 4 === 0 && notes.length > 0, `피아노 음 ${notes.length}`);
    await shot(p, "27-summary");
    await sleep(300);
    const s = (await get("/practice/sessions?limit=5"))[0];
    await until(async () => { const x = (await get("/practice/sessions?limit=5"))[0]; return x.rounds === 5 && x.bpm === 270 && x.accurate === true; }, "연습 기록");
    assert(s.active_ms < 25000);
  });

  await step("듣고 따라 하기: 따라 켤 때는 피아노가 전혀 나지 않음", async () => {
    await plan({ mode: "answer", rounds: 1, bpm: 160, chunk: 1, click: false, clickInAnswer: false });
    await ready("?from=1&to=2");
    await clear();
    await btn("연습 시작").click();
    await until(async () => /따라|내 차례|켜/.test(await p.locator(".bench-bar").innerText()) && (await p.evaluate(() => window.__sounds.length)) > 0, "시범");
    await until(() => p.getByRole("dialog", { name: "연습 결과" }).count(), "끝", 20000);
    const n = (await sounds()).filter((s) => s.len > 2), gaps = n.slice(1).map((s, i) => s.when - n[i].when);
    assert(Math.max(...gaps) > 1.4, `응답 구간이 비어 있어야 함 ${Math.max(...gaps).toFixed(2)}초`);
    const inMeasure = n.filter((s) => s.when < n[0].when + 1.5 - 0.01).length;
    assert(inMeasure >= 4, "시범 음 " + inMeasure);
  });

  await step("연주 중 속도 변경, 마디 이동, 탭 숨김 뒤 남은 소리 없음", async () => {
    await plan({ rounds: 0, bpm: 100, countIn: 0 });
    await ready("?from=0&to=6");
    await btn("연습 시작").click();
    await sleep(700);
    await p.getByRole("button", { name: "빠르게" }).click();
    await until(async () => (await bpm()) === 102, "속도");
    await p.keyboard.press("PageDown"); // 블루투스 페달이 보내는 키
    await sleep(400);
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await sleep(500);
    assert((await loud(400)) < 0.002);
    await p.getByText("화면이 가려져 멈췄습니다").waitFor();
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); });
  });

  await step("마이크: 맞춰 켜면 음정이 나오고, 소리가 없으면 판단하지 않음", async () => {
    await plan({ mode: "alone", rounds: 1, bpm: 70, countIn: 2, click: false });
    await ready("?from=5&to=6&tab=pitch");
    // 악보의 음을 그대로 켜는 연주자를 흉내 낸다. 강조된 음의 높이를 20센트 높게 낸다
    const xml = await p.evaluate(async (v) => (await (await fetch(`/api/v1/versions/${v}/xml`)).text()), score.version_id);
    const midi = Object.fromEntries(await p.evaluate((xml) => [...new DOMParser().parseFromString(xml, "text/xml").querySelectorAll("part:first-of-type note")].filter((n) => n.querySelector("pitch")).map((n) => [n.getAttribute("id"), 12 * (Number(n.querySelector("octave").textContent) + 1) + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[n.querySelector("step").textContent] + Number(n.querySelector("alter")?.textContent ?? 0)]), xml));
    await p.evaluate((midi) => { const f = () => { const id = [...document.querySelectorAll(".sheet-svg .lit")].map((e) => e.id).find((x) => midi[x] !== undefined); window.__mic.set?.(id ? 440 * 2 ** ((midi[id] - 69) / 12 + 20 / 1200) : 0); window.__play = requestAnimationFrame(f); }; f(); }, midi);
    await btn("연습 시작").click();
    await sleep(3500);
    await shot(p, "28-pitch");
    await until(() => p.getByRole("dialog", { name: "연습 결과" }).count(), "끝", 20000);
    const text = await p.getByRole("dialog", { name: "연습 결과" }).innerText();
    const c = Number(text.match(/가운데 값 (\d+)센트/)?.[1]);
    assert(c >= 15 && c <= 25, text);
    await shot(p, "29-pitch-result");
    await p.evaluate(() => { cancelAnimationFrame(window.__play); window.__mic.set(0); });
    await btn("닫기").click();
    await btn("연습 시작").click();
    await sleep(500);
    await until(() => p.getByRole("dialog", { name: "연습 결과" }).count(), "끝", 20000);
    assert.doesNotMatch(await p.getByRole("dialog", { name: "연습 결과" }).innerText(), /가운데 값/);
    await go("/");
    await sleep(200);
    assert.equal(await p.evaluate(() => window.__mic.open), 0);
  });

  await step("녹음 저장, 서버 거절 때 기기에 남고 다시 올리기, 같은 자리 비교", async () => {
    const take = async () => { await btn("연습 시작").click(); await until(() => p.getByRole("dialog", { name: "연습 결과" }).count(), "끝", 20000); };
    await plan({ mode: "alone", rounds: 1, bpm: 140, countIn: 1, click: false, record: "last" });
    await ready("?from=5&to=6");
    await p.evaluate(() => { const f = () => { window.__mic.set?.(440 + 12 * Math.sin(performance.now() / 1000 * 2 * Math.PI * 5)); setTimeout(f, 10); }; f(); });
    await take();
    await p.getByRole("link", { name: "들어 보기" }).waitFor();
    await plan({ mode: "alone", rounds: 1, bpm: 200, countIn: 1, click: false, record: "last" });
    await ready("?from=5&to=6");
    await p.evaluate(() => { const f = () => { window.__mic.set?.(466); setTimeout(f, 50); }; f(); });
    await p.route("**/api/v1/files?kind=recording*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"error":{"code":"files_offline","message":"저장소가 끊겼습니다."}}' }));
    await take();
    await p.getByText("녹음은 이 기기에 남아 있습니다").waitFor();
    assert.equal((await get("/recordings")).length, 1);
    await p.unroute("**/api/v1/files?kind=recording*");
    await go("/journal?tab=recordings");
    await btn("다시 올리기").click();
    await until(async () => (await get("/recordings")).length === 2, "다시 올림");
    await sleep(300);
    await shot(p, "30-recordings");
    const [b, a] = await get("/recordings");
    assert(a.range.marks.length && b.range.marks.length, "악보 자리");
    await go(`/recordings/${a.id}`);
    await until(async () => ((await p.getByTestId("curve-a").getAttribute("d")) ?? "").length > 200, "음정 곡선");
    await btn("다른 녹음과 비교").click();
    await p.locator("label", { hasText: "다른 녹음" }).locator("select").selectOption({ index: 1 });
    await p.getByText("악보의 같은 자리에 맞췄습니다").waitFor();
    await until(async () => ((await p.getByTestId("curve-b").getAttribute("d")) ?? "").length > 100, "비교 곡선");
    assert.match(await p.locator("table").innerText(), /1초에 (4\.9|5|5\.1)번/);
    await btn("내 녹음").click();
    assert((await loud(700)) > 0.01, "녹음 소리");
    await btn("같은 자리에서 바꿔 듣기").click();
    await sleep(300);
    await shot(p, "31-compare");
    // 강사 영상과 비교
    const l = lessons.find((x) => x.lesson_no === 1 && x.course_title === "중급");
    await btn("강사 영상과 비교").click();
    await p.getByLabel("강의", { exact: true }).selectOption(l.id);
    await p.getByLabel("강사 시작 시각").fill("0:05");
    await p.getByLabel("강사 끝 시각").fill("0:08");
    await btn("이 구간").click();
    await btn("강사").click();
    await until(async () => ((await p.getByTestId("curve-b").getAttribute("d")) ?? "").length > 100, "강사 음정", 12000);
    await shot(p, "32-lesson-compare");
  });

  await step("기초연습: 조율, 운궁, 음계, 청음, 메트로놈, 기준음, 장단", async () => {
    await go("/basics?tab=tune");
    await btn("마이크 켜기").click();
    const outer = 440 * 2 ** ((63 - 69) / 12), inner = 440 * 2 ** ((56 - 69) / 12);
    await p.evaluate((hz) => window.__mic.set(hz), inner);
    await until(async () => parseFloat((await p.getByTestId("tune-hold").innerText()).replace(/[^\d.]/g, "")) > 1, "안줄 유지");
    assert.equal(await p.getByTestId("pitch-word").innerText(), "맞음");
    await p.getByRole("button", { name: /^바깥줄/ }).first().click();
    await p.evaluate((hz) => window.__mic.set(hz), outer * 2 ** (25 / 1200));
    await until(async () => (await p.getByTestId("pitch-word").innerText()) === "높음", "높음");
    await sleep(400);
    await shot(p, "33-tune");
    await go("/basics?tab=bow");
    await clear();
    await btn("운궁 시작").click();
    await sleep(3500);
    await shot(p, "34-bow");
    assert((await sounds()).length > 2);
    await btn("멈춤").click();
    await go("/basics?tab=scale");
    await btn("마이크 켜기").click();
    await btn("연습 시작").click();
    const card = p.locator("section.card");
    for (const n of [70, 72, 74]) { await until(async () => (await card.innerText()).includes(`${[70, 72, 74].indexOf(n) + 1}/`), "음 " + n, 6000); await sleep(1000); await p.evaluate((hz) => window.__mic.set(hz), 440 * 2 ** ((n - 69) / 12)); }
    await until(async () => /4\/\d+/.test(await card.innerText()), "넷째 음", 6000);
    await sleep(300);
    await shot(p, "35-scale");
    await p.evaluate(() => window.__mic.set(0));
    await go("/basics?tab=ear");
    await btn("문제 듣기").click();
    await until(async () => (await sounds()).filter((s) => s.len > 2).length >= 3, "문제 음");
    await btn("답 보기").click();
    await shot(p, "36-ear");
    await go("/basics?tab=metronome");
    await clear();
    await btn("두드려 맞추기").waitFor();
    await btn("메트로놈 켜기").click();
    await sleep(2500);
    const at = [...new Set((await sounds()).map((s) => +s.when.toFixed(3)))].sort((a, b) => a - b), d = at.slice(1).map((t, i) => t - at[i]).filter((x) => x > 0.05), want = 60 / Number((await p.getByTestId("metro-bpm").innerText()).replace(/\D/g, ""));
    assert(d.length >= 2 && d.every((x) => Math.abs(x - want) < 0.003), `박 간격 ${d} / ${want}`);
    await shot(p, "37-metronome");
    await p.getByLabel("빠르기", { exact: true }).fill("150");
    await sleep(300); await clear(); await sleep(1600);
    const t2 = [...new Set((await sounds()).map((s) => +s.when.toFixed(3)))].sort((a, b) => a - b), d2 = t2.slice(1).map((t, i) => t - t2[i]);
    assert(d2.length >= 2 && d2.every((x) => Math.abs(x - 0.4) < 0.003), `바꾼 박 ${d2}`);
    await go("/basics?tab=piano");
    await clear();
    await p.getByRole("button", { name: "A4", exact: true }).click();
    assert((await loud(500)) > 0.01);
    await shot(p, "38-piano");
    await go("/basics?tab=jangdan");
    await btn("장단 듣기").click();
    assert((await loud(1500)) > 0.01, "장구 소리");
    await shot(p, "39-jangdan");
    await btn("멈춤").click();
    await btn("고쳐서 내 장단으로").click();
    await p.getByLabel("장단 이름").fill("내 굿거리");
    await p.getByRole("button", { name: /^2번째/ }).click();
    await btn("저장").click();
    await p.getByRole("button", { name: "내 굿거리", exact: true }).waitFor();
    // 장단 잇기: 휘모리 한 번 뒤 자진모리로 넘어간다
    await btn("휘모리 (단모리)").click();
    await btn("휘모리 (단모리) 이어 붙이기").click();
    await p.getByLabel("1번째 장단 수").fill("1");
    await btn("자진모리").click();
    await btn("자진모리 이어 붙이기").click();
    await btn("장단 듣기").click();
    await p.getByRole("heading", { name: "휘모리 (단모리)" }).waitFor();
    await p.getByRole("heading", { name: "자진모리", exact: true }).waitFor();
    await btn("멈춤").click();
  });

  await step("정간보: 옮기기, 고치기, 되돌리기, 자동 저장, 연습", async () => {
    await plan({ countIn: 2 });
    await go(`/arrange?piece=${piece}`);
    await btn("오선보에서 옮기기").click();
    await p.waitForURL(/\/jeonggan\//);
    const id = p.url().split("/").pop();
    await p.getByLabel("정간 내용").waitFor();
    await sleep(300);
    await shot(p, "40-jeonggan");
    // 원본과 견주기: 오선보의 같은 마디, 사진 위의 같은 칸
    await btn("원본").click();
    await p.locator(".sheet-svg g.note").first().waitFor({ timeout: 15000 });
    await p.locator(".sheet-svg g.measure").nth(3).click({ position: { x: 60, y: 4 }, force: true });
    await until(async () => !/^1각 1정간/.test(await p.locator(".bench-panel-body p").first().innerText()), "오선보에서 정간으로");
    await btn("닫기").click();
    await btn("뒤에 각 넣기").click();
    await p.getByLabel("정간 내용").fill("황 태/중");
    await p.getByLabel("정간 내용").press("Enter");
    await until(async () => JSON.stringify((await get(`/docs/${id}`)).data).includes('"orn"') || (await get(`/docs/${id}`)).version >= 2, "자동 저장");
    await p.getByText("저장됨").waitFor();
    // 다른 화면이 먼저 고친 경우에도 앞의 내용이 기록에 남는다
    const cur = await get(`/docs/${id}`);
    await send("PUT", `/docs/${id}`, { kind: "jeonggan", name: "다른 화면", data: cur.data, base_version: cur.version });
    await p.getByLabel("정간 내용").fill("임");
    await p.getByLabel("정간 내용").press("Enter");
    await p.getByText("다른 화면에서 고친 내용이 있었습니다").waitFor();
    assert((await get(`/docs/${id}/history`)).length >= 2);
    await p.getByRole("link", { name: "연습", exact: true }).click();
    await clear();
    await btn("연습 시작").click();
    await until(async () => (await sounds()).some((s) => s.len > 2), "정간보 소리");
    await sleep(3500);
    await shot(p, "41-jeonggan-play");
  });

  await step("교정: 고치고 되돌리고 새 판으로 저장", async () => {
    await go(`/edit/${score.id}`);
    await p.locator(".sheet-svg g.note").nth(3).waitFor({ timeout: 20000 });
    await p.locator(".sheet-svg g.note .notehead").nth(3).click();
    await btn("한 칸 위").click();
    await btn("옥타브 위").click();
    await btn("되돌리기").click();
    await p.waitForTimeout(400);
    await shot(p, "42-edit");
    await btn("저장").click();
    await p.getByText("2판으로 저장했습니다").waitFor();
    const v = await get(`/scores/${score.id}/versions`);
    assert.equal(v.length, 2);
    assert(v.find((x) => x.no === 2).current);
    score = (await get(`/pieces/${piece}`)).scores[0];
  });

  await step("강의에서 악보로, 악보에서 강의로 같은 시각에 돌아옴", async () => {
    const l = lessons.find((x) => x.lesson_no === 1 && x.course_title === "중급");
    await go(`/learn/${l.id}?t=100000`);
    await p.getByRole("tab", { name: "연습", exact: true }).click();
    await p.getByRole("button", { name: "지금 시각을 악보와 잇기" }).click();
    const m = p.getByRole("dialog", { name: "강의와 악보 잇기" });
    await m.locator("label", { hasText: /^곡/ }).locator("select").selectOption(piece);
    await m.locator("label", { hasText: /^악보/ }).locator("select").selectOption(score.id);
    await m.getByLabel("끝 시각").fill("1:50");
    await m.getByLabel("이름").fill("둘째 마디 시범");
    await m.getByRole("button", { name: "저장" }).click();
    await p.getByText("둘째 마디 시범").waitFor();
    await sleep(500);
    await shot(p, "43-learn-links");
    await p.locator("li", { hasText: "둘째 마디 시범" }).getByRole("link", { name: "이 악보로 연습" }).click();
    await p.waitForURL(/\/practice\//);
    await p.locator(".sheet-svg g.note").first().waitFor({ timeout: 20000 });
    await btn("돌아가기").click();
    await p.waitForURL(/\/learn\//);
    await until(async () => Math.abs((await p.locator("video").evaluate((v) => v.currentTime)) - 100) < 2, "같은 시각");
    await go(`/practice/${score.id}?tab=lesson`);
    await p.locator(".bench-panel").getByText("둘째 마디 시범").click();
    await p.waitForURL(/\/learn\//);
    await until(() => p.locator("video").evaluate((v) => v.readyState > 1 && v.currentTime >= 99), "영상");
    await p.getByText("1:40부터 1:50까지 반복 중").waitFor();
    await p.getByRole("link", { name: "연습으로" }).click();
    await p.waitForURL(new RegExp(`/practice/${score.id}`));
  });

  await step("루틴, 홈의 이어서 연습, 일지", async () => {
    await go("/");
    await p.getByRole("link", { name: "이어서 연습" }).waitFor();
    await sleep(300);
    await shot(p, "44-home");
    await btn("30분 루틴 시작").click();
    await p.waitForURL(/tab=tune/);
    await p.locator(".band").waitFor();
    await sleep(300);
    await shot(p, "45-routine");
    await p.getByRole("button", { name: /^다음:/ }).click();
    await p.waitForURL(/tab=bow/);
    await btn("루틴 그만두기").click();
    await go("/journal");
    await sleep(500);
    await shot(p, "46-journal");
    assert.notEqual(await p.getByTestId("practice-total").innerText(), "0분");
  });

  await step("설정: 단축키 바꾸기, 휴지통에서 되살리기", async () => {
    await go("/settings?tab=keys");
    const row = p.locator("li", { hasText: "재생, 일시정지" });
    await row.getByRole("button").click();
    await p.keyboard.press("KeyP");
    assert.equal(await row.getByRole("button").innerText(), "P");
    await btn("처음 값으로").click();
    const r = (await get("/recordings"))[0];
    await send("DELETE", `/recordings/${r.id}`);
    await go("/settings?tab=trash");
    await btn("되살리기").click();
    await until(async () => (await get("/recordings")).length === 2, "되살림");
    for (const t of ["sound", "haegum", "convert"]) { await go(`/settings?tab=${t}`); await sleep(300); await shot(p, `47-settings-${t}`); }
  });

  await step("음표 표시: 활, 운지, 시김새, 메모, 취약 구간이 악보에 남고 다시 열어도 그대로", async () => {
    await plan({});
    await ready("");
    await p.locator(".panel, .bench").getByRole("tab", { name: "메모" }).or(btn("메모")).first().click();
    const at = await p.locator(".sheet-svg g.note .notehead").nth(2).boundingBox();
    await p.mouse.click(at.x + at.width / 2 + 9, at.y + at.height / 2 + 9); // 조금 빗나가도 골라야 한다
    await btn("∨ 밀기").click();
    await btn("2지").click();
    await btn("꺾").click();
    await p.getByLabel("메모", { exact: true }).last().fill("손목 힘 빼기");
    await btn("메모 남기기").click();
    await p.getByRole("button", { name: /취약 구간으로$/ }).click();
    const list = async () => (await get(`/scores/${score.id}/annotations`)).map((a) => `${a.kind}:${a.data.v}`).sort();
    await until(async () => (await list()).length >= 5, "표시 저장");
    const kinds = await list();
    for (const k of ["bow:push", "finger:2", "memo:손목 힘 빼기", "ornament:꺾"]) assert(kinds.includes(k), `${k} 없음: ${kinds}`);
    await ready("");
    await p.locator(".sheet-svg").getByText("2", { exact: true }).or(p.getByText("꺾", { exact: true })).first().waitFor();
    await sleep(300);
    await shot(p, "44-marks");
  });

  await step("암보: 마디를 가리고, 누른 마디만 잠깐 보임", async () => {
    await plan({ mode: "perform", rounds: 1 });
    await ready("");
    const veil = p.getByRole("button", { name: /^가린 / });
    await until(async () => (await veil.count()) >= 5, "가림");
    const n = await veil.count();
    await veil.nth(1).click();
    await until(async () => (await veil.count()) === n - 1, "한 마디 보기");
    await shot(p, "45-memory");
    await plan({});
  });

  await step("장단 얹기: 피아노와 장구가 같은 박에 울림", async () => {
    await plan({ rounds: 1, bpm: 120, countIn: 0, click: false });
    await ready("?from=1&to=2");
    await p.getByRole("tab", { name: "장단" }).or(btn("장단")).first().click();
    await btn("휘모리 (단모리)").click();
    await shot(p, "46-jangdan");
    await clear();
    await btn("연습 시작").click();
    await until(() => p.getByRole("dialog", { name: "연습 결과" }).count(), "끝", 15000);
    const all = await sounds(), notes = all.filter((s) => s.len > 2), hits = all.filter((s) => !(s.len > 2));
    assert(notes.length > 4 && hits.length >= 6, `피아노 ${notes.length} 장구 ${hits.length}`);
    assert(notes.some((n) => hits.some((h) => Math.abs(h.when - n.when) < 0.003)), "같은 때 시작하는 음과 장구");
  });

  await step("마이크를 거부해도 이유를 알리고 연습은 이어짐, 지연 재기", async () => {
    await plan({ rounds: 1, bpm: 200, countIn: 0, record: "none" });
    await ready();
    await p.evaluate(() => { window.__mic.deny = true; });
    await p.getByRole("tab", { name: "음정" }).or(btn("음정")).first().click();
    await btn("마이크 켜기").click();
    await p.getByText(/마이크 사용이 막혀 있습니다/).first().waitFor();
    await clear();
    await btn("연습 시작").click();
    await until(async () => (await sounds()).some((s) => s.len > 2), "거부 뒤에도 재생");
    await btn("멈춤").click();
    await go("/settings?tab=sound");
    await btn("메트로놈 들어 보기").click();
    await sleep(300);
    await p.evaluate(() => { window.__mic.deny = false; window.__mic.loop = 0.12; });
    await p.getByRole("button", { name: /지연 (재기|맞추기)|재기/ }).first().click();
    const text = await until(async () => (await p.locator("main").innerText()).match(/지연 (\d+)ms 로 맞췄습니다/), "지연", 12000);
    assert(Number(text[1]) >= 118 && Number(text[1]) < 200, text[0]);
    await p.evaluate(() => { window.__mic.loop = 0; });
  });

  await step("MXL 과 MIDI 도 연주용으로 등록", async () => {
    const xml = fs.readFileSync(fixture("single.musicxml")), mxl = path.join(tmp, "a.mxl");
    require("node:child_process").execFileSync("python3", ["-c", "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[2],'w',8)\nz.writestr('META-INF/container.xml','<container><rootfiles><rootfile full-path=\"s.xml\"/></rootfiles></container>')\nz.write(sys.argv[1],'s.xml')", fixture("single.musicxml"), mxl]);
    assert(xml.length > 0);
    // 4분음표 도 레 미 파, 480틱
    const ev = [0x60, 0x62, 0x64, 0x65].flatMap((n) => [0, 0x90, n, 80, 0x83, 0x60, 0x80, n, 0]), track = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, ...ev, 0, 0xff, 0x2f, 0];
    const midi = Buffer.concat([Buffer.from("MThd\0\0\0\x06\0\0\0\x01\x01\xe0MTrk", "latin1"), Buffer.from([0, 0, 0, track.length]), Buffer.from(track)]);
    for (const [name, buffer, count] of [["한 줄.mxl", fs.readFileSync(mxl), 22], ["선율.mid", midi, 4]]) {
      await go("/scores/new");
      await p.locator("input[type=file]").first().setInputFiles({ name, mimeType: "application/octet-stream", buffer });
      await p.getByLabel("곡 이름").fill(name);
      await btn("등록하기").click();
      await p.waitForURL(/\/pieces\//);
      const s = (await get(`/pieces/${p.url().split("/").pop()}`)).scores[0];
      assert(s.version_id, name + " 연주 가능");
      await go(`/practice/${s.id}`);
      await until(async () => (await p.locator(".sheet-svg g.note").count()) === count, name + " 음 " + count, 15000);
    }
  });

  await step("휴대전화와 태블릿에서 연습 화면이 넘치지 않음", async () => {
    const m = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, storageState: await p.context().storageState() });
    const jg = (await get("/docs?kind=jeonggan"))[0].id, rec = (await get("/recordings"))[0].id;
    const bad = [];
    for (const [w, h] of [[390, 844], [844, 390], [820, 1180], [360, 640]]) {
      await m.setViewportSize({ width: w, height: h });
      for (const [n, u] of [["practice", `/practice/${score.id}`], ["jeonggan", `/jeonggan/${jg}`], ["edit", `/edit/${score.id}`], ["piece", `/pieces/${piece}`], ["home", "/"], ["library", "/scores"], ["upload", "/scores/new"], ["sound", "/settings"], ["haegum", "/settings?tab=haegum"], ["jgplay", `/jeonggan/${jg}/practice`], ["recording", `/recordings/${rec}`], ["journal", "/journal"], ...["tune", "bow", "scale", "ear", "metronome", "piano", "jangdan"].map((t) => [t, `/basics?tab=${t}`])]) {
        await m.goto(origin + u);
        await m.locator("main, .bench").first().waitFor();
        if (["practice", "edit"].includes(n)) await m.locator(".sheet-svg svg").first().waitFor({ timeout: 20000 }); else { await until(async () => !(await m.getByText("불러오는 중입니다").count()), "불러오기"); await sleep(120); }
        const over = await m.evaluate((w) => Math.max(document.documentElement.scrollWidth, innerWidth) - w, w); // 넘치면 휴대전화는 화면을 줄여 보인다
        if (over > 0) bad.push(`${w}x${h} ${n} 가로 넘침 ${over}`);
        await shot(m, `50-${w}x${h}-${n}`);
      }
    }
    await m.context().close();
    assert.deepEqual(bad, []);
  });
};
