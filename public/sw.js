/* HandwerksPro PWA â€” Service Worker: Shell offline-faehig machen. */
const CACHE = "handwerkspro-shell-v189";
const SHELL = ["/", "/index.html", "/style.css", "/app.js", "/manifest.json", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((namen) => Promise.all(namen.filter((n) => n !== CACHE).map((n) => caches.delete(n)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // API immer live
  if (url.pathname.startsWith("/assets/")) return; // Build-Assets (PDF-Worker) immer frisch vom Netz
  if (url.pathname === "/sw.js") return; // SW selbst nie cache-n: Update-Check muss frisch vom Netz kommen
  event.respondWith(
    caches.match(event.request).then((getroffen) => {
      if (getroffen) return getroffen;
      return fetch(event.request)
        .then((antwort) => {
          const kopie = antwort.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, kopie));
          return antwort;
        })
        .catch(() => caches.match("/index.html"));
    }),
  );
});
