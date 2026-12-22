/** E-Mail-Tests (Phase 9): Klassifikation, Routung, Entwurf, Versand. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import { stubMailQuelle, stubAbsender, klassifiziere, type eingehendeMail } from "../src/kernel/mail/service";

const MAILS: eingehendeMail[] = [
  {
    externeId: "INBOX:1",
    von: "bank@example.de",
    betreff: "Gutschrift",
    empfangenAm: "2026-12-22T09:00:00.000Z",
    bodyText: "Überweisung 60,00 EUR von Anton Müller. Zweck: Rechnung HN-2026-00001",
  },
  {
    externeId: "INBOX:2",
    von: "material@example.de",
    betreff: "Rechnung 2026-1187",
    empfangenAm: "2026-12-22T10:00:00.000Z",
    bodyText: "Wir stellen Ihnen folgende Rechnung: 50,00 EUR netto.",
  },
  {
    externeId: "INBOX:3",
    von: "kunde@example.de",
    betreff: "Zahlungserinnerung",
    empfangenAm: "2026-12-22T11:00:00.000Z",
    bodyText: "Mahnung: bitte offene Rechnung bezahlen.",
  },
  {
    externeId: "INBOX:4",
    von: "steuer@kb.example.de",
    betreff: "Unterlagen",
    empfangenAm: "2026-12-22T12:00:00.000Z",
    bodyText: "Bitte senden Sie die Unterlagen für den Steuerberater.",
  },
  {
    externeId: "INBOX:5",
    von: "freund@example.de",
    betreff: "Mittagessen",
    empfangenAm: "2026-12-22T13:00:00.000Z",
    bodyText: "Gehen wir Mittagessen?",
  },
];

describe("E-Mail-Assistent", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;
  let absender: ReturnType<typeof stubAbsender>;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    cookie = await loginAdmin(app);
    absender = stubAbsender();
    (globalThis as Record<string, unknown>).__hwproMailErsatz = {
      quelle: stubMailQuelle(MAILS),
      absender,
    };
  });

  afterEach(async () => {
    delete (globalThis as Record<string, unknown>).__hwproMailErsatz;
    if (app) await app.close();
    if (db) await db.close();
  });

  it("klassifiziere ordelt deterministisch zu", () => {
    expect(klassifiziere(MAILS[0])).toBe("ZAHLUNG");
    expect(klassifiziere(MAILS[1])).toBe("RECHNUNG");
    expect(klassifiziere(MAILS[2])).toBe("MAHNUNG");
    expect(klassifiziere(MAILS[3])).toBe("STEUERBERATER");
    expect(klassifiziere(MAILS[4])).toBe("SONSTIGES");
  });

  it("synchronisieren: 5 neu, Zahlung wird zur Buchung, Steuerberater-Entwurf entsteht", async () => {
    const res = await app.inject({ method: "POST", url: "/api/email/synchronisieren", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ neu: 5, zahlungen: 1, steuerEntwuerfe: 1 });

    const mails = (await app.inject({ method: "GET", url: "/api/email", headers: { cookie } })).json() as Array<
      Record<string, unknown>
    >;
    expect(mails.length).toBe(5);

    const zahlungen = (await app.inject({ method: "GET", url: "/api/buchhaltung/zahlungen", headers: { cookie } }))
      .json() as Array<Record<string, unknown>>;
    expect(zahlungen.some((z) => z.empfaenger === "bank@example.de" && Number(z.betrag) === 60)).toBe(true);

    const sendungen = (await app.inject({ method: "GET", url: "/api/email/sendungen", headers: { cookie } }))
      .json() as Array<Record<string, unknown>>;
    expect(sendungen.length).toBe(1);
    expect(sendungen[0].an).toBe("steuer@kb.example.de");
    expect(sendungen[0].status).toBe("GEPLACED");
  });

  it("zweites synchronisieren ist idempotent", async () => {
    await app.inject({ method: "POST", url: "/api/email/synchronisieren", headers: { cookie } });
    const zweites = await app.inject({ method: "POST", url: "/api/email/synchronisieren", headers: { cookie } });
    expect(zweites.json()).toMatchObject({ neu: 0 });
    const mails = (await app.inject({ method: "GET", url: "/api/email", headers: { cookie } })).json();
    expect((mails as unknown[]).length).toBe(5);
  });

  it("Steuerberater-Entwurf senden => GESENDET, Stub haelt den Text fest", async () => {
    await app.inject({ method: "POST", url: "/api/email/synchronisieren", headers: { cookie } });
    const sendungen = (await app.inject({ method: "GET", url: "/api/email/sendungen", headers: { cookie } }))
      .json() as Array<{ id: number }>;
    const res = await app.inject({
      method: "POST",
      url: `/api/email/sendungen/${sendungen[0].id}/senden`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);

    expect(absender.gesendet.length).toBe(1);
    expect(absender.gesendet[0].an).toBe("steuer@kb.example.de");
    expect(String(absender.gesendet[0].text)).toContain("offener Rechnungen");

    const erneut = await app.inject({
      method: "POST",
      url: `/api/email/sendungen/${sendungen[0].id}/senden`,
      headers: { cookie },
    });
    expect(erneut.statusCode).toBe(409);
  });

  it("NUR_LESEN: listen ja, synchronisieren nein", async () => {
    await legeBenutzerAn(db, { name: "lesend", passwort: "Lesen12345!", rolle: "NUR_LESEN" });
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: "Lesen12345!" },
    });
    const raw = login.headers["set-cookie"];
    const lesendCookie = (Array.isArray(raw) ? String(raw[0]) : String(raw)).split(";")[0];

    const liste = await app.inject({ method: "GET", url: "/api/email", headers: { cookie: lesendCookie } });
    expect(liste.statusCode).toBe(200);
    const sync = await app.inject({ method: "POST", url: "/api/email/synchronisieren", headers: { cookie: lesendCookie } });
    expect(sync.statusCode).toBe(403);
  });
});