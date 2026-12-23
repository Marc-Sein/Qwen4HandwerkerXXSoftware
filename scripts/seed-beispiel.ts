/**
 * Demo-Seed: fuellt die App mit Beispielkunden und realisticem Datenbestand,
 * damit jedesUX vollen Inhalt hat — insbesondere das Mahnwesen:
 *   - ueberfaellige Rechnungen (Liste "Ueberfaellig"),
 *   - eine offene Rechnung (Liste "Offen"),
 *   - eine bezahlte Rechnung + ein Entwurf (beide im Mahnwesen ausgeblendet),
 *   - Mahnstufe 1/2 (bestaetigt, "Letzte Mahnung" rot ab 30 Tagen),
 *   - eine erledigte Mahnung (bezahlte Rechnung, trotzdem in der Liste),
 *   - damit "Fall fuer Anwalt"-Reife (>= 30 Tage nach letzter Mahnung),
 *   - ein paar Termine fuer den Kalender.
 *
 *   npx tsx scripts/seed-beispiel.ts
 *
 * Idempotent: vorhandene Beispielkunden (E-Mail *-@beispiel.de) inklusive
 * ihrer Rechnungen/Mahnungen/Termine werden zuvor geloescht und neu angelegt.
 * Rechnungsnummern laufen ueber das echte Nummern-Kontingent (HN-Jahr-NNNNN).
 */
import { createDb } from "../src/kernel/db/index.js";
import { runMigrations } from "../src/kernel/db/migrate.js";
import { placeholders } from "../src/kernel/db/driver.js";
import * as kernel0001 from "../src/kernel/migrations/0001_kernel.js";
import { kundenModul } from "../src/modules/kunden/index.js";
import { kalenderModul } from "../src/modules/kalender/index.js";
import { rechnungModul } from "../src/modules/rechnung/index.js";
import { mahnwesenModul } from "../src/modules/mahnwesen/index.js";
import { naechsteNummer } from "../src/kernel/numbering/service.js";

// ---- Datums-Helfer (relativ zu heute, damit die 30-Tage-Logik greift) ----
const pad = (n: number): string => String(n).padStart(2, "0");
/** Date-only ISO (YYYY-MM-DD), offset Tage von heute. */
function tagIso(offset: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** Volle ISO-Zeitangabe (TT.UU), offset Tage + Stunde. */
function zeitIso(offset: number, stunde: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(stunde, 0, 0, 0);
  return d.toISOString();
}
const jetzt = (): string => new Date().toISOString();

interface DemoKunde {
  anrede: string;
  vorname: string;
  nachname: string;
  strasse: string;
  hsnummer: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
  notizen: string;
}
interface DemoPos {
  beschreibung: string;
  menge: number;
  einzelpreis: number;
}
interface DemoMahnung {
  stufe: number;
  datum: string;
  fristAb: string;
  status: "VORGESCHLAGEN" | "BESTAETIGT" | "ERLEDIGT";
  bestaetigtAm: string | null;
  erledigtAm: string | null;
  gedruckt: boolean;
}
interface DemoRechnung {
  kundeIdx: number;
  datum: string;
  leistungDatum: string | null;
  faellig: string;
  status: string;
  druckStatus: string;
  zahlungsstatus: string;
  mahnstufe: number;
  finalisiertAm: string | null;
  notiz: string;
  positionen: DemoPos[];
  mahnungen: DemoMahnung[];
}
interface DemoTermin {
  kundeIdx: number;
  titel: string;
  beschreibung: string;
  beginn: string;
  ende: string;
  ort: string;
  farbe: string;
  status: string;
}

// ---- Beispielkunden ----
const demoKunden: DemoKunde[] = [
  { anrede: "Herr", vorname: "Thomas", nachname: "Meyer", strasse: "Meyerweg 12", hsnummer: "", plz: "30159", ort: "Hannover", telefon: "0511/123456", email: "thomas.meyer@beispiel.de", notizen: "Beispielkunde — Stammmahnung (rot, anwalt-reif)." },
  { anrede: "Frau", vorname: "Sabine", nachname: "Schulz", strasse: "Gartenweg 5", hsnummer: "", plz: "30167", ort: "Hannover", telefon: "0511/654321", email: "sabine.schulz@beispiel.de", notizen: "Beispielkunde — 2 Mahnstufen (rot, anwalt-reif)." },
  { anrede: "Herr", vorname: "Peter", nachname: "Mueller", strasse: "Industriepark 8", hsnummer: "A", plz: "30419", ort: "Hannover", telefon: "0511/999888", email: "p.mueller@beispiel.de", notizen: "Beispielkunde — Firma Mueller GmbH, neu ueberfällig (noch ohne Mahnung)." },
  { anrede: "Herr", vorname: "Klaus", nachname: "Wagner", strasse: "Tischlergasse 3", hsnummer: "", plz: "30519", ort: "Hannover", telefon: "0511/111222", email: "klaus.wagner@beispiel.de", notizen: "Beispielkunde — Tischler, kurz ueberfällig (noch ohne Mahnung)." },
  { anrede: "Frau", vorname: "Andrea", nachname: "Schneider", strasse: "Blumenstrasse 9", hsnummer: "", plz: "30625", ort: "Hannover", telefon: "0511/333444", email: "andrea.schneider@beispiel.de", notizen: "Beispielkunde — bezahlt + Entwurf (beide im Mahnwesen ausgeblendet)." },
  { anrede: "Herr", vorname: "Frank", nachname: "Klein", strasse: "Backendstrasse 7", hsnummer: "", plz: "30449", ort: "Hannover", telefon: "0511/555666", email: "frank.klein@beispiel.de", notizen: "Beispielkunde — offene Rechnung (nicht ueberfaellig)." },
];

// ---- Beispielrechnungen (Daten relativ zu heute) ----
const demoRechnungen: DemoRechnung[] = [
  // Meyer: ueberfaellig seit 45 Tagen, Mahnstufe 1 bestaetigt (35 Tage her) -> ROT + Anwalt reif.
  {
    kundeIdx: 0, datum: tagIso(-60), leistungDatum: tagIso(-62), faellig: tagIso(-45),
    status: "FINALISIERT", druckStatus: "GEDRUCKT", zahlungsstatus: "UEBERFAELLIG", mahnstufe: 1,
    finalisiertAm: zeitIso(-60, 9), notiz: "Schimmelbeseitigung nach Wasserschaden.",
    positionen: [{ beschreibung: "Schimmelbeseitigung Schlafzimmer (inkl. Material)", menge: 1, einzelpreis: 1000 }],
    mahnungen: [{ stufe: 1, datum: tagIso(-35), fristAb: tagIso(-5), status: "BESTAETIGT", bestaetigtAm: zeitIso(-35, 9), erledigtAm: null, gedruckt: true }],
  },
  // Schulz: ueberfaellig seit 70 Tagen, 2 Mahnstufen bestaetigt (letzte 32 Tage her) -> ROT + Anwalt reif.
  {
    kundeIdx: 1, datum: tagIso(-85), leistungDatum: tagIso(-88), faellig: tagIso(-70),
    status: "FINALISIERT", druckStatus: "GEDRUCKT", zahlungsstatus: "UEBERFAELLIG", mahnstufe: 2,
    finalisiertAm: zeitIso(-85, 9), notiz: "Dachdelearbeiten nach Sturm.",
    positionen: [{ beschreibung: "Dachdelearbeiten Ziegeldach (inkl. Geruest)", menge: 1, einzelpreis: 850 }],
    mahnungen: [
      { stufe: 1, datum: tagIso(-60), fristAb: tagIso(-50), status: "BESTAETIGT", bestaetigtAm: zeitIso(-60, 9), erledigtAm: null, gedruckt: true },
      { stufe: 2, datum: tagIso(-32), fristAb: tagIso(-22), status: "BESTAETIGT", bestaetigtAm: zeitIso(-32, 9), erledigtAm: null, gedruckt: true },
    ],
  },
  // Mueller GmbH: ueberfaellig seit 20 Tagen, noch ohne Mahnung -> nur in der Ueberfaellig-Liste.
  {
    kundeIdx: 2, datum: tagIso(-35), leistungDatum: tagIso(-38), faellig: tagIso(-20),
    status: "FINALISIERT", druckStatus: "OFFEN", zahlungsstatus: "UEBERFAELLIG", mahnstufe: 0,
    finalisiertAm: zeitIso(-35, 9), notiz: "Rohrleitungs-Wartung Gewerbe.",
    positionen: [{ beschreibung: "Rohrleitungs-Wartung (Jaehrliche Inspektion)", menge: 1, einzelpreis: 2400 }],
    mahnungen: [],
  },
  // Wagner: kurz ueberfällig (10 Tage), noch ohne Mahnung.
  {
    kundeIdx: 3, datum: tagIso(-25), leistungDatum: tagIso(-27), faellig: tagIso(-10),
    status: "FINALISIERT", druckStatus: "OFFEN", zahlungsstatus: "UEBERFAELLIG", mahnstufe: 0,
    finalisiertAm: zeitIso(-25, 9), notiz: "Terrassenbau Aufmaß + Material.",
    positionen: [{ beschreibung: "Terrassenbau Aufmaß + Material", menge: 1, einzelpreis: 600 }],
    mahnungen: [],
  },
  // Schneider: bezahlt -> im Mahnwesen ausgeblendet, aber mit erledigter Mahnung (in der Liste).
  {
    kundeIdx: 4, datum: tagIso(-95), leistungDatum: tagIso(-97), faellig: tagIso(-80),
    status: "BEZAHLT", druckStatus: "GEDRUCKT", zahlungsstatus: "BEZAHLT", mahnstufe: 1,
    finalisiertAm: zeitIso(-95, 9), notiz: "Fenstersanagement Altbau.",
    positionen: [{ beschreibung: "Fenstersanierung Altbau", menge: 1, einzelpreis: 300 }],
    mahnungen: [{ stufe: 1, datum: tagIso(-40), fristAb: tagIso(-30), status: "ERLEDIGT", bestaetigtAm: zeitIso(-40, 9), erledigtAm: zeitIso(-38, 10), gedruckt: true }],
  },
  // Schneider: Entwurf -> im Mahnwesen ausgeblendet.
  {
    kundeIdx: 4, datum: tagIso(-2), leistungDatum: null, faellig: tagIso(12),
    status: "ENTWURF", druckStatus: "OFFEN", zahlungsstatus: "OFFEN", mahnstufe: 0,
    finalisiertAm: null, notiz: "Malerarbeiten Küche ( Angebot aus Termin).",
    positionen: [{ beschreibung: "Malerarbeiten Küche", menge: 1, einzelpreis: 500 }],
    mahnungen: [],
  },
  // Klein: finalisiert, faellig in der Zukunft -> "Offen"-Gruppe.
  {
    kundeIdx: 5, datum: tagIso(-5), leistungDatum: null, faellig: tagIso(10),
    status: "FINALISIERT", druckStatus: "OFFEN", zahlungsstatus: "OFFEN", mahnstufe: 0,
    finalisiertAm: zeitIso(-5, 9), notiz: "Klempnerarbeiten Bad.",
    positionen: [{ beschreibung: "Klempnerarbeiten Bad (Armatur)", menge: 1, einzelpreis: 380 }],
    mahnungen: [],
  },
];

// ---- Beispieletermine ----
const demoTermine: DemoTermin[] = [
  { kundeIdx: 0, titel: "Schimmelbeseitigung — Nachkontrolle", beschreibung: "Endkontrolle nach Behandlung.", beginn: zeitIso(2, 9), ende: zeitIso(2, 12), ort: "Meyerweg 12, 30159 Hannover", farbe: "ROT", status: "OFFEN" },
  { kundeIdx: 1, titel: "Dachdachung — Beratung", beschreibung: "Termin vor der Angebotsabgabe.", beginn: zeitIso(5, 14), ende: zeitIso(5, 15), ort: "Gartenweg 5, 30167 Hannover", farbe: "GELB", status: "OFFEN" },
  { kundeIdx: 2, titel: "Rohrleitungs-Wartung", beschreibung: "Jaehrliche Inspektion.", beginn: zeitIso(-3, 10), ende: zeitIso(-3, 13), ort: "Industriepark 8, 30419 Hannover", farbe: "GRUEN", status: "ABGESCHLOSSEN" },
  { kundeIdx: 3, titel: "Terrassenbau — Aufmass", beschreibung: "Aufmass vor Auftrag.", beginn: zeitIso(1, 8), ende: zeitIso(1, 10), ort: "Tischlergasse 3, 30519 Hannover", farbe: "ROT", status: "OFFEN" },
];

// ---- Mahntext (wird eingefroren, wie im Betrieb) ----
function mahnText(stufe: number, nummer: string, brutto: number, fristAb: string): string {
  const betrag = `${brutto.toFixed(2).replace(".", ",")} €`;
  const kopf = stufe <= 1 ? "Sehr geehrte Damen und Herren," : `Sehr geehrte Damen und Herren, ${stufe}. Mahnung:`;
  const ruest =
    stufe <= 1
      ? `für die Rechnung ${nummer} über ${betrag} ist die Zahlung bis heute offen.`
      : stufe === 2
        ? `die Rechnung ${nummer} über ${betrag} ist trotz unserer ersten Mahnung noch offen.`
        : `die Rechnung ${nummer} über ${betrag} ist trotz mehrerer Mahnungen noch offen. Wir behalten uns das Mahnverfahren vor.`;
  return `${kopf}\n\n${ruest} Wir bitten um Überweisung bis ${fristAb}.\n\nHandwerksPro Musterbetrieb\nMusterstrasse 1\n30159 Musterstadt`;
}

// ---- Seed ----
const db = await createDb({
  databaseUrl: process.env.DATABASE_URL,
  sqlitePath: process.env.SQLITE_PATH,
});

await runMigrations(db, [
  { name: kernel0001.name, sql: kernel0001.sql },
  ...kundenModul.migrationen.map((m) => ({ ...m })),
  ...kalenderModul.migrationen.map((m) => ({ ...m })),
  ...rechnungModul.migrationen.map((m) => ({ ...m })),
  ...mahnwesenModul.migrationen.map((m) => ({ ...m })),
]);

const zaehler = { kunden: 0, rechnungen: 0, mahnungen: 0, termine: 0 };

await db.transaction(async (tx) => {
  // Vorhandene Beispielkunden + abhaengige Daten loeschen (idempotent).
  const alte = await tx.all<{ id: number }>("SELECT id FROM kunde WHERE email LIKE ?", ["%@beispiel.de"]);
  const alteIds = alte.map((k) => k.id);
  if (alteIds.length > 0) {
    const inK = placeholders(tx.dialect, alteIds.length);
    const alteR = await tx.all<{ id: number }>(`SELECT id FROM rechnung WHERE kunde_id IN (${inK})`, alteIds);
    const rIds = alteR.map((r) => r.id);
    if (rIds.length > 0) {
      const inR = placeholders(tx.dialect, rIds.length);
      await tx.run(`DELETE FROM druck_auftrag WHERE mahnung_id IN (SELECT id FROM mahnung WHERE rechnung_id IN (${inR}))`, rIds);
      await tx.run(`DELETE FROM mahnung WHERE rechnung_id IN (${inR})`, rIds);
      await tx.run(`DELETE FROM rechnungspost WHERE rechnung_id IN (${inR})`, rIds);
      await tx.run(`DELETE FROM rechnung_termin WHERE rechnung_id IN (${inR})`, rIds);
      await tx.run(`DELETE FROM rechnung WHERE id IN (${inR})`, rIds);
    }
    await tx.run(`DELETE FROM termin WHERE kunde_id IN (${inK})`, alteIds);
    await tx.run(`DELETE FROM kunde WHERE id IN (${inK})`, alteIds);
  }

  // Kunden anlegen.
  const kundeIds: number[] = [];
  for (const k of demoKunden) {
    const inserted = await tx.one<{ id: number }>(
      `INSERT INTO kunde (anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email, notizen, erstellt_am, erstellt_von)
       VALUES (${placeholders(tx.dialect, 12)}) RETURNING id`,
      [k.anrede, k.vorname, k.nachname, k.strasse, k.hsnummer, k.plz, k.ort, k.telefon, k.email, k.notizen, jetzt(), "SYSTEM"],
    );
    if (inserted) kundeIds.push(inserted.id);
  }
  zaehler.kunden = kundeIds.length;

  // Rechnungen + Positionen + Mahnungen + Druckauftraege.
  const jahr = new Date().getFullYear();
  for (const r of demoRechnungen) {
    const netto = r.positionen.reduce((s, p) => s + p.menge * p.einzelpreis, 0);
    const ust = Math.round(netto * 0.19 * 100) / 100;
    const brutto = Math.round((netto + ust) * 100) / 100;
    const nummer = r.status === "ENTWURF" ? null : (await naechsteNummer(tx, jahr, "HN")).nummer;

    const inserted = await tx.one<{ id: number }>(
      `INSERT INTO rechnung (nummer, jahr, kunde_id, datum, leistung_datum, faellig, status, druck_status,
              zahlungsstatus, mahnstufe, netto, ust, brutto, waehrung, notiz, erstellt_von, erstellt_am, finalisiert_am)
       VALUES (${placeholders(tx.dialect, 18)}) RETURNING id`,
      [nummer, jahr, kundeIds[r.kundeIdx], r.datum, r.leistungDatum, r.faellig, r.status, r.druckStatus,
       r.zahlungsstatus, r.mahnstufe, netto, ust, brutto, "EUR", r.notiz, "SYSTEM", jetzt(), r.finalisiertAm],
    );
    if (!inserted) continue;
    const rechnungId = inserted.id;
    zaehler.rechnungen += 1;

    for (const [i, p] of r.positionen.entries()) {
      await tx.run(
        `INSERT INTO rechnungspost (rechnung_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz)
         VALUES (${placeholders(tx.dialect, 6)})`,
        [rechnungId, i + 1, p.beschreibung, p.menge, p.einzelpreis, 19],
      );
    }

    for (const m of r.mahnungen) {
      const insertedM = await tx.one<{ id: number }>(
        `INSERT INTO mahnung (rechnung_id, stufe, frist_ab, datum, text, status, erstellt_am, erstellt_von,
                 bestaetigt_am, bestaetigt_von, erledigt_am)
         VALUES (${placeholders(tx.dialect, 11)}) RETURNING id`,
        [rechnungId, m.stufe, m.fristAb, m.datum, mahnText(m.stufe, nummer ?? `Entwurf-${rechnungId}`, brutto, m.fristAb),
         m.status, jetzt(), "SYSTEM", m.bestaetigtAm, m.status === "VORGESCHLAGEN" ? null : "SYSTEM", m.erledigtAm],
      );
      if (insertedM) zaehler.mahnungen += 1;
      if (m.gedruckt && insertedM) {
        await tx.run(
          `INSERT INTO druck_auftrag (mahnung_id, ziel, status, versuche, erstellt_am, gedruckt_am)
           VALUES (${placeholders(tx.dialect, 6)})`,
          [insertedM.id, "DRUCKER", "ERLEDIGT", 1, jetzt(), jetzt()],
        );
      }
    }
  }

  // Termine.
  for (const t of demoTermine) {
    await tx.run(
      `INSERT INTO termin (kunde_id, titel, beschreibung, beginn, ende, ort_adresse, farbe, status, erstellt_von, erstellt_am)
       VALUES (${placeholders(tx.dialect, 10)})`,
      [kundeIds[t.kundeIdx], t.titel, t.beschreibung, t.beginn, t.ende, t.ort, t.farbe, t.status, "SYSTEM", jetzt()],
    );
    zaehler.termine += 1;
  }
});

console.log(
  `Beispieldaten eingespielt: ${zaehler.kunden} Kunden, ${zaehler.rechnungen} Rechnungen, ` +
    `${zaehler.mahnungen} Mahnungen, ${zaehler.termine} Termine.`,
);

await db.close();