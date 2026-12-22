/**
 * Modul "Export" (Phase 7, Plan Kap. 7 & 12.6).
 *
 * - Steuer-Export: CSV fuer den Steuerberater (USt-Zusammenfassung je Satz +
 *   Rechnungsdetail, DATEV-faehig: Semikolon, deutsche Zahl-/Datumsformate).
 * - ZUGFeRD/Factur-X: EN16931-XML je finalisierter Rechnung (PDF/A-3-Einbettung
 *   folgt mit dem Druck-Modul).
 * - Rechtliche Pruefung: Pflichtangaben nach § 14 UStG (Plan Kap. 4.4) je
 *   finalisierter Rechnung — vor dem Druck anzeigbar.
 * Rein lesend; keine eigenen Tabellen.
 */
import type { FastifyInstance } from "fastify";
import manifest from "./module.json" with { type: "json" };
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { Db } from "../../kernel/db/driver.js";
import { placeholderAt } from "../../kernel/db/driver.js";

const OFFENE_STATUS = "('FINALISIERT','VERSENDET','TEILBEZAHLT','BEZAHLT')";

function xmlEscape(wert: string): string {
  return wert
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Deutsche Zahlform (Komma) fuer CSV/DATEV. */
function deZahl(wert: number): string {
  return Number(wert).toFixed(2).replace(".", ",");
}

function isoZuDe(iso: string): string {
  if (!iso) return "";
  const [j, m, t] = iso.slice(0, 10).split("-");
  return `${t}.${m}.${j}`;
}

function csvZelle(wert: string | number): string {
  const s = String(wert);
  return /[;"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

interface SteuerZeile {
  id: number;
  nummer: string | null;
  datum: string;
  leistung_datum: string | null;
  kunde_name: string;
  netto: number;
  ust: number;
  brutto: number;
  waehrung: string;
  zahlungsstatus: string;
}

/** Zeitraum-Filter auf COALESCE(leistung_datum, datum), beide optional. */
function zeitraumCond(dialect: "sqlite" | "postgres", von: string, bis: string): { cond: string; params: string[] } {
  const cond: string[] = [];
  const params: string[] = [];
  if (von) {
    params.push(von);
    cond.push(`COALESCE(r.leistung_datum, r.datum) >= ${placeholderAt(dialect, params.length)}`);
  }
  if (bis) {
    params.push(bis);
    cond.push(`COALESCE(r.leistung_datum, r.datum) <= ${placeholderAt(dialect, params.length)}`);
  }
  return { cond: cond.length > 0 ? ` AND ${cond.join(" AND ")}` : "", params };
}

/** USt-Zusammenfassung je Satz + Rechnungsdetail als CSV-Text (mit BOM). */
export async function baueSteuerCsv(db: Db, von: string, bis: string): Promise<string> {
  const { cond, params } = zeitraumCond(db.dialect, von, bis);

  const summen = await db.all<{ ust_satz: number; netto: number; ust: number; anzahl: number }>(
    `SELECT p.ust_satz,
            SUM(p.menge * p.einzelpreis) AS netto,
            SUM(p.menge * p.einzelpreis * p.ust_satz / 100) AS ust,
            COUNT(DISTINCT r.id) AS anzahl
     FROM rechnungspost p JOIN rechnung r ON r.id = p.rechnung_id
     WHERE r.status IN ${OFFENE_STATUS}${cond}
     GROUP BY p.ust_satz ORDER BY p.ust_satz`,
    params,
  );

  const zeilen = await db.all<SteuerZeile>(
    `SELECT r.id, r.nummer, r.datum, r.leistung_datum,
            k.vorname || ' ' || k.nachname AS kunde_name,
            r.netto, r.ust, r.brutto, r.waehrung, r.zahlungsstatus
     FROM rechnung r JOIN kunde k ON k.id = r.kunde_id
     WHERE r.status IN ${OFFENE_STATUS}${cond}
     ORDER BY COALESCE(r.leistung_datum, r.datum), r.id`,
    params,
  );

  const zeilenCsv: string[] = [];
  zeilenCsv.push(`UMSATZSTEUER-ZUSAMMENFASSUNG;;;`);
  if (von || bis) zeilenCsv.push(`Zeitraum;${isoZuDe(von) || "offen"};bis;${isoZuDe(bis) || "offen"};`);
  zeilenCsv.push(`USt-Satz%;Netto;USt-Betrag;Rechnungen`);
  for (const s of summen) {
    zeilenCsv.push(`${String(s.ust_satz).replace(".", ",")};${deZahl(s.netto)};${deZahl(s.ust)};${s.anzahl}`);
  }
  zeilenCsv.push(``);
  zeilenCsv.push(`RECHNUNGSDETAIL (DATEV-faehig);;;;`);
  zeilenCsv.push(`Nummer;Rechnungsdatum;Leistungsdatum;Kunde;Netto;USt;Brutto;Waehrung;Zahlungsstatus`);
  for (const z of zeilen) {
    zeilenCsv.push(
      [
        z.nummer ?? `Entwurf-${z.id}`,
        isoZuDe(z.datum),
        isoZuDe(z.leistung_datum ?? z.datum),
        csvZelle(z.kunde_name),
        deZahl(z.netto),
        deZahl(z.ust),
        deZahl(z.brutto),
        z.waehrung,
        z.zahlungsstatus,
      ].join(";"),
    );
  }
  return `\uFEFF${zeilenCsv.join("\r\n")}\r\n`;
}

interface ZugferdRechnung {
  id: number;
  nummer: string | null;
  datum: string;
  leistung_datum: string | null;
  status: string;
  waehrung: string;
  netto: number;
  ust: number;
  brutto: number;
  kunde_snapshot: string | null;
  firma_snapshot: string | null;
}

interface PostZeile {
  pos_nr: number;
  beschreibung: string;
  menge: number;
  einzelpreis: number;
  ust_satz: number;
}

function zahl2(wert: number): string {
  return Number(wert).toFixed(2);
}

/**
 * ZUGFeRD/Factur-X-XML (EN16931, Profil "EN 16931") fuer eine finalisierte
 * Rechnung. Die Einbettung in PDF/A-3 erfolgt mit dem Druck-Modul.
 */
export async function baueZugferdXml(db: Db, rechnungId: number): Promise<string | null> {
  const rechnung = await db.one<ZugferdRechnung>(
    `SELECT id, nummer, datum, leistung_datum, status, waehrung, netto, ust, brutto,
            kunde_snapshot, firma_snapshot
     FROM rechnung WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [rechnungId],
  );
  if (!rechnung || rechnung.status === "ENTWURF") return null;

  const kunde = rechnung.kunde_snapshot ? (JSON.parse(rechnung.kunde_snapshot) as Record<string, string>) : {};
  const firma = rechnung.firma_snapshot ? (JSON.parse(rechnung.firma_snapshot) as Record<string, string>) : {};
  const posten = await db.all<PostZeile>(
    `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz
     FROM rechnungspost WHERE rechnung_id = ${placeholderAt(db.dialect, 1)} ORDER BY pos_nr`,
    [rechnungId],
  );

  // USt je Satz fuer die Header-Aufschluesselung (EN16931).
  const ustJeSatz = new Map<number, { netto: number; ust: number }>();
  for (const p of posten) {
    const netto = p.menge * p.einzelpreis;
    const ust = (netto * p.ust_satz) / 100;
    const eintrag = ustJeSatz.get(p.ust_satz) ?? { netto: 0, ust: 0 };
    eintrag.netto += netto;
    eintrag.ust += ust;
    ustJeSatz.set(p.ust_satz, eintrag);
  }

  const steuerNr = firma.steuer_nr || firma.ust_id || "";
  const kundeName = [kunde.vorname, kunde.nachname].filter(Boolean).join(" ");
  const firmaName = firma.name ?? "";

  const teile: string[] = [];
  teile.push('<?xml version="1.0" encoding="UTF-8"?>');
  teile.push(
    '<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" ' +
      'xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100">',
  );
  teile.push("  <rsm:ExchangedDocumentContext>");
  teile.push("    <ram:GuidelineSpecifiedDocumentContextParameter>");
  teile.push("      <ram:ID>urn:cen.eu:en16931:2017</ram:ID>");
  teile.push("    </ram:GuidelineSpecifiedDocumentContextParameter>");
  teile.push("  </rsm:ExchangedDocumentContext>");
  teile.push("  <rsm:ExchangedDocument>");
  teile.push(`    <ram:ID>${xmlEscape(rechnung.nummer ?? `Entwurf-${rechnung.id}`)}</ram:ID>`);
  teile.push("    <ram:TypeCode>380</ram:TypeCode>");
  teile.push(`    <ram:IssueDateTime>${xmlEscape(rechnung.datum.slice(0, 10))}</ram:IssueDateTime>`);
  teile.push("  </rsm:ExchangedDocument>");
  teile.push("  <rsm:SupplyChainTradeTransaction>");
  teile.push("    <ram:ApplicableHeaderTradeAgreement>");
  teile.push("      <ram:SellerTradeParty>");
  teile.push(`        <ram:Name>${xmlEscape(firmaName)}</ram:Name>`);
  teile.push("        <ram:PostalTradeAddress>");
  teile.push(`          <ram:StreetName>${xmlEscape(firma.strasse ?? "")}</ram:StreetName>`);
  teile.push(`          <ram:PostcodeCode>${xmlEscape(firma.plz ?? "")}</ram:PostcodeCode>`);
  teile.push(`          <ram:CityName>${xmlEscape(firma.ort ?? "")}</ram:CityName>`);
  teile.push("          <ram:CountryID>DE</ram:CountryID>");
  teile.push("        </ram:PostalTradeAddress>");
  if (steuerNr) {
    teile.push("        <ram:SpecifiedTaxRegistration>");
    teile.push(`          <ram:ID schemeID="VA">${xmlEscape(steuerNr)}</ram:ID>`);
    teile.push("        </ram:SpecifiedTaxRegistration>");
  }
  teile.push("      </ram:SellerTradeParty>");
  teile.push("      <ram:BuyerTradeParty>");
  teile.push(`        <ram:Name>${xmlEscape(kundeName)}</ram:Name>`);
  teile.push("        <ram:PostalTradeAddress>");
  teile.push(`          <ram:StreetName>${xmlEscape(kunde.strasse ?? "")}</ram:StreetName>`);
  teile.push(`          <ram:PostcodeCode>${xmlEscape(kunde.plz ?? "")}</ram:PostcodeCode>`);
  teile.push(`          <ram:CityName>${xmlEscape(kunde.ort ?? "")}</ram:CityName>`);
  teile.push("          <ram:CountryID>DE</ram:CountryID>");
  teile.push("        </ram:PostalTradeAddress>");
  teile.push("      </ram:BuyerTradeParty>");
  teile.push("    </ram:ApplicableHeaderTradeAgreement>");
  teile.push("    <ram:ApplicableHeaderTradeSettlement>");
  teile.push(`      <ram:PaymentReference>${xmlEscape(rechnung.nummer ?? `Entwurf-${rechnung.id}`)}</ram:PaymentReference>`);
  teile.push(`      <ram:CurrencyCode>${xmlEscape(rechnung.waehrung)}</ram:CurrencyCode>`);
  for (const [satz, eintrag] of ustJeSatz) {
    teile.push("      <ram:ApplicableTradeTax>");
    teile.push("        <ram:TypeCode>VAT</ram:TypeCode>");
    teile.push("        <ram:CategoryCode>S</ram:CategoryCode>");
    teile.push(`        <ram:Percent>${zahl2(satz)}</ram:Percent>`);
    teile.push(`        <ram:TaxableAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(eintrag.netto)}</ram:TaxableAmount>`);
    teile.push(`        <ram:TaxAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(eintrag.ust)}</ram:TaxAmount>`);
    teile.push("      </ram:ApplicableTradeTax>");
  }
  teile.push("      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>");
  teile.push(`        <ram:LineTotalAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(rechnung.netto)}</ram:LineTotalAmount>`);
  teile.push(`        <ram:VATTotalAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(rechnung.ust)}</ram:VATTotalAmount>`);
  teile.push(`        <ram:GrandTotalAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(rechnung.brutto)}</ram:GrandTotalAmount>`);
  teile.push(`        <ram:DuePayableAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(rechnung.brutto)}</ram:DuePayableAmount>`);
  teile.push("      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>");
  teile.push("    </ram:ApplicableHeaderTradeSettlement>");
  for (const p of posten) {
    const netto = p.menge * p.einzelpreis;
    teile.push("    <ram:ApplicableSupplyChainTradeLineItem>");
    teile.push("      <ram:AssociatedDocumentLineDocument>");
    teile.push(`        <ram:LineID>${p.pos_nr}</ram:LineID>`);
    teile.push("      </ram:AssociatedDocumentLineDocument>");
    teile.push("      <ram:SpecifiedTradeProduct>");
    teile.push(`        <ram:Name>${xmlEscape(p.beschreibung)}</ram:Name>`);
    teile.push("      </ram:SpecifiedTradeProduct>");
    teile.push("      <ram:SpecifiedLineTradeAgreement>");
    teile.push("        <ram:NetPriceProductTradePrice>");
    teile.push(`          <ram:ChargeAmount>${zahl2(p.einzelpreis)}</ram:ChargeAmount>`);
    teile.push("        </ram:NetPriceProductTradePrice>");
    teile.push("      </ram:SpecifiedLineTradeAgreement>");
    teile.push("      <ram:SpecifiedLineTradeDelivery>");
    teile.push(`        <ram:BilledQuantity unitCode="C62">${zahl2(p.menge)}</ram:BilledQuantity>`);
    teile.push("      </ram:SpecifiedLineTradeDelivery>");
    teile.push("      <ram:SpecifiedLineTradeSettlement>");
    teile.push("        <ram:SpecifiedTradeSettlementLineMonetarySummation>");
    teile.push(`          <ram:LineTotalAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(netto)}</ram:LineTotalAmount>`);
    teile.push("        </ram:SpecifiedTradeSettlementLineMonetarySummation>");
    teile.push("      </ram:SpecifiedLineTradeSettlement>");
    teile.push("    </ram:ApplicableSupplyChainTradeLineItem>");
  }
  teile.push("  </rsm:SupplyChainTradeTransaction>");
  teile.push("</rsm:CrossIndustryInvoice>");
  return teile.join("\n");
}

interface Verstoß {
  rechnungId: number;
  nummer: string | null;
  Verstöße: string[];
}

/**
 * Rechtliche Pruefung gegen § 14 UStG (Plan Kap. 4.4): Pflichtangaben je
 * finalisierter Rechnung. Vor dem Druck anzeigbar (Druck-Modul ruft das auf).
 */
export async function pruefeUstG(db: Db, rechnungId?: number): Promise<Verstoß[]> {
  const params: unknown[] = [];
  let cond = "";
  if (rechnungId !== undefined) {
    params.push(rechnungId);
    cond = ` AND r.id = ${placeholderAt(db.dialect, 1)}`;
  }
  const rechnungen = await db.all<ZugferdRechnung>(
    `SELECT r.id, r.nummer, r.datum, r.leistung_datum, r.status, r.waehrung, r.netto, r.ust, r.brutto,
            r.kunde_snapshot, r.firma_snapshot
     FROM rechnung r
     WHERE r.status IN ${OFFENE_STATUS}${cond}
     ORDER BY r.id`,
    params,
  );

  const ergebnis: Verstoß[] = [];
  for (const r of rechnungen) {
    const firma = r.firma_snapshot ? (JSON.parse(r.firma_snapshot) as Record<string, string>) : {};
    const kunde = r.kunde_snapshot ? (JSON.parse(r.kunde_snapshot) as Record<string, string>) : {};
    const posten = await db.all<PostZeile>(
      `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz
       FROM rechnungspost WHERE rechnung_id = ${placeholderAt(db.dialect, 1)} ORDER BY pos_nr`,
      [r.id],
    );

    const Verstöße: string[] = [];
    if (!r.nummer) Verstöße.push("Rechnungsnummer fehlt");
    if (!r.datum) Verstöße.push("Rechnungsdatum fehlt");
    if (!r.leistung_datum) Verstöße.push("Leistungsdatum fehlt");
    if (!firma.name) Verstöße.push("Firmenname des Leistenden fehlt");
    if (!firma.strasse || !firma.plz || !firma.ort) Verstöße.push("Firmenadresse fehlt");
    if (!firma.steuer_nr && !firma.ust_id) Verstöße.push("Steuernummer/USt-IdNr. des Leistenden fehlt");
    if (!kunde.vorname && !kunde.nachname) Verstöße.push("Kundenname fehlt");
    if (!kunde.strasse || !kunde.plz || !kunde.ort) Verstöße.push("Kundenadresse fehlt");
    for (const p of posten) {
      if (!p.beschreibung) Verstöße.push(`Position ${p.pos_nr}: Art der Leistung fehlt`);
      if (!(p.menge > 0)) Verstöße.push(`Position ${p.pos_nr}: Menge fehlt/ungueltig`);
      if (!(p.einzelpreis > 0)) Verstöße.push(`Position ${p.pos_nr}: Einzelpreis fehlt/ungueltig`);
      if (p.ust_satz < 0) Verstöße.push(`Position ${p.pos_nr}: USt-Satz fehlt`);
    }
    if (posten.length === 0) Verstöße.push("Keine Positionen auf der Rechnung");
    if (Math.abs(r.netto + r.ust - r.brutto) > 0.01) {
      Verstöße.push(`Summen inconsistent (Netto+USt != Brutto)`);
    }
    ergebnis.push({ rechnungId: r.id, nummer: r.nummer, Verstöße });
  }
  return ergebnis;
}

export function registerExportModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db } = ctx;

  // ---- Steuer-Export (CSV fuer den Steuerberater) ----
  app.get("/api/export/steuer", async (req, reply) => {
    const query = req.query as { von?: string; bis?: string };
    const von = typeof query.von === "string" ? query.von.trim() : "";
    const bis = typeof query.bis === "string" ? query.bis.trim() : "";
    const csv = await baueSteuerCsv(db, von, bis);
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="steuer-export.csv"`)
      .send(csv);
  });

  // ---- ZUGFeRD/Factur-X-XML je finalisierter Rechnung ----
  app.get("/api/export/zugferd/:rechnungId", async (req, reply) => {
    const rechnungId = Number((req.params as { rechnungId: string }).rechnungId);
    if (!Number.isInteger(rechnungId) || rechnungId <= 0) {
      return reply.code(400).send({ fehler: "rechnungId: positive Ganzzahl erwartet" });
    }
    const xml = await baueZugferdXml(db, rechnungId);
    if (xml === null) {
      return reply.code(404).send({ fehler: "Rechnung nicht gefunden oder noch Entwurf" });
    }
    return reply
      .header("content-type", "application/xml; charset=utf-8")
      .header("content-disposition", `attachment; filename="rechnung-${rechnungId}.xml"`)
      .send(xml);
  });

  // ---- Rechtliche Pruefung § 14 UStG ----
  app.get("/api/export/validierung", async (req) => {
    const query = req.query as { rechnungId?: string };
    const einzeln = typeof query.rechnungId === "string" ? Number(query.rechnungId) : undefined;
    const pruefungen = await pruefeUstG(db, einzeln);
    return { pruefungen };
  });
}

export const exportModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [],
  register: registerExportModul,
};