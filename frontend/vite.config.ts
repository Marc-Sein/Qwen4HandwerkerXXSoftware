/**
 * HandwerksPro — Frontend-Build (Vite + React + Tailwind v4).
 * Baut nach public/ (Index.html, app.js, style.css) damit der Fastify-Server
 * und die Frontend-Tests unverändert bleiben. Stabile Dateinamen (app.js /
 * style.css) halten den Service Worker simpel.
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const hier = fileURLToPath(new URL(".", import.meta.url));

/**
 * Cache-Buster (Nutzer-Problem 01.01.2027): app.js/style.css haben stabile
 * Namen; ein haengender alter Cache (oder ein alter Service Worker mit
 * Cache-First) koennte dann eine veraltete Fassung servern. Ein ?v=<Buildzeit>
 * an den Referenzen in der ausgelieferten Index.html umgeht das: jede neue
 * Anfrage kennt die neue URL nicht mehr aus dem Cache.
 */
function cacheBuster(): import("vite").Plugin {
  return {
    name: "cache-buster",
    transformIndexHtml(html) {
      const v = process.env.BUILD_V ?? String(Date.now());
      return html.replace(/(src|href)="\/(app\.js|style\.css)"/g, `$1="/$2?v=${v}"`);
    },
  };
}

export default defineConfig({
  root: hier,
  plugins: [react(), tailwindcss(), cacheBuster()],
  build: {
    outDir: fileURLToPath(new URL("../public", import.meta.url)),
    emptyOutDir: false,
    sourcemap: false,
    rollupOptions: {
      input: fileURLToPath(new URL("index.html", import.meta.url)),
      output: {
        entryFileNames: "app.js",
        chunkFileNames: "app.js",
        assetFileNames: (info) =>
          info.name && info.name.endsWith(".css") ? "style.css" : "assets/[name][extname]",
      },
    },
  },
  server: {
    proxy: { "/api": "http://localhost:3000" },
  },
});