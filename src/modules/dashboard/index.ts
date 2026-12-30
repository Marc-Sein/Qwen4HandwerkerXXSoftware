/**
 * Modul "Dashboard" (Phase 5, Plan Kap. 4.5): Finanzuebersicht auf einen Blick.
 *
 * - GET /api/dashboard — ein Aggregat fuer die kuenftige PWA:
 *     kpis:            Umsatz Monat/Jahr, Zahlungseingaenge Monat/Jahr,
 *                      Ausgaben Monat/Jahr und Ueberschuss Monat/Jahr
 *                      (Zu-/Ausfluss-Prinzip — gleiche Quelle wie der
 *                      Euer-Export; REVIEW-MEMO 0.16.0 §5 "Umsatz != Ergebnis"),
 *                      Auftragsbestand (angenommene Angebote, noch nicht
 *                      umgewandelt), offene Rechnungen (Anzahl + Summe),
 *                      ueberfaellig (Anzahl + Summe + aelteste Tage)
 *     ueberfaellig:    Liste ueberfaelliger Rechnungen (Tagen ueberfaellig)
 *     faelligBald:     anstehende Zahlungsfaeligkeiten (naechste 14 Tage)
 *     offeneBuchungen: nicht zugeordnete Zahlungen ("offene Buchungen")
 *     kundenSalden:    offen/bezahlt je Kunde
 *
 * Rein lesend — keine eigenen Tabellen, keine Events. Alle Zahlen abgeleitet
 * aus einer Quelle (Rechnungen, Zahlungen, Zuordnungen, Kunden, Angebote).
 */
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { Db } from "../../kernel/db/driver.js";
import { placeholderAt } from "../../kernel/db/driver.js";
import manifest from "./module.json" with { type: "json" };

interface OffeneRechnungZeile {
  id: number;
  nummer: string | null;
  kunde_id: number;
  brutto: number;
  faellig: string;
  zugeordnet: number;
  /** Finalisierte Gutschriften (0.19.0) mindern die offene Summe. */
  gutschriftet: number;
}

function heuteIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function tageSeit(iso: string): number {
  const delta = Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${heuteIso()}T00:00:00Z`);
  return Math.round(delta / 86_400_000);
}

function monatsAnfangIso(): string {
  return `${heuteIso().slice(0, 7)}-01`;
}

function jahresAnfangIso(): string {
  return `${heuteIso().slice(0, 4)}-01-01`;
}

function plusTageIso(tage: number): string {
  const d = new Date(`${heuteIso()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

function rund2(wert: number | string): number {
  // PG liefert SUM(numeric) als String — Number() normalisiert beide Dialekte.
  return Math.round(Number(wert) * 100) / 100;
}

export function registerDashboardModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db } = ctx;

  app.get("/api/dashboard", async () => baueDashboardAggregat(db));
}

/** Aggregat fuer /api/dashboard — wird auch vom KI-Tool "dashboardFragen" genutzt. */
export async function baueDashboardAggregat(db: Db): Promise<Record<string, unknown>> {
    const heute = heuteIso();

    // Umsatz: finalisierte (nicht stornierte) Rechnungen per Rechnungsdatum,
    // abzüglich finalisierter Gutschriften (0.19.0 — eine Quelle der Wahrheit).
    const umsatz = await db.one<{ monat: number; jahr: number }>(
      `SELECT COALESCE(SUM(CASE WHEN r.datum >= ${placeholderAt(db.dialect, 1)}
                                THEN r.brutto - COALESCE((SELECT SUM(g.brutto) FROM gutschrift g
                                                           WHERE g.rechnung_id = r.id AND g.status = 'FINALISIERT'), 0)
                           END), 0) AS monat,
              COALESCE(SUM(r.brutto - COALESCE((SELECT SUM(g.brutto) FROM gutschrift g
                                                WHERE g.rechnung_id = r.id AND g.status = 'FINALISIERT'), 0)), 0) AS jahr
       FROM rechnung r
       WHERE r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','BEZAHLT','KORRIGIERT')
         AND r.datum >= ${placeholderAt(db.dialect, 2)}`,
      [monatsAnfangIso(), jahresAnfangIso()],
    );

    // Ergebnis-Seen nach Zu-/Ausfluss-Prinzip (REVIEW-MEMO 0.16.0 §5:
    // "Umsatz != Ergebnis"). Gleiche Quelle wie der Euer-Export: die
    // importierten Bankumsaetze (Tabelle "zahlung"); positive Buchungen =
    // Einnahmen, negative = Ausgaben (absolut). Ehrliches Limit: ohne
    // Bank-Import leer — das Kassenbuch-Modul liefert die Kasse dazu.
    // Hinweis: SQLite-Parameter sind positional — jeder Placeholder-Index
    // wird genau einmal verwendet (Convention im gesamten Projekt).
    const ergebnis = await db.one<{
      einnahmenMonat: number;
      einnahmenJahr: number;
      ausgabenMonat: number;
      ausgabenJahr: number;
    }>(
      `SELECT COALESCE(SUM(CASE WHEN betrag > 0 AND buchungsdatum >= ${placeholderAt(db.dialect, 1)} THEN betrag ELSE 0 END), 0) AS "einnahmenMonat",
              COALESCE(SUM(CASE WHEN betrag > 0 THEN betrag ELSE 0 END), 0) AS "einnahmenJahr",
              COALESCE(SUM(CASE WHEN betrag < 0 AND buchungsdatum >= ${placeholderAt(db.dialect, 2)} THEN -betrag ELSE 0 END), 0) AS "ausgabenMonat",
              COALESCE(SUM(CASE WHEN betrag < 0 THEN -betrag ELSE 0 END), 0) AS "ausgabenJahr"
       FROM zahlung
       WHERE buchungsdatum >= ${placeholderAt(db.dialect, 3)}`,
      [monatsAnfangIso(), monatsAnfangIso(), jahresAnfangIso()],
    );

    // Auftragsbestand: angenommene Angebote, die noch nicht in eine Rechnung
    // umgewandelt wurden (Status ANGENOMMEN). Umgewandelte Angebote leben
    // weiter als Rechnungsentwurf und zaehlen hier nicht mit (keine
    // Doppelzaehlung zwischen Angebot und Rechnung).
    const auftrag = await db.one<{ anzahl: number | string; summe: number }>(
      "SELECT COUNT(*) AS anzahl, COALESCE(SUM(brutto), 0) AS summe FROM angebot WHERE status = 'ANGENOMMEN'",
    );

    // Offene (nicht voll bezahlte) finalisierte Rechnungen — offene Summe =
    // brutto - bestaetigte Zahlungen - finalisierte Gutschriften (0.19.0).
    const offeneZeilen = await db.all<OffeneRechnungZeile>(
      `SELECT r.id, r.nummer, r.kunde_id, r.brutto, r.faellig,
              COALESCE((SELECT SUM(z.betrag) FROM zahlung_zuordnung z
                        WHERE z.rechnung_id = r.id AND z.bestaetigt = 1), 0) AS zugeordnet,
              COALESCE((SELECT SUM(g.brutto) FROM gutschrift g
                        WHERE g.rechnung_id = r.id AND g.status = 'FINALISIERT'), 0) AS gutschriftet
       FROM rechnung r
       WHERE r.nummer IS NOT NULL
         AND r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT')
         AND r.zahlungsstatus <> 'BEZAHLT'`,
    );

    const kunden = await db.all<{ id: number; vorname: string; nachname: string }>(
      "SELECT id, vorname, nachname FROM kunde",
    );
    const kundenNamen = new Map(kunden.map((k) => [k.id, [k.vorname, k.nachname].filter((t) => t.length > 0).join(" ")]));

    // Kunden-Salden ueber ALLE finalisierten Rechnungen (auch voll bezahlte),
    // damit ein Kunde nach Zahlung nicht aus der Uebersicht verschwindet.
    // Offene Summe mindert finalisierte Gutschriften (0.19.0).
    const saldenZeilen = await db.all<{
      kunde_id: number;
      brutto: number;
      status: string;
      zugeordnet: number;
      gutschriftet: number;
    }>(
      `SELECT r.kunde_id, r.brutto, r.status,
              COALESCE((SELECT SUM(z.betrag) FROM zahlung_zuordnung z
                        WHERE z.rechnung_id = r.id AND z.bestaetigt = 1), 0) AS zugeordnet,
              COALESCE((SELECT SUM(g.brutto) FROM gutschrift g
                        WHERE g.rechnung_id = r.id AND g.status = 'FINALISIERT'), 0) AS gutschriftet
       FROM rechnung r
       WHERE r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','BEZAHLT','KORRIGIERT')`,
    );
    const saldoByKunde = new Map<number, { offen: number; bezahlt: number }>();
    for (const zeile of saldenZeilen) {
      const saldo = saldoByKunde.get(zeile.kunde_id) ?? { offen: 0, bezahlt: 0 };
      saldo.bezahlt += Number(zeile.zugeordnet);
      if (zeile.status !== "BEZAHLT") {
        saldo.offen += Math.max(
          0,
          Number(zeile.brutto) - Number(zeile.zugeordnet) - Number(zeile.gutschriftet),
        );
      }
      saldoByKunde.set(zeile.kunde_id, saldo);
    }

    let offenerBetrag = 0;
    let ueberfaelligSumme = 0;
    let aeltesteTage = 0;
    const ueberfaelligListe: Array<Record<string, unknown>> = [];
    const faelligBaldListe: Array<Record<string, unknown>> = [];

    for (const zeile of offeneZeilen) {
      const offen = rund2(
        Math.max(0, Number(zeile.brutto) - Number(zeile.zugeordnet) - Number(zeile.gutschriftet)),
      );
      offenerBetrag += offen;

      const basis = {
        id: zeile.id,
        nummer: zeile.nummer,
        kunde: kundenNamen.get(zeile.kunde_id) ?? `Kunde ${zeile.kunde_id}`,
        brutto: zeile.brutto,
        zugeordnet: rund2(zeile.zugeordnet),
        gutschriftet: rund2(zeile.gutschriftet),
        offen,
        faellig: zeile.faellig,
      };
      if (zeile.faellig < heute) {
        const tage = Math.abs(tageSeit(zeile.faellig));
        ueberfaelligSumme += offen;
        if (tage > aeltesteTage) aeltesteTage = tage;
        ueberfaelligListe.push({ ...basis, tageUeberfaellig: tage });
      } else if (zeile.faellig <= plusTageIso(14)) {
        faelligBaldListe.push({ ...basis, tageBisFaellig: tageSeit(zeile.faellig) });
      }
    }

    // Nicht zugeordnete Zahlungen ("offene Buchungen")
    const offeneBuchungen = await db.all(
      `SELECT z.id, z.buchungsdatum, z.empfaenger, z.zweck, z.betrag
       FROM zahlung z
       WHERE NOT EXISTS (
         SELECT 1 FROM zahlung_zuordnung zz
         WHERE zz.zahlung_id = z.id AND zz.bestaetigt = 1
       )
       ORDER BY z.buchungsdatum DESC, z.id DESC
       LIMIT 200`,
    );

    const kundenSalden = kunden
      .map((k) => {
        const saldo = saldoByKunde.get(k.id) ?? { offen: 0, bezahlt: 0 };
        return {
          kundeId: k.id,
          name: [k.vorname, k.nachname].filter((t) => t.length > 0).join(" "),
          offenerBetrag: rund2(saldo.offen),
          bezahlterBetrag: rund2(saldo.bezahlt),
        };
      })
      .filter((k) => k.offenerBetrag > 0 || k.bezahlterBetrag > 0);

    return {
      kpis: {
        umsatzMonat: rund2(umsatz?.monat ?? 0),
        umsatzJahr: rund2(umsatz?.jahr ?? 0),
        zahlungseingaengeMonat: rund2(ergebnis?.einnahmenMonat ?? 0),
        zahlungseingaengeJahr: rund2(ergebnis?.einnahmenJahr ?? 0),
        ausgabenMonat: rund2(ergebnis?.ausgabenMonat ?? 0),
        ausgabenJahr: rund2(ergebnis?.ausgabenJahr ?? 0),
        ueberschussMonat: rund2((ergebnis?.einnahmenMonat ?? 0) - (ergebnis?.ausgabenMonat ?? 0)),
        ueberschussJahr: rund2((ergebnis?.einnahmenJahr ?? 0) - (ergebnis?.ausgabenJahr ?? 0)),
        auftragsbestand: {
          anzahl: Number(auftrag?.anzahl ?? 0),
          summe: rund2(auftrag?.summe ?? 0),
        },
        offeneRechnungen: { anzahl: offeneZeilen.length, summe: rund2(offenerBetrag) },
        ueberfaellig: {
          anzahl: ueberfaelligListe.length,
          summe: rund2(ueberfaelligSumme),
          aeltesteTage,
        },
      },
      ueberfaellig: ueberfaelligListe,
      faelligBald: faelligBaldListe,
      offeneBuchungen,
      kundenSalden,
    };
}

export const dashboardModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [],
  register: registerDashboardModul,
};
