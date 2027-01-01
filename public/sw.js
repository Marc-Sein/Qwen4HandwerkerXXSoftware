/* HandwerksPro PWA - Service Worker.
   Strategie: JS/CSS cache-first mit Hintergrund-Auffrischung (instant Module),
   HTML/Rest Netzwerk-first mit Offline-Fallback. */
const CACHE = "handwerkspro-shell-v202";
const SHELL = ["/", "/index.html", "/style.css", "/app.js", "/manifest.json", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((namen) =>
      Promise.all(namen.filter((n) => n !== CACHE).map((n) => caches.delete(n))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;      // API immer live
  if (url.pathname.startsWith("/assets/")) return;   // Build-Assets frisch vom Netz
  if (url.pathname === "/sw.js") return;             // SW selbst nie cache-n
  // JS/CSS: cache-first mit Hintergrund-Auffrischung (stale-while-revalidate):
  // Module erscheinen instant, der Cache wird im Hintergrund aktualisiert.
  if (/\.(js|css|mjs|svg|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(event.request);
        const frisch = fetch(event.request)
          .then((r) => {
            if (r && r.status === 200) {
              caches.open(CACHE).then((c) => c.put(event.request, r.clone())).catch(() => {});
            }
            return r;
          })
          .catch(() => undefined);
        if (cached) return cached;
        return (await frisch) || new Response("Offline", { status: 503 });
      })(),
    );
    return;
  }
  // Netzwerk-first fuer HTML/Rest: frisch vom Netz, bei Fehler der Cache als Offline-Fallback.
  event.respondWith(
    (async () => {
      try {
        const frisch = await fetch(event.request);
        const kopie = frisch.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, kopie)).catch(() => {});
        return frisch;
      } catch {
        const cache = await caches.match(event.request);
        if (cache) return cache;
        const fallback = await caches.match("/index.html");
        if (fallback) return fallback;
        return new Response("Offline", { status: 503 });
      }
    })(),
  );
});