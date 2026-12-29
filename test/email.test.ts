/** E-Mail-Tests (Phase 9): Drei-Kategorien-Board, Routung, Antwort-Entwurf. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import { stubMailQuelle, stubAbsender, type eingehendeMail } from "../src/kernel/mail/service";
import { leseAuditLog } from "../src/kernel/audit/audit";
import { klassifiziereMail } from "../src/modules/email/index";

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
    von: "steuer@kb.example.de",
    betreff: "Unterlagen",
    empfangenAm: "2026-12-22T11:00:00.000Z",
    bodyText: "Bitte senden Sie die Unterlagen für den Steuerberater.",
  },
  {
    externeId: "INBOX:4",
    von: "promo@grosshandel.example.de",
    betreff: "Action des Tages",
    empfangenAm: "2026-12-22T12:00:00.000Z",
    bodyText: "50% Rabatt auf alle Schrauben. Abmelden im Newsletter.",
  },
  {
    externeId: "INBOX:5",
    von: "erika@example.de",
    betreff: "Auftrag Montage",
    empfangenAm: "2026-12-22T13:00:00.000Z",
    bodyText: "Hallo, hier Erika Mahnfall: ich brauche einen Auftrag für die Montage am Freitag.",
  },
];

describe("E-Mail-Assistent (Drei-Kategorien-Board)", () => {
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
    // Kunde fuer die Kunden-Mail (Name im Text + E-Mail-Adresse).
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: {
        vorname: "Erika",
        nachname: "Mahnfall",
        strasse: "Weg 1",
        plz: "14467",
        ort: "Potsdam",
        email: "erika@example.de",
      },
    });
    // Buchhaltungs-Whitelist (Filter-Kette 29.12.2026): Bank + Steuerbuero
    // sind BUCHHALTUNG-Absender. Ohne Whitelist fielen sie auf SONSTIGES.
    await app.inject({
      method: "PUT",
      url: "/api/einstellungen",
      headers: { cookie },
      payload: { schluessel: "email_buchhaltung_whitelist", wert: "bank@example.de,steuer@kb.example.de" },
    });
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

  it("klassifiziereMail ordnet deterministisch zu (Filter-Kette 29.12.2026)", () => {
    const kunden = [{ id: 1, vorname: "Erika", nachname: "Mahnfall", email: "erika@example.de" }];
    const whitelist = ["bank@example.de", "steuer@kb.example.de"];
    // 1. Kunden-Adresse => KUNDE, 2. Promo => WERBUNG, 3. Whitelist/Betreff => BUCHHALTUNG.
    expect(klassifiziereMail(MAILS[0]!, kunden, whitelist)).toBe("BUCHHALTUNG"); // Bank via Whitelist
    expect(klassifiziereMail(MAILS[1]!, kunden, whitelist)).toBe("BUCHHALTUNG"); // Betreff "Rechnung"
    expect(klassifiziereMail(MAILS[2]!, kunden, whitelist)).toBe("BUCHHALTUNG"); // Steuerbuero via Whitelist
    expect(klassifiziereMail(MAILS[3]!, kunden, whitelist)).toBe("WERBUNG");
    expect(klassifiziereMail(MAILS[4]!, kunden, whitelist)).toBe("KUNDE");
    // Ohne Whitelist faellt die Bank-Mail auf SONSTIGES (Whitelist-Wirkung).
    expect(klassifiziereMail(MAILS[0]!, kunden, [])).toBe("SONSTIGES");
    // Unbekannter Absender ohne Geschaeftsmauster => SONSTIGES (kein Rueckfall auf KUNDE).
    expect(klassifiziereMail({ von: "x@y.de", betreff: "Hallo", bodyText: "Kurze Notiz." }, kunden, whitelist)).toBe(
      "SONSTIGES",
    );
  });

  it("synchronisieren: 5 neu, Zahlungsmail wird erkannt (ohne Buchung), Steuerberater-Entwurf entsteht", async () => {
    const res = await app.inject({ method: "POST", url: "/api/email/synchronisieren", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ neu: 5, zahlungsMails: 1, steuerEntwuerfe: 1 });

    const mails = (await app.inject({ method: "GET", url: "/api/email", headers: { cookie } })).json() as Array<
      Record<string, unknown>
    >;
    expect(mails.length).toBe(5);
    const zaehlung = { WERBUNG: 0, KUNDE: 0, BUCHHALTUNG: 0 };
    for (const m of mails) zaehlung[m.klassifikation as "WERBUNG" | "KUNDE" | "BUCHHALTUNG"] += 1;
    expect(zaehlung.BUCHHALTUNG).toBe(3);
    expect(zaehlung.WERBUNG).toBe(1);
    expect(zaehlung.KUNDE).toBe(1);

    const zahlungen = (await app.inject({ method: "GET", url: "/api/buchhaltung/zahlungen", headers: { cookie } }))
      .json() as Array<Record<string, unknown>>;
    // Produktentscheidung: E-Mail-Zahlungen werden nicht mehr automatisch
    // gebucht. Nur Bankauszug-Import und Kassenbuch erzeugen Zahlungen.
    expect(zahlungen.some((z) => z.empfaenger === "bank@example.de")).toBe(false);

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

  it("Kunden-Mail bekommt Antwort-Entwurf als eigene Sendung", async () => {
    await app.inject({ method: "POST", url: "/api/email/synchronisieren", headers: { cookie } });
    const mails = (await app.inject({ method: "GET", url: "/api/email", headers: { cookie } }))
      .json() as Array<{ id: number; klassifikation: string }>;
    const kundenMail = mails.find((m) => m.klassifikation === "KUNDE");
    expect(kundenMail).toBeDefined();

    const res = await app.inject({
      method: "POST",
      url: `/api/email/${kundenMail!.id}/antwort-entwurf`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(201);

    const sendungen = (await app.inject({ method: "GET", url: "/api/email/sendungen", headers: { cookie } }))
      .json() as Array<Record<string, unknown>>;
    // Sync legt den Steuerberater-Entwurf an; die Kunden-Antwort kommt dazu.
    const erikaSendungen = sendungen.filter((s) => s.an === "erika@example.de");
    expect(erikaSendungen.length).toBe(1);
    expect(String(erikaSendungen[0].betreff)).toContain("Re:");
  });

  it("Entwurf per PUT editierbar (an/betreff/body); danach Versand liefert den editierten Text", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/email/sendungen",
      headers: { cookie },
      payload: { an: "alt@example.de", betreff: "Alter Betreff", body: "Alter Text" },
    });
    expect(angelegt.statusCode).toBe(201);
    const id = angelegt.json().id as number;

    const edit = await app.inject({
      method: "PUT",
      url: `/api/email/sendungen/${id}`,
      headers: { cookie },
      payload: { an: "neu@example.de", betreff: "Neuer Betreff", body: "Neuer Text" },
    });
    expect(edit.statusCode).toBe(200);

    const sendungen = (await app.inject({ method: "GET", url: "/api/email/sendungen", headers: { cookie } }))
      .json() as Array<{ id: number; an: string; betreff: string; body: string; status: string }>;
    const editiert = sendungen.find((s) => s.id === id);
    expect(editiert).toMatchObject({
      an: "neu@example.de",
      betreff: "Neuer Betreff",
      body: "Neuer Text",
      status: "GEPLACED",
    });

    const res = await app.inject({ method: "POST", url: `/api/email/sendungen/${id}/senden`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(absender.gesendet.length).toBe(1);
    expect(absender.gesendet[0].an).toBe("neu@example.de");
    expect(String(absender.gesendet[0].text)).toContain("Neuer Text");

    // Nach dem Versand ist der Entwurf nicht mehr editierbar.
    const nachVersand = await app.inject({
      method: "PUT",
      url: `/api/email/sendungen/${id}`,
      headers: { cookie },
      payload: { betreff: "Nochmal" },
    });
    expect(nachVersand.statusCode).toBe(409);

    const audit = await leseAuditLog(db, 100);
    expect(
      audit.some((eintrag) => eintrag.aktion === "EMAIL_SENDUNG_GEANDERT" && eintrag.objekt === `email_sendung:${id}`),
    ).toBe(true);
  });

  it("PUT validiert: leere Felder => 400, kein Feld => 400, unbekannte ID => 404", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/email/sendungen",
      headers: { cookie },
      payload: { an: "x@example.de", betreff: "Test", body: "Text" },
    });
    const id = angelegt.json().id as number;

    const leer = await app.inject({
      method: "PUT",
      url: `/api/email/sendungen/${id}`,
      headers: { cookie },
      payload: { an: "   " },
    });
    expect(leer.statusCode).toBe(400);

    const ohneFeld = await app.inject({
      method: "PUT",
      url: `/api/email/sendungen/${id}`,
      headers: { cookie },
      payload: {},
    });
    expect(ohneFeld.statusCode).toBe(400);

    const unbekannt = await app.inject({
      method: "PUT",
      url: "/api/email/sendungen/999999",
      headers: { cookie },
      payload: { betreff: "X" },
    });
    expect(unbekannt.statusCode).toBe(404);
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