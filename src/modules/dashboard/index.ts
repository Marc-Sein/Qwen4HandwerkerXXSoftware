/**
 * Modul "Dashboard" (Phase 5, Plan Kap. 4.5): Finanzuebersicht auf einen Blick.
 *
 * - GET /api/dashboard — ein Aggregat fuer die kuenftige PWA:
 *     kpis:            Umsatz Monat/Jahr, Zahlungseingaenge Monat,
 *                      offene Rechnungen (Anzahl + Summe), ueberfaellig
 *                      (Anzahl + Summe +aelteste Tage)
 *     ueberfaellig:    Liste ueberfaelliger Rechnungen (Tagen ueberfaellig)
 *     faelligBald:     anstehende Zahlungsfaeligkeiten (naechste 14 Tage)
 *     offeneBuchungen: nicht zugeordnete Zahlungen ("offene Buchungen")
 *     kundenSalden:    offen/bezahlt je Kunde
 *
 * Rein lesend — keine eigenen Tabellen, keine Events. Alle Zahlen abgeleitet
 * aus einer Quelle (Rechnungen, Zahlungen, Zuordnungen, Kunden).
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

    // Umsatz: finalisierte (nicht stornierte) Rechnungen per Rechnungsdatum
    const umsatz = await db.one<{ monat: number; jahr: number }>(
      `SELECT COALESCE(SUM(CASE WHEN datum >= ${placeholderAt(db.dialect, 1)} THEN brutto END), 0) AS monat,
              COALESCE(SUM(brutto), 0) AS jahr
       FROM rechnung
       WHERE status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','BEZAHLT')
         AND datum >= ${placeholderAt(db.dialect, 2)}`,
      [monatsAnfangIso(), jahresAnfangIso()],
    );

    // Zahlungseingaenge (positive Buchungen) im laufenden Monat
    const eingaenge = await db.one<{ summe: number }>(
      `SELECT COALESCE(SUM(betrag), 0) AS summe FROM zahlung
       WHERE betrag > 0 AND buchungsdatum >= ${placeholderAt(db.dialect, 1)}`,
      [monatsAnfangIso()],
    );

    // Offene (nicht voll bezahlte) finalisierte Rechnungen
    const offeneZeilen = await db.all<OffeneRechnungZeile>(
      `SELECT r.id, r.nummer, r.kunde_id, r.brutto, r.faellig,
              COALESCE((SELECT SUM(z.betrag) FROM zahlung_zuordnung z
                        WHERE z.rechnung_id = r.id AND z.bestaetigt = 1), 0) AS zugeordnet
       FROM rechnung r
       WHERE r.nummer IS NOT NULL
         AND r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT')
         AND r.zahlungsstatus <> 'BEZAHLT'`,
    );

    const kunden = await db.all<{ id: number; vorname: string; nachname: string }>(
      "SELECT id, vorname, nachname FROM kunde",
    );
    const kundenNamen = new Map(kunden.map((k) => [k.id, [k.vorname, k.nachname].filter((t) => t.length > 0).join(" ")]));

    // Kunden-Salden ueber ALLE finalisierten Rechnungen (auch voll bezahlte),
    // damit ein Kunde nach Zahlung nicht aus der Uebersicht verschwindet.
    const saldenZeilen = await db.all<{ kunde_id: number; brutto: number; status: string; zugeordnet: number }>(
      `SELECT r.kunde_id, r.brutto, r.status,
              COALESCE((SELECT SUM(z.betrag) FROM zahlung_zuordnung z
                        WHERE z.rechnung_id = r.id AND z.bestaetigt = 1), 0) AS zugeordnet
       FROM rechnung r
       WHERE r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','BEZAHLT')`,
    );
    const saldoByKunde = new Map<number, { offen: number; bezahlt: number }>();
    for (const zeile of saldenZeilen) {
      const saldo = saldoByKunde.get(zeile.kunde_id) ?? { offen: 0, bezahlt: 0 };
      saldo.bezahlt += Number(zeile.zugeordnet);
      if (zeile.status !== "BEZAHLT") {
        saldo.offen += Math.max(0, Number(zeile.brutto) - Number(zeile.zugeordnet));
      }
      saldoByKunde.set(zeile.kunde_id, saldo);
    }

    let offenerBetrag = 0;
    let ueberfaelligSumme = 0;
    let aeltesteTage = 0;
    const ueberfaelligListe: Array<Record<string, unknown>> = [];
    const faelligBaldListe: Array<Record<string, unknown>> = [];

    for (const zeile of offeneZeilen) {
      const offen = rund2(Math.max(0, zeile.brutto - zeile.zugeordnet));
      offenerBetrag += offen;

      const basis = {
        id: zeile.id,
        nummer: zeile.nummer,
        kunde: kundenNamen.get(zeile.kunde_id) ?? `Kunde ${zeile.kunde_id}`,
        brutto: zeile.brutto,
        zugeordnet: rund2(zeile.zugeordnet),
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
        zahlungseingaengeMonat: rund2(eingaenge?.summe ?? 0),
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
