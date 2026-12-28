/**
 * Modul "E-Mail" (Phase 9, Plan Kap. 4.10).
 *
 * Drei Kategorien statt endloser Liste: WERBUNG (Grosshandler-Promos),
 * KUNDE (Auftraege/Nachfragen bekannter Kunden, einzeln sichtbar),
 * BUCHHALTUNG (eingehende Rechnungen, Steuerberater/Kommunikation,
 * Zahlungsmails => Buchung + AUTO-Zuordnung).
 *
 * POST /api/email/synchronisieren — IMAP-Quelle abholen, klassifizieren, routen.
 * GET  /api/email[/:id]           — eingehende Mails.
 * POST /api/email/:id/antwort-entwurf — Antwort-Entwurf als Sendung anlegen.
 * GET/POST /api/email/sendungen   — ausgehende Sendungen.
 * PUT  /api/email/sendungen/:id   — Entwurf (Empfaenger/Betreff/Text) vor dem Versand editieren.
 * POST /api/email/sendungen/:id/senden — ueber den SMTP-Absender senden.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import manifest from "./module.json" with { type: "json" };
import * as email0001 from "./migrations/0001_email.js";
import * as email0002 from "./migrations/0002_email_kategorien.js";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { MailQuelle, MailAbsender, MailAnhang } from "../../kernel/mail/service.js";
import { imapMailQuelle, smtpAbsender, stubMailQuelle, stubAbsender } from "../../kernel/mail/service.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";
// Geteilte Erkennung fuer Eingangsbelege (E-Rechnung, Phase 4) — reine
// Hilfsfunktionen ohne DB-Kopplung ( analog: Rechnung importiert Druck-Helfer).
import { erkenneEingangBeleg } from "../buchhaltung/eingangsrechnung.js";

/**
 * Quelle/Absender: Einstellungen (Hosts und Zugangsdaten aus der DB, im
 * Browser eintippbar) zuerst, danach Umgebung; ohne Konfiguration ehrliche Stubs.
 */
async function ausgebungAusKonfiguration(
  hole: (schluessel: string) => Promise<string>,
): Promise<{ quelle: MailQuelle; absender: MailAbsender }> {
  const imapHost = (await hole("email_imap_host")).trim() || (process.env.MAIL_IMAP_HOST ?? "").trim();
  const smtpHost = (await hole("email_smtp_host")).trim() || (process.env.MAIL_SMTP_HOST ?? "").trim();
  // Zugangsdaten kommen aus den Einstellungen (Tastatur im Browser), .env nur als Fallback.
  const imapUser = (await hole("email_imap_user")).trim() || (process.env.MAIL_IMAP_USER ?? "").trim();
  const imapPass = (await hole("email_imap_pass")).trim() || (process.env.MAIL_IMAP_PASS ?? "").trim();
  const smtpUser = (await hole("email_smtp_user")).trim() || (process.env.MAIL_SMTP_USER ?? "").trim();
  const smtpPass = (await hole("email_smtp_pass")).trim() || (process.env.MAIL_SMTP_PASS ?? "").trim();
  const quelle = imapHost.length > 0
    ? imapMailQuelle({
        host: imapHost,
        user: imapUser,
        pass: imapPass,
        ordner: (process.env.MAIL_IMAP_ORDNER ?? "").trim() || undefined,
      })
    : stubMailQuelle([]);
  const absender = smtpHost.length > 0
    ? smtpAbsender({
        host: smtpHost,
        user: smtpUser,
        pass: smtpPass,
      })
    : stubAbsender();
  return { quelle, absender };
}

type Kategorie = "WERBUNG" | "KUNDE" | "BUCHHALTUNG";

interface Kundenzeile {
  id: number;
  vorname: string;
  nachname: string;
  email: string;
}

const WERBUNG_MUSTER =
  /(aktion|action des tages|prospekt|rabatt|sonderangebot|sale|newsletter|abmelden|unsubscribe|katalog|flyer|gutschein|rabattcode)/i;
const ZAHLUNG_MUSTER =
  /(ueberweisung|überweisung|gutschrift|payum|zahlung eingegangen|ueberwiesen|überwiesen)/i;
const STEUER_MUSTER =
  /(steuerberater|steuerbuero|steuerbüro|buchhalter|buchhaltungsbuero|buchhaltungsbüro|jahresabschluss)/i;
const BUCHHALTUNG_MUSTER =
  /(rechnung|invoice|steuerberater|steuerbuero|steuerbüro|buchhaltung|buchhalter|ueberweisung|überweisung|gutschrift|zahlung|zahlungsavis|zahlungserinnerung|mahnung|bank|kredit)/i;

/**
 * Drei-Klassen-Klassifikation: bekannter Kunde (E-Mail-Adresse oder Name im
 * Text) => KUNDE; Promo-Muster => WERBUNG; Geschaeftsmauster => BUCHHALTUNG;
 * sonst KUNDE (menschliche Post faellt Rueckweise dem Kunden zu).
 */
export function klassifiziereMitKunden(
  mail: { von: string; betreff: string; bodyText: string },
  kunden: readonly Kundenzeile[],
): Kategorie {
  const text = `${mail.betreff}\n${mail.bodyText}`;
  const vonLower = mail.von.toLowerCase().trim();
  const kunde = kunden.find((k) => {
    const email = (k.email ?? "").toLowerCase();
    if (email.length > 0 && email === vonLower) return true;
    const name = `${k.vorname} ${k.nachname}`.trim().toLowerCase();
    return name.length > 3 && text.toLowerCase().includes(name);
  });
  if (kunde) return "KUNDE";
  if (WERBUNG_MUSTER.test(text)) return "WERBUNG";
  if (BUCHHALTUNG_MUSTER.test(text)) return "BUCHHALTUNG";
  return "KUNDE";
}

interface Ersatz {
  quelle?: MailQuelle;
  absender?: MailAbsender;
}

function ersatz(): Ersatz {
  return ((globalThis as Record<string, unknown>).__hwproMailErsatz as Ersatz) ?? {};
}

function normalisiereBetrag(raw: string): number {
  let s = raw;
  if (s.includes(".") && s.includes(",")) s = s.replaceAll(".", "").replace(",", ".");
  else if (s.includes(",")) s = s.replace(",", ".");
  return Number(s);
}

/** Betrag + Waehrung aus dem Text ziehen ("60,00 EUR", "1.234,56 €"). */
export function betragAusText(text: string): number | null {
  const treffer = text.match(/(-?\d{1,3}(?:[.\s]\d{3})*[.,]\d{2})\s*(?:EUR|€)/i);
  return treffer ? normalisiereBetrag(treffer[1]!) : null;
}

/** Vorbereiteter Antwort-Entwurf fuer Steuerberater-Anfragen. */
async function baueSteuerberaterBrief(db: ModulKontext["db"]): Promise<string> {
  const offen = await db.all<{ nummer: string | null; kunde: string; brutto: number; faellig: string }>(
    `SELECT r.nummer, k.vorname || ' ' || k.nachname AS kunde, r.brutto, r.faellig
     FROM rechnung r JOIN kunde k ON k.id = r.kunde_id
     WHERE r.nummer IS NOT NULL
       AND r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT')
       AND r.zahlungsstatus <> 'BEZAHLT'
     ORDER BY r.faellig LIMIT 50`,
  );
  const zeilen = offen
    .map((o) => `${String(o.nummer)} — ${o.kunde}: ${Number(o.brutto).toFixed(2).replace(".", ",")} EUR, faellig ${o.faellig}`)
    .join("\n");
  return (
    "Sehr geehrte Damen und Herren,\n\n" +
    "vielen Dank fuer Ihre Nachricht. Zur Vorbereitung sende ich Ihnen die aktuelle Uebersicht offener Rechnungen:\n\n" +
    (zeilen.length > 0 ? zeilen : "(keine offenen Rechnungen)") +
    "\n\nBitte sagen Sie mir, welche Unterlagen Sie zusaetzlich brauchen.\n\n" +
    "Mit freundlichen Gruessen"
  );
}

export function registerEmailModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, einstellung } = ctx;

  // ---- Synchronisieren: abholen, klassifizieren, routen ----
  app.post("/api/email/synchronisieren", async (req) => {
    const ers = ersatz();
    const ausgebung = await ausgebungAusKonfiguration(einstellung);
    const quelle = ers.quelle ?? ausgebung.quelle;
    const wer = req.benutzer?.name ?? "SYSTEM";

    const mails = await quelle.holeUngelesene();
    const kunden = await db.all<Kundenzeile>("SELECT id, vorname, nachname, email FROM kunde");
    let neu = 0;
    let zahlungsMails = 0;
    let steuerEntwuerfe = 0;
    let eRechnungen = 0;

    for (const mail of mails) {
      const vorhanden = await db.one<{ id: number }>(
        `SELECT id FROM email WHERE externe_id = ${placeholders(db.dialect, 1)}`,
        [mail.externeId],
      );
      if (vorhanden) continue;

      const klassifikation = klassifiziereMitKunden(mail, kunden);
      const inserted = await db.one<{ id: number }>(
        `INSERT INTO email (externe_id, von, betreff, empfangen_am, body_text, klassifikation, routung, erstellt_am)
         VALUES (${placeholders(db.dialect, 8)})
         RETURNING id`,
        [
          mail.externeId,
          mail.von,
          mail.betreff,
          mail.empfangenAm,
          mail.bodyText,
          klassifikation,
          "",
          nowIso(),
        ],
      );
      const emailId = inserted?.id ?? 0;
      neu += 1;

      if (klassifikation === "BUCHHALTUNG") {
        const text = `${mail.betreff}\n${mail.bodyText}`;
        if (ZAHLUNG_MUSTER.test(text)) {
          // Produktentscheidung: E-Mails werden nicht mehr automatisch als
          // Zahlung gebucht. Nur Bankauszug-Import und Kassenbuch erzeugen
          // Zahlungseintraege (Gutschriften kommen als PDF und gehen zum
          // Steuerberater oder ins Kassensystem — Sonderfall, ~1x/Jahr). Die
          // Mail wird weiterhin als zahlungsrelevant gekennzeichnet (Routung),
          // damit sie in der Buchhaltung fuer die manuelle Zuordnung sichtbar
          // bleibt — es entsteht aber kein schwimmender Zahlungseintrag mehr.
          await db.run(
            `UPDATE email SET routung = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
            ["ZAHLUNG_ERKENNT", emailId],
          );
          zahlungsMails += 1;
        } else if (STEUER_MUSTER.test(text)) {
          const body = await baueSteuerberaterBrief(db);
          await db.run(
            `INSERT INTO email_sendung (email_id, an, betreff, body, status, versuche, erstellt_am)
             VALUES (${placeholders(db.dialect, 7)})`,
            [emailId, mail.von, `Re: ${mail.betreff}`, body, "GEPLACED", 0, nowIso()],
          );
          await db.run(
            `UPDATE email SET routung = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
            ["STEUERBERATER_VORBEREITET", emailId],
          );
          await logAudit({
            benutzer: "SYSTEM",
            aktion: "EMAIL_STEUERBERATER_ENTWURF",
            objekt: `email:${emailId}`,
          });
          steuerEntwuerfe += 1;
        }
      }

      // E-Rechnungs-Empfang (Phase 4): ZUGFeRD-Anhang erkannt => Event an die
      // Buchhaltung (Transactional-Outbox). Die Buchhaltung speichert das
      // Original unveraendert (GoBD) und macht die erkannten Felder als
      // Vorschlag sichtbar — es wird nichts automatisch gebucht.
      for (const anhang of mail.anhaenge ?? []) {
        const format = erkenneEingangBeleg(anhang.inhalt, anhang.dateiname);
        if (format === null) continue;
        await enqueueEvent(db, EVENTS.E_RECHNUNG_EMPFANGEN, {
          emailId,
          von: mail.von,
          dateiname: anhang.dateiname,
          inhaltB64: anhang.inhalt.toString("base64"),
        });
        await db.run(
          `UPDATE email SET routung = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
          ["E_RECHNUNG_ERKANNT", emailId],
        );
        await logAudit({
          benutzer: "SYSTEM",
          aktion: "E_RECHNUNG_ANHANG_ERKANNT",
          objekt: `email:${emailId} format:${format}`,
        });
        eRechnungen += 1;
      }
    }

    await logAudit({
      benutzer: wer,
      aktion: "EMAIL_SYNCHRONISIEREN",
      objekt: `neu:${neu} zahlungsmails:${zahlungsMails} steuer:${steuerEntwuerfe} erechnungen:${eRechnungen} quelle:${quelle.name}`,
    });
    return { neu, zahlungsMails, steuerEntwuerfe, eRechnungen, quelle: quelle.name };
  });

  // ---- Eingehende Mails ----
  app.get("/api/email", async () => {
    return db.all(
      `SELECT id, externe_id, von, betreff, empfangen_am, klassifikation, routung
       FROM email ORDER BY empfangen_am DESC, id DESC LIMIT 200`,
    );
  });

  app.get<{ Params: { id: string } }>("/api/email/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const mail = await db.one(
      `SELECT id, externe_id, von, betreff, empfangen_am, body_text, klassifikation, routung
       FROM email WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!mail) return reply.code(404).send({ fehler: "Mail nicht gefunden" });
    return mail;
  });

  // ---- Antwort-Entwurf fuer eine eingehende Mail (Kunde/Buchhaltung) ----
  app.post<{ Params: { id: string } }>("/api/email/:id/antwort-entwurf", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const mail = await db.one<{ id: number; von: string; betreff: string; klassifikation: string }>(
      `SELECT id, von, betreff, klassifikation FROM email WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!mail) return reply.code(404).send({ fehler: "Mail nicht gefunden" });

    const body =
      "Sehr geehrte Damen und Herren,\n\nvielen Dank fuer Ihre Nachricht. " +
      (mail.klassifikation === "KUNDE"
        ? "Wir haben Ihren Auftrag bzw. Ihre Anfrage notiert und melden uns schnellstmoeglich mit einem Angebot zurueck."
        : "Wir haben Ihre Nachricht erhalten und arbeiten sie in unserer Buchhaltung auf.") +
      "\n\nMit freundlichen Gruessen";
    const inserted = await db.one<{ id: number }>(
      `INSERT INTO email_sendung (email_id, an, betreff, body, status, versuche, erstellt_am)
       VALUES (${placeholders(db.dialect, 7)})
       RETURNING id`,
      [mail.id, mail.von, `Re: ${mail.betreff}`, body, "GEPLACED", 0, nowIso()],
    );
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "EMAIL_ANTWORT_ENTWURF",
      objekt: `email:${mail.id} sendung:${inserted?.id ?? 0}`,
    });
    return reply.code(201).send({ id: inserted?.id ?? 0 });
  });

  // ---- Ausgehende Sendungen ----
  // body ist bewusst dabei: die UI soll Entwuerfe vor dem Versand editieren koennen.
  app.get("/api/email/sendungen", async () => {
    return db.all(
      `SELECT id, email_id, an, betreff, body, status, versuche, erstellt_am, gesendet_am
       FROM email_sendung ORDER BY id DESC LIMIT 200`,
    );
  });

  app.post("/api/email/sendungen", async (req, reply) => {
    const body = req.body as { an?: string; betreff?: string; body?: string };
    const an = String(body?.an ?? "").trim();
    const betreff = String(body?.betreff ?? "").trim();
    const text = String(body?.body ?? "");
    if (!an || !betreff) {
      return reply.code(400).send({ fehler: "an und betreff erforderlich" });
    }
    const inserted = await db.one<{ id: number }>(
      `INSERT INTO email_sendung (email_id, an, betreff, body, status, versuche, erstellt_am)
       VALUES (${placeholders(db.dialect, 7)})
       RETURNING id`,
      [null, an, betreff, text, "GEPLACED", 0, nowIso()],
    );
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "EMAIL_SENDUNG_ANGELEGT",
      objekt: `email_sendung:${inserted?.id ?? 0}`,
    });
    return reply.code(201).send({ id: inserted?.id ?? 0 });
  });

  // ---- Entwurf editieren (nur vor dem Versand; Empfaenger/Betreff/Text) ----
  const SendungAendernSchema = z.object({
    an: z.string().trim().min(1).max(500).optional(),
    betreff: z.string().trim().min(1).max(500).optional(),
    body: z.string().max(20000).optional(),
  });

  app.put<{ Params: { id: string } }>("/api/email/sendungen/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const sendung = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM email_sendung WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!sendung) return reply.code(404).send({ fehler: "Sendung nicht gefunden" });
    if (sendung.status === "GESENDET") {
      return reply.code(409).send({ fehler: "Sendung ist bereits gesendet und nicht mehr editierbar" });
    }

    const parsed = SendungAendernSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return reply.code(400).send({
        fehler: "Mindestens eines der Felder an, betreff oder body erforderlich",
        details: parsed.success ? [] : parsed.error.issues.map((i) => ({ feld: i.path.join("."), fehler: i.message })),
      });
    }

    const feldZuSpalte = { an: "an", betreff: "betreff", body: "body" } as const;
    const assignments: string[] = [];
    const params: unknown[] = [];
    for (const feld of Object.keys(feldZuSpalte) as Array<keyof typeof feldZuSpalte>) {
      const wert = parsed.data[feld];
      if (wert !== undefined) {
        assignments.push(`${feldZuSpalte[feld]} = ${placeholderAt(db.dialect, params.length + 1)}`);
        params.push(wert);
      }
    }
    params.push(id);
    await db.run(
      `UPDATE email_sendung SET ${assignments.join(", ")} WHERE id = ${placeholderAt(db.dialect, params.length)}`,
      params,
    );

    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "EMAIL_SENDUNG_GEANDERT",
      objekt: `email_sendung:${id}`,
      detail: parsed.data,
    });
    return { id };
  });

  app.post<{ Params: { id: string } }>("/api/email/sendungen/:id/senden", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const sendung = await db.one<{ id: number; an: string; betreff: string; body: string; status: string; versuche: number }>(
      `SELECT id, an, betreff, body, status, versuche FROM email_sendung WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!sendung) return reply.code(404).send({ fehler: "Sendung nicht gefunden" });
    if (sendung.status === "GESENDET") {
      return reply.code(409).send({ fehler: "Sendung ist bereits gesendet" });
    }

    const ers = ersatz();
    const absender = ers.absender ?? (await ausgebungAusKonfiguration(einstellung)).absender;
    // Optionale Anhaenge (Base64) werden beim Versand angehaengt — z. B. Rechnungs-/Mahnungs-PDFs.
    const rohAnhaenge = (req.body as { anhaenge?: Array<{ dateiname?: string; base64?: string }> } | undefined)?.anhaenge;
    const anhaenge: MailAnhang[] = Array.isArray(rohAnhaenge)
      ? rohAnhaenge
          .filter((a) => a && typeof a.base64 === "string" && a.base64.length > 0)
          .map((a) => ({ dateiname: String(a.dateiname ?? "anhang.bin"), inhalt: Buffer.from(String(a.base64), "base64") }))
      : [];
    try {
      await absender.sende(sendung.an, sendung.betreff, sendung.body, anhaenge);
    } catch (err) {
      await db.run(
        `UPDATE email_sendung SET versuche = ${placeholderAt(db.dialect, 1)}, status = 'FEHLER' WHERE id = ${placeholderAt(db.dialect, 2)}`,
        [sendung.versuche + 1, id],
      );
      return reply.code(502).send({ fehler: `Versand fehlgeschlagen: ${err instanceof Error ? err.message : "unbekannt"}` });
    }

    await db.run(
      `UPDATE email_sendung SET status = 'GESENDET', gesendet_am = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
      [nowIso(), id],
    );
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "EMAIL_GESENDET",
      objekt: `email_sendung:${id} an:${sendung.an}`,
    });
    return { ok: true, id, absender: absender.name };
  });
}

export const emailModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: email0001.name, sql: email0001.sql },
    { name: email0002.name, sql: email0002.sql, sqlite: email0002.sqlite, postgres: email0002.postgres },
  ],
  register: registerEmailModul,
};