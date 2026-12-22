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

export default defineConfig({
  root: hier,
  plugins: [react(), tailwindcss()],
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