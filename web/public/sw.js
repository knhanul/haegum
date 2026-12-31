// 이 기기에 저장한 악보가 있을 때만 등록된다. 서버에 닿지 않으면 저장해 둔 앱 화면을 연다.
// 악보와 개인 자료는 여기서 다루지 않는다. 앱이 IndexedDB 에 따로 둔다.
const CACHE = "haegum-app";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || /^\/(api|auth|login|healthz)/.test(u.pathname)) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).catch(async () => (await caches.match("/")) ?? Response.error()));
  } else if (/^\/(assets|audio|icons|worklets)\//.test(u.pathname) || u.pathname === "/favicon.svg") {
    e.respondWith(caches.match(u.pathname).then((r) => r ?? fetch(e.request)));
  }
});
