/** Frontend-Tests: statische Auslieferung der PWA-Shell + API-Fallback. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin } from "./helpers";

describe("PWA-Frontend", () => {
  let db: Db;
  let app: FastifyInstance;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    app = (await createTestApp(db)).app;
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("liefert index.html unter /", async () => {
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-type"])).toContain("text/html");
    expect(res.body).toContain("HandwerksPro");
    expect(res.body).toContain("/app.js");
  });

  it("liefert app.js, style.css, manifest, sw und icon mit korrekten MIME-Typen", async () => {
    const pruefungen: Array<[string, string]> = [
      ["/app.js", "text/javascript"],
      ["/style.css", "text/css"],
      ["/manifest.json", "application/manifest+json"],
      ["/sw.js", "text/javascript"],
      ["/icon.svg", "image/svg+xml"],
    ];
    for (const [url, mime] of pruefungen) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(200);
      expect(String(res.headers["content-type"])).toContain(mime);
    }
  });

  it("unbekannter API-Pfad (angemeldet) => 404 als JSON (kein HTML-Fallback)", async () => {
    const { loginAdmin } = await import("./helpers");
    const cookie = await loginAdmin(app);
    const res = await app.inject({ method: "GET", url: "/api/gibtsnicht", headers: { cookie } });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ fehler: "Unbekannter API-Pfad" });
  });

  it("Pfadsprungsversuch bleibt im public-Ordner", async () => {
    const res = await app.inject({ method: "GET", url: "/../../package.json" });
    expect(res.statusCode).toBe(404);
  });

  it("manifest ist gueltiges JSON mit App-Name", async () => {
    const res = await app.inject({ method: "GET", url: "/manifest.json" });
    expect(res.json().name).toBe("HandwerksPro");
  });
});