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
    assert.deepEqual(await p.locator("header nav a").allInnerTexts(), ["홈", "기초연습", "악보실", "강의실", "연습일지"]);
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
    await p.getByText("연주 가능").first().waitFor();
    await shot(p, "24-piece");
  });

  const sounds = () => p.evaluate(() => window.__sounds.map((s) => ({ ...s })));
  const clear = () => p.evaluate(() => { window.__sounds.length = 0; });
  const loud = async (ms = 600) => { let m = 0; for (const end = Date.now() + ms; Date.now() < end; ) { m = Math.max(m, await p.evaluate(() => window.__rms())); await sleep(40); } return m; };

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
};
