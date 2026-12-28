/**
 * Eingangsbelege (E-Rechnungs-Empfang, Phase 4): ZUGFeRD/Factur-X erkennen
 * und parsen — geteilt zwischen dem Email-Modul (Erkennung waehrend der
 * Synchronisierung) und dem Buchhaltungs-Modul (Import-Endpoint +
 * E-Rechnung-Empfang-Event).
 *
 * Zwei Traeger werden unterstuetzt:
 * - ZUGFeRD_XML: reines XML (ExchangedDocument, EN16931)
 * - ZUGFERD_PDF: PDF mit eingebettetem XML (Factur-X). Die Extraktion
 *   happens ueber node:zlib: zuerst Rohtag-Scan, dann alle Flate-Streams
 *   entpacken und erneut scannen (pdf-lib 1.17 kann Anhaenge lesen nur
 *   schreiben — daher bewusst kein pdf-lib-Read-Path).
 *
 * Ehrlichkeit: was nicht erkennbar ist, gibt null zurueck — es wird nichts
 * geraten. Der Original-Bytes bleiben fuer GoBD unveraendert erhalten.
 */
import * as zlib from "node:zlib";

export type EingangsFormat = "ZUGFERD_XML" | "ZUGFERD_PDF";

const SCHLUSSMARKER = "</CrossIndustryInvoice>";

/** Sucht den CrossIndustryInvoice-Block (ohne Namensraum-Praefix-Annahme). */
function scanForXml(text: string): string | null {
  const ci = text.search(/<(\w+:)?CrossIndustryInvoice[\s>]/);
  if (ci < 0) return null;
  const xmlStart = text.lastIndexOf("<?xml", ci);
  const start = xmlStart >= 0 && ci - xmlStart <= 300 ? xmlStart : ci;
  const schluss = new RegExp(`</(?:\\w+:)?CrossIndustryInvoice>`).exec(text.slice(ci));
  if (!schluss) return null;
  return text.slice(start, ci + schluss.index + schluss[0].length);
}

/**
 * Holt das eingebettete ZUGFeRD-XML aus einem PDF: Rohtext-Scan, dann alle
 * `stream ... endstream`-Bloeke (Flate) entpacken und scannen.
 */
export function holeZugferdXmlAusPdf(pdf: Buffer): string | null {
  const text = pdf.toString("latin1");
  const direkt = scanForXml(text);
  if (direkt) return direkt;

  const streamMuster = /stream\r?\n?([\s\S]*?)\r?\nendstream/g;
  let treffer: RegExpExecArray | null;
  while ((treffer = streamMuster.exec(text)) !== null) {
    try {
      const entpackt = zlib.inflateSync(Buffer.from(treffer[1]!, "latin1"));
      const gefunden = scanForXml(entpackt.toString("latin1"));
      if (gefunden) return gefunden;
    } catch {
      /* kein Flate-Stream oder Muell — ueberspringen */
    }
  }
  return null;
}

/** Erkennt einen Eingangsbeleg (E-Rechnung) anhand von Inhalt + Dateiname. */
export function erkenneEingangBeleg(inhalt: Buffer, dateiname: string): EingangsFormat | null {
  const name = dateiname.toLowerCase();
  const text = inhalt.toString("latin1");
  if (text.includes("CrossIndustryInvoice")) {
    return name.endsWith(".pdf") ? "ZUGFERD_PDF" : "ZUGFERD_XML";
  }
  if (name.endsWith(".pdf") || text.startsWith("%PDF")) {
    return holeZugferdXmlAusPdf(inhalt) !== null ? "ZUGFERD_PDF" : null;
  }
  return null;
}

export interface ZugferdRechnung {
  lieferant: string;
  nummer: string;
  /** ISO-Datum aus IssueDateTime; leer wenn nicht erkennbar. */
  datum: string;
  netto: number;
  ust: number;
  brutto: number;
  waehrung: string;
  zahlungsreferenz: string;
}

function zahlAusXml(raw: string): number | null {
  let text = raw.trim();
  if (text.length === 0) return null;
  if (text.includes(",") && text.includes(".")) {
    text = text.replaceAll(".", "").replace(",", ".");
  } else if (text.includes(",")) {
    text = text.replace(",", ".");
  }
  const zahl = Number(text);
  return Number.isFinite(zahl) ? zahl : null;
}

/**
 * Parst EN16931-XML (ZUGFeRD/Factur-X) per Regex. Was fehlt, bleibt leer/0 —
 * keine Erfindung. null nur wenn ueberhaupt kein CrossIndustryInvoice da ist.
 */
export function parseZugferd(xml: string): ZugferdRechnung | null {
  if (!xml.includes("CrossIndustryInvoice")) return null;

  const erstegrab = (muster: RegExp): string | null => {
    const m = muster.exec(xml);
    return m ? m[1]!.trim() : null;
  };

  // Rechnungsnummer: <ID> im ExchangedDocument-Block (NICHT im
  // ExchangedDocumentContext — dort steht die Guideline-ID, z. B.
  // "urn:cen.eu:en16931:2017"). Der genaue Tag "ExchangedDocument>"
  // matcht "ExchangedDocumentContext>" nicht (dann folgte "C", nicht ">").
  const docBlock = /<(?:\w+:)?ExchangedDocument>([\s\S]*?)<\/(?:\w+:)?ExchangedDocument>/.exec(xml);
  const nummer = docBlock
    ? (/<(?:\w+:)?ID(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?ID>/.exec(docBlock[1]!)?.[1] ?? "").trim()
    : (erstegrab(/<(?:\w+:)?ID(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?ID>/) ?? "");

  // Ausstellungsdatum: <DateTimeString>20240315</DateTimeString> (yyyyMMdd,
  // EN16931-Standard) ODER <IssueDateTime>2026-12-28</IssueDateTime> (ISO,
  // z. B. unser eigener Export). Beides wird gestuetzt.
  const datumRaw = erstegrab(/<(?:\w+:)?DateTimeString(?:\s[^>]*)?>(\d{8})<\/(?:\w+:)?DateTimeString>/);
  let datum = "";
  if (datumRaw && datumRaw.length === 8) {
    datum = `${datumRaw.slice(0, 4)}-${datumRaw.slice(4, 6)}-${datumRaw.slice(6, 8)}`;
  } else {
    datum = erstegrab(/<(?:\w+:)?IssueDateTime(?:\s[^>]*)?>(\d{4}-\d{2}-\d{2})<\/(?:\w+:)?IssueDateTime>/) ?? "";
  }

  // Lieferant: SellerTradeParty > Name.
  const sellerBlock = /<(?:\w+:)?SellerTradeParty(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?SellerTradeParty>/.exec(xml);
  let lieferant = "";
  if (sellerBlock) {
    const nm = /<(?:\w+:)?Name(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?Name>/.exec(sellerBlock[1]!);
    lieferant = nm ? nm[1]!.trim() : "";
  }

  // Netto: TaxBasisTotalAmount (EN16931) oder LineTotalAmount (unser Export).
  const netto =
    zahlAusXml(
      erstegrab(/<(?:\w+:)?TaxBasisTotalAmount(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?TaxBasisTotalAmount>/) ?? "",
    ) ??
    zahlAusXml(
      erstegrab(/<(?:\w+:)?LineTotalAmount(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?LineTotalAmount>/) ?? "",
    );
  // USt: TaxTotalAmount (EN16931) oder VATTotalAmount (unser Export).
  const ust =
    zahlAusXml(
      erstegrab(/<(?:\w+:)?TaxTotalAmount(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?TaxTotalAmount>/) ?? "",
    ) ??
    zahlAusXml(
      erstegrab(/<(?:\w+:)?VATTotalAmount(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?VATTotalAmount>/) ?? "",
    );
  const brutto =
    zahlAusXml(
      erstegrab(/<(?:\w+:)?GrandTotalAmount(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?GrandTotalAmount>/) ?? "",
    ) ??
    zahlAusXml(
      erstegrab(/<(?:\w+:)?DuePayableAmount(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?DuePayableAmount>/) ?? "",
    );

  // Waehrung: currencyID-Attribut (EN16931) oder CurrencyCode-Element.
  const waehrungRaw =
    erstegrab(/<(?:\w+:)?TaxTotalAmount[^>]*currencyID="([^"]+)"/) ??
    erstegrab(/<(?:\w+:)?CurrencyCode(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?CurrencyCode>/) ??
    "EUR";

  // Zahlungsreferenz: CreditorReferenceId, EndToEndId oder PaymentReference
  // (unser Export) — best effort.
  const zahlungsreferenz =
    erstegrab(/<(?:\w+:)?CreditorReferenceId(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?CreditorReferenceId>/) ??
    erstegrab(/<(?:\w+:)?EndToEndId(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?EndToEndId>/) ??
    erstegrab(/<(?:\w+:)?PaymentReference(?:\s[^>]*)?>([^<]+)<\/(?:\w+:)?PaymentReference>/) ??
    "";

  return {
    lieferant,
    nummer,
    datum,
    netto: netto ?? 0,
    ust: ust ?? 0,
    brutto: brutto ?? 0,
    waehrung: waehrungRaw.toUpperCase(),
    zahlungsreferenz,
  };
}