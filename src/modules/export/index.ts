/**
 * Modul "Export" (Phase 7, Plan Kap. 7 & 12.6; REVIEW-MEMO-0.16.0 Phase 3).
 *
 * - Steuer-Export: CSV fuer den Steuerberater (USt-Zusammenfassung je Satz +
 *   Rechnungsdetail, DATEV-faehig: Semikolon, deutsche Zahl-/Datumsformate).
 * - DATEV-Export: Buchungs-CSV mit Kontenzuordnung (Konten/Steuerkeys als
 *   Einstellungen, Importvorlage im DATEV einmalig zuordnen).
 * - EÜR-Export: Einnahmen/Ausgaben je Monat nach Zu-/Ausfluss-Prinzip aus
 *   den importierten Bankumsaetzen.
 * - ZUGFeRD/Factur-X: EN16931-XML je finalisierter Rechnung — USt-IdNr ("VA")
 *   und Steuernummer ("0202") getrennt, CategoryCode je Satz, § 19 UStG
 *   (Kleinunternehmer) mit ExemptionReason; PDF/A-3-Einbettung via pdf-lib.
 * - Rechtliche Pruefung: Pflichtangaben nach § 14 UStG (Plan Kap. 4.4) je
 *   finalisierter Rechnung — vor dem Druck anzeigbar.
 * Rein lesend; keine eigenen Tabellen.
 */
import type { FastifyInstance } from "fastify";
import manifest from "./module.json" with { type: "json" };
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { Db } from "../../kernel/db/driver.js";
import { placeholderAt } from "../../kernel/db/driver.js";
import { holeEinstellung } from "../../kernel/settings/service.js";
import { baueRechnungPdf } from "../druck/index.js";
import { PDFDocument, PDFName } from "pdf-lib";

const OFFENE_STATUS = "('FINALISIERT','VERSENDET','TEILBEZAHLT','BEZAHLT','KORRIGIERT')";

/**
 * Alle finalisierten Status inklusive STORNIERT — fuer die USt-Zusammenfassung:
 * stornierte Rechnungen bleiben drin, damit die Gegenbuchung der
 * Gutschrift (negativ) sich periodengerecht saldiert.
 */
const ALLE_FINALISIERTEN_STATUS =
  "('FINALISIERT','VERSENDET','TEILBEZAHLT','BEZAHLT','STORNIERT','KORRIGIERT')";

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

  // Rechnungen: alle finalisierten Status (storniert bleibt drin), damit die
  // Gutschrift-Gegenbuchung sich periodengerecht saldiert (0.19.0).
  const summen = await db.all<{ ust_satz: number; netto: number; ust: number; anzahl: number }>(
    `SELECT p.ust_satz,
            SUM(p.menge * p.einzelpreis) AS netto,
            SUM(p.menge * p.einzelpreis * p.ust_satz / 100) AS ust,
            COUNT(DISTINCT r.id) AS anzahl
     FROM rechnungspost p JOIN rechnung r ON r.id = p.rechnung_id
     WHERE r.status IN ${ALLE_FINALISIERTEN_STATUS}${cond}
     GROUP BY p.ust_satz ORDER BY p.ust_satz`,
    params,
  );

  // Gutschriften (0.19.0): negative Positionen mindern die Summen je Satz.
  // Periodengleichheit ueber die Ursprungsrechnung (identische cond).
  const gutschriftSummen = await db.all<{ ust_satz: number; netto: number; ust: number }>(
    `SELECT p.ust_satz,
            SUM(p.menge * p.einzelpreis) AS netto,
            SUM(p.menge * p.einzelpreis * p.ust_satz / 100) AS ust
     FROM gutschriftspost p JOIN gutschrift g ON g.id = p.gutschrift_id
     JOIN rechnung r ON r.id = g.rechnung_id
     WHERE g.status = 'FINALISIERT'${cond}
     GROUP BY p.ust_satz`,
    params,
  );
  const summeNachSatz = new Map<number, { netto: number; ust: number; anzahl: number }>();
  for (const s of summen) {
    summeNachSatz.set(Number(s.ust_satz), {
      netto: Number(s.netto),
      ust: Number(s.ust),
      anzahl: Number(s.anzahl),
    });
  }
  for (const g of gutschriftSummen) {
    const satz = Number(g.ust_satz);
    const eintrag = summeNachSatz.get(satz) ?? { netto: 0, ust: 0, anzahl: 0 };
    eintrag.netto -= Number(g.netto);
    eintrag.ust -= Number(g.ust);
    summeNachSatz.set(satz, eintrag);
  }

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
  for (const satz of [...summeNachSatz.keys()].sort((a, b) => a - b)) {
    const s = summeNachSatz.get(satz)!;
    zeilenCsv.push(`${String(satz).replace(".", ",")};${deZahl(s.netto)};${deZahl(s.ust)};${s.anzahl}`);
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

  // GUTSCHRIFTEN (0.19.0): Korrekturen nach Finalisierung als negatives
  // Entgelt. Periodisierung ueber die Ursprungsrechnung (identische cond),
  // damit Saldo und USt-Zusammenfassung uebereinstimmen.
  const gutschriften = await db.all<{
    id: number;
    nummer: string | null;
    datum: string;
    art: string;
    begruendung: string;
    kunde_name: string;
    netto: number;
    ust: number;
    brutto: number;
  }>(
    `SELECT g.id, g.nummer, g.datum, g.art, g.begruendung,
            k.vorname || ' ' || k.nachname AS kunde_name,
            g.netto, g.ust, g.brutto
     FROM gutschrift g JOIN kunde k ON k.id = g.kunde_id
     JOIN rechnung r ON r.id = g.rechnung_id
     WHERE g.status = 'FINALISIERT'${cond}
     ORDER BY g.datum, g.id`,
    params,
  );
  if (gutschriften.length > 0) {
    zeilenCsv.push(``);
    zeilenCsv.push(`GUTSCHRIFTEN (Korrekturen nach Finalisierung);;;`);
    zeilenCsv.push(`Nummer;Gutschriftsdatum;Art;Begruendung;Kunde;Netto;USt;Brutto`);
    for (const g of gutschriften) {
      zeilenCsv.push(
        [
          g.nummer ?? `Entwurf-${g.id}`,
          isoZuDe(g.datum),
          g.art,
          csvZelle(g.begruendung ?? ""),
          csvZelle(g.kunde_name),
          deZahl(g.netto),
          deZahl(g.ust),
          deZahl(g.brutto),
        ].join(";"),
      );
    }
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
 * EN16931-VAT-CategoryCode je USt-Satz (REVIEW-MEMO-0.16.0 Phase 3):
 * - "Z" bei 0 % bzw. Kleinunternehmer (§ 19 UStG): Nullsatz, keine USt.
 * - "S" bei jedem Regelsatz (19/12/7/5 %): EN16931 differenziert die Hohe
 *   nicht per Code, sondern per Percent — der ermässigte Satz bleibt "S".
 * - "E" (steuerfrei, z.B. § 4 UStG) benoetigt ein Befreiungs-Kennzeichen je
 *   Position; folgt, sobald das Rechnungs-Modul Freigabe je Position bietet.
 */
function ustCategoryCode(satz: number, kleinunternehmer: boolean): string {
  if (kleinunternehmer || satz === 0) return "Z";
  return "S";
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

  // firma ist Record<string,string> (Snapshot); kleinunternehmer kommt als
  // Boolean aus dem JSON — bewusster Typwechsel ueber den Cast.
  const kleinunternehmer = (firma as Record<string, unknown>).kleinunternehmer === true;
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
  // Registrations-IDs getrennt (REVIEW-MEMO-0.16.0 Phase 3): USt-IdNr => "VA"
  // (EU-Schema), deutsche Steuernummer => "0202". Bislang wurde beides unter
  // "VA" vereinheitlicht — fuer Finanzamt und Banken jeweils falsch zugeordnet.
  if (firma.ust_id) {
    teile.push("        <ram:SpecifiedTaxRegistration>");
    teile.push(`          <ram:ID schemeID="VA">${xmlEscape(firma.ust_id)}</ram:ID>`);
    teile.push("        </ram:SpecifiedTaxRegistration>");
  }
  if (firma.steuer_nr) {
    teile.push("        <ram:SpecifiedTaxRegistration>");
    teile.push(`          <ram:ID schemeID="0202">${xmlEscape(firma.steuer_nr)}</ram:ID>`);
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
    teile.push(`        <ram:CategoryCode>${ustCategoryCode(satz, kleinunternehmer)}</ram:CategoryCode>`);
    if (kleinunternehmer) {
      // § 19 UStG: keine Umsatzsteuer — Percent 0 und Befreiungshinweis, damit
      // die XML-Blöcke intern konsistent bleiben (unabhaengig vom gespeicherten
      // Satz der Positionen).
      teile.push("        <ram:Percent>0.00</ram:Percent>");
      teile.push(`        <ram:TaxableAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(eintrag.netto)}</ram:TaxableAmount>`);
      teile.push(`        <ram:TaxAmount currencyID="${xmlEscape(rechnung.waehrung)}">0.00</ram:TaxAmount>`);
      teile.push("        <ram:ExemptionReason>§ 19 UStG — Kleinunternehmerregelung, keine Umsatzsteuer</ram:ExemptionReason>");
    } else {
      teile.push(`        <ram:Percent>${zahl2(satz)}</ram:Percent>`);
      teile.push(`        <ram:TaxableAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(eintrag.netto)}</ram:TaxableAmount>`);
      teile.push(`        <ram:TaxAmount currencyID="${xmlEscape(rechnung.waehrung)}">${zahl2(eintrag.ust)}</ram:TaxAmount>`);
    }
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
    // Kleinunternehmer (§ 19 UStG) darf keine USt ausweisen (Memo 0.16.0 Phase 3).
    if ((firma as Record<string, unknown>).kleinunternehmer === true && r.ust > 0.005) {
      Verstöße.push("Kleinunternehmer (§ 19 UStG) — Rechnung weist Umsatzsteuer aus");
    }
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

/**
 * DATEV-fähiger Export (REVIEW-MEMO-0.16.0 Phase 3b): sauber importierbare CSV
 * mit deutschen Formaten und Kontenzuordnung. Kein echtes DATEV-Fixpositions-
 * format (Buchungsstapel-Datei), sondern eine CSV, deren Spalten der
 * Steuerberater in DATEV einmalig als Importvorlage zuordnet. Je Rechnung:
 * eine Erlöks-Zeile (Konto aus "datev_erloeskonto", Default 8400) plus je
 * USt-Satz eine Steuerkey-Zeile ("datev_ust_key_19/7/5", Defaults 3421/3422/
 * 3423 — Vorschläge, im DATEV-Mapping anpassbar).
 */
export async function baueDatevCsv(db: Db, von: string, bis: string): Promise<string> {
  const { cond, params } = zeitraumCond(db.dialect, von, bis);
  const erloeskonto = (await holeEinstellung(db, "datev_erloeskonto")) || "8400";
  const ustKeys: Record<string, string> = {
    "19": (await holeEinstellung(db, "datev_ust_key_19")) || "3421",
    "7": (await holeEinstellung(db, "datev_ust_key_7")) || "3422",
    "5": (await holeEinstellung(db, "datev_ust_key_5")) || "3423",
  };

  const zeilen = await db.all<{
    id: number;
    nummer: string | null;
    datum: string;
    leistung_datum: string | null;
    kunde_name: string;
    netto: number;
  }>(
    `SELECT r.id, r.nummer, r.datum, r.leistung_datum,
            k.vorname || ' ' || k.nachname AS kunde_name, r.netto
     FROM rechnung r JOIN kunde k ON k.id = r.kunde_id
     WHERE r.status IN ${OFFENE_STATUS}${cond}
     ORDER BY COALESCE(r.leistung_datum, r.datum), r.id`,
    params,
  );
  const ustZeilen = await db.all<{ rechnung_id: number; ust_satz: number; ust: number }>(
    `SELECT r.id AS rechnung_id, p.ust_satz,
            SUM(p.menge * p.einzelpreis * p.ust_satz / 100) AS ust
     FROM rechnungspost p JOIN rechnung r ON r.id = p.rechnung_id
     WHERE r.status IN ${OFFENE_STATUS}${cond}
     GROUP BY r.id, p.ust_satz`,
    params,
  );
  const ustNachRechnung = new Map<number, { satz: number; ust: number }[]>();
  for (const u of ustZeilen) {
    const liste = ustNachRechnung.get(u.rechnung_id) ?? [];
    liste.push({ satz: u.ust_satz, ust: u.ust });
    ustNachRechnung.set(u.rechnung_id, liste);
  }

  // Gutschriften (0.19.0): negative USt-Zeilen als Korrekturen nach
  // Finalisierung. Buchungsdatum = Gutschriftsdatum (Korrekturzeitpunkt),
  // Periodenfilter ueber die Ursprungsrechnung wie bei der USt-Zusammenfassung.
  const gutschriftUst = await db.all<{
    nummer: string | null;
    datum: string;
    ust_satz: number;
    ust: number;
  }>(
    `SELECT g.nummer, g.datum, p.ust_satz,
            SUM(p.menge * p.einzelpreis * p.ust_satz / 100) AS ust
     FROM gutschriftspost p JOIN gutschrift g ON g.id = p.gutschrift_id
     JOIN rechnung r ON r.id = g.rechnung_id
     WHERE g.status = 'FINALISIERT'${cond}
     GROUP BY g.nummer, g.datum, p.ust_satz`,
    params,
  );

  const csv: string[] = [];
  csv.push(["Buchungsdatum", "Beleg", "Belegtext", "Konto", "Steuerkey", "Betrag", "Waehrung"].join(";"));
  for (const z of zeilen) {
    const buchungsdatum = isoZuDe(z.leistung_datum ?? z.datum);
    const beleg = z.nummer ?? `Entwurf-${z.id}`;
    csv.push([buchungsdatum, beleg, csvZelle(z.kunde_name), erloeskonto, "", deZahl(z.netto), "EUR"].join(";"));
    for (const u of ustNachRechnung.get(z.id) ?? []) {
      if (u.ust <= 0.005) continue; // Nullsatz/Kleinunternehmer: keine USt-Zeile
      const key = ustKeys[String(u.satz)] ?? "";
      csv.push([buchungsdatum, beleg, csvZelle(z.kunde_name), "", key, deZahl(u.ust), "EUR"].join(";"));
    }
  }
  for (const g of gutschriftUst) {
    const ust = Number(g.ust);
    if (Math.abs(ust) <= 0.005) continue;
    const key = ustKeys[String(g.ust_satz)] ?? "";
    csv.push([isoZuDe(g.datum), g.nummer ?? "", "Gutschrift", "", key, deZahl(-ust), "EUR"].join(";"));
  }
  return `\uFEFF${csv.join("\r\n")}\r\n`;
}

/**
 * EÜR-fähige Daten (REVIEW-MEMO-0.16.0 Phase 3d): Einnahmen und Ausgaben je
 * Monat nach Zu-/Ausfluss-Prinzip aus den importierten Bankumsaetzen
 * (Tabelle "zahlung"). Positive Buchungen = Einnahmen, negative = Ausgaben;
 * der Ueberschuss ist die Gewinnermittlung-Grundlage fuer die EÜR.
 * Ehrliches Limit: ohne Bank-Import ist die Auswertung leer — ein eigenes
 * Kassenbuch-Modul (Ausgaben-Erfassung) ist geplant (CHANGELOG "Geplant").
 */
export async function baueEuerCsv(db: Db, jahr: number): Promise<string> {
  const zeilen = await db.all<{ monat: string; einnahmen: number; ausgaben: number }>(
    `SELECT SUBSTR(buchungsdatum, 1, 7) AS monat,
            COALESCE(SUM(CASE WHEN betrag > 0 THEN betrag ELSE 0 END), 0) AS einnahmen,
            COALESCE(SUM(CASE WHEN betrag < 0 THEN -betrag ELSE 0 END), 0) AS ausgaben
     FROM zahlung
     WHERE SUBSTR(buchungsdatum, 1, 4) = ${placeholderAt(db.dialect, 1)}
     GROUP BY SUBSTR(buchungsdatum, 1, 7)
     ORDER BY monat`,
    [String(jahr)],
  );
  const csv: string[] = [];
  csv.push(`EUER-AUSWERTUNG (Zu-/Ausfluss-Prinzip);;;`);
  csv.push(`Jahr;${String(jahr)};;;`);
  csv.push(`Monat;Einnahmen;Ausgaben;Ueberschuss`);
  let sumEinnahmen = 0;
  let sumAusgaben = 0;
  for (const z of zeilen) {
    sumEinnahmen += z.einnahmen;
    sumAusgaben += z.ausgaben;
    csv.push(`${z.monat};${deZahl(z.einnahmen)};${deZahl(z.ausgaben)};${deZahl(z.einnahmen - z.ausgaben)}`);
  }
  csv.push(`Gesamt;${deZahl(sumEinnahmen)};${deZahl(sumAusgaben)};${deZahl(sumEinnahmen - sumAusgaben)}`);
  csv.push(``);
  csv.push(`Hinweis;Basis sind importierte Konto-Umsaetze (Tabelle zahlung);negative Buchungen = Ausgaben;;`);
  return `\uFEFF${csv.join("\r\n")}\r\n`;
}

/**
 * Bettet das ZUGFeRD/Factur-X-XML als Anhang in das Rechnungs-PDF und ergaenzt
 * XMP-Metadaten (PDF/A-3-Struktur, REVIEW-MEMO-0.16.0 Phase 3c). pdf-lib:
 * Anhang via document.attach, XMP-Stream in den Dokument-Katalog.
 * Stand 0.19.0: das Druck-Modul bettet Arial-TTF (public/fonts) in alle
 * erzeugten PDFs ein (metrisch zu Helvetica — das Layout bleibt gleich).
 * Ehrliches Limit: die strenge veraPDF-Validierung (XMP/ICC/Profil) steht
 * weiterhin aus; die Struktur (eingebettetes XML + XMP + Fonts) steht.
 */
async function betteZugferdInsPdf(pdf: Buffer, xml: string, dateiname: string): Promise<Buffer> {
  const doc = await PDFDocument.load(pdf);
  await doc.attach(Buffer.from(xml, "utf-8"), dateiname, {
    mimeType: "application/xml",
    description: "ZUGFeRD/Factur-X (EN 16931)",
  });
  // XMP-Paket — PDF/A-3 verlangt Metadaten im XMP-Format.
  const xmp =
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">' +
    "<pdf:Keywords>ZUGFeRD/Factur-X EN 16931</pdf:Keywords>" +
    "</rdf:Description>" +
    "</rdf:RDF>" +
    "</x:xmpmeta>" +
    '<?xpacket end="w"?>';
  const stream = doc.context.stream(Buffer.from(xmp, "utf-8"), {
    Type: doc.context.obj("Meta"),
    Subtype: doc.context.obj("XML"),
  });
  const ref = doc.context.register(stream);
  doc.catalog.set(PDFName.of("Metadata"), ref);
  return Buffer.from(await doc.save());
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

  // ---- DATEV-fähiger Export (Buchungs-CSV mit Kontenzuordnung) ----
  app.get("/api/export/datev", async (req, reply) => {
    const query = req.query as { von?: string; bis?: string };
    const von = typeof query.von === "string" ? query.von.trim() : "";
    const bis = typeof query.bis === "string" ? query.bis.trim() : "";
    const csv = await baueDatevCsv(db, von, bis);
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="datev-export.csv"`)
      .send(csv);
  });

  // ---- EÜR-fähige Daten (Einnahmen/Ausgaben je Monat, Zu-/Ausfluss) ----
  app.get("/api/export/euer", async (req, reply) => {
    const query = req.query as { jahr?: string };
    const jahr = Number(query.jahr ?? String(new Date().getFullYear()));
    if (!Number.isInteger(jahr) || jahr < 2000 || jahr > 2100) {
      return reply.code(400).send({ fehler: "jahr: vierstelliges Jahr erwartet" });
    }
    const csv = await baueEuerCsv(db, jahr);
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="euer-${String(jahr)}.csv"`)
      .send(csv);
  });

  // ---- E-Rechnung: PDF mit eingebettetem ZUGFeRD/Factur-X-XML ----
  app.get("/api/export/rechnungen/:rechnungId/e-rechnung", async (req, reply) => {
    const rechnungId = Number((req.params as { rechnungId: string }).rechnungId);
    if (!Number.isInteger(rechnungId) || rechnungId <= 0) {
      return reply.code(400).send({ fehler: "rechnungId: positive Ganzzahl erwartet" });
    }
    const xml = await baueZugferdXml(db, rechnungId);
    if (xml === null) {
      return reply.code(404).send({ fehler: "Rechnung nicht gefunden oder noch Entwurf" });
    }
    const pdf = await baueRechnungPdf(db, rechnungId);
    if (pdf === null) {
      return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    }
    const buffer = await betteZugferdInsPdf(pdf, xml, `rechnung-${String(rechnungId)}.xml`);
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="e-rechnung-${String(rechnungId)}.pdf"`)
      .send(buffer);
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