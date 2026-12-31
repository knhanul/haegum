// 운영에서 잰 스마트폰 속도(1.2Mbps)로 원본과 변환본을 견준다. ONLY=slow 로만 돌린다
module.exports = async ({ step, open, login, until, sleep, origin, assert, lessons }) => {
  const lesson = lessons.find((l) => l.course_title === "고급");
  const run = async (quality) => {
    const p = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await login(p);
    await p.evaluate((q) => localStorage.setItem("haegum.quality", q), quality);
    await p.goto(`${origin}/learn/${lesson.id}`);
    await p.getByRole("button", { name: "재생", exact: true }).waitFor();
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.2e6 / 8, uploadThroughput: 1e6 / 8 });
    await p.reload({ waitUntil: "commit" });
    const button = p.getByRole("button", { name: "재생", exact: true });
    await button.waitFor({ timeout: 60000 });
    await p.locator("video").evaluate((v) => { window.stalls = 0; let started = false; v.addEventListener("playing", () => { started = true; }); v.addEventListener("waiting", () => { if (started) window.stalls++; }); });
    const t = Date.now();
    await button.tap();
    await until(() => p.locator("video").evaluate((v) => v.currentTime > 0.1), quality + " 시작", 60000);
    const start = Date.now() - t;
    await sleep(30000);
    const r = await p.locator("video").evaluate((v) => ({ stalls: window.stalls, played: Math.round(v.currentTime), height: v.videoHeight, ahead: Math.round((v.buffered.length ? v.buffered.end(v.buffered.length - 1) : 0) - v.currentTime) }));
    await p.context().close();
    console.log(`     ${quality}: 시작 ${start}ms, 30초 동안 ${r.played}초 재생, 끊김 ${r.stalls}번, ${r.height}p, 미리 받은 ${r.ahead}초`);
    return r;
  };
  await step("1.2Mbps: 변환본은 끊기지 않고 원본은 끊김", async () => {
    const [auto, low, original] = await Promise.all([run("auto"), run("480"), run("original")]);
    assert.equal(auto.stalls, 0);
    assert.equal(low.stalls, 0);
    assert(auto.played >= 28 && original.played < 28, "원본과 차이가 나야 함");
  });
};
