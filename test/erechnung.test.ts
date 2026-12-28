/**
 * E-Rechnungs-Empfang-Tests (Phase 4): ZUGFeRD-Erkennung/-Parser,
 * PDF-Extraktion (uncompressiert + Flate), Import-Endpoint und
 * Email-Anhang-Routing ueber die Event-Kette.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as zlib from "node:zlib";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import {
  parseZugferd,
  erkenneEingangBeleg,
  holeZugferdXmlAusPdf,
} from "../src/modules/buchhaltung/eingangsrechnung";
import { stubMailQuelle, type eingehendeMail } from "../src/kernel/mail/service";

const ZUGFERD_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocument>
    <ram:ID>RE-2026-0042</ram:ID>
    <ram:TypeCode>380</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">20261215</udt:DateTimeString></ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty>
        <ram:Name>Materialgrosshandel GmbH</ram:Name>
      </ram:SellerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:TaxBasisTotalAmount>841.26</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="EUR">159.84</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>1001.10</ram:GrandTotalAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
      <ram:CreditorReferenceId>RE-2026-0042</ram:CreditorReferenceId>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

/** Struktur wie unser eigener Export (Guideline-ID zuerst, LineTotalAmount,
 *  CurrencyCode-Element, IssueDateTime als ISO, PaymentReference). */
const EXPORT_FORMAT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>urn:cen.eu:en16931:2017</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>HN-2026-00018</ram:ID>
    <ram:TypeCode>380</ram:TypeCode>
    <ram:IssueDateTime>2026-12-28</ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty><ram:Name>Innungsbetrieb Krawietz GmbH</ram:Name></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>Qwen4 Selbsttest</ram:Name></ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:PaymentReference>HN-2026-00018</ram:PaymentReference>
      <ram:CurrencyCode>EUR</ram:CurrencyCode>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount currencyID="EUR">100.00</ram:LineTotalAmount>
        <ram:VATTotalAmount currencyID="EUR">19.00</ram:VATTotalAmount>
        <ram:GrandTotalAmount currencyID="EUR">119.00</ram:GrandTotalAmount>
        <ram:DuePayableAmount currencyID="EUR">119.00</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

describe("E-Rechnungs-Empfang", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    events = testApp.events;
    cookie = await loginAdmin(app);
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
    (globalThis as Record<string, unknown>).__hwproMailErsatz = undefined;
  });

  it("parseZugferd: Nummer, Lieferant, Datum, Betraege, Referenz", () => {
    const rechnung = parseZugferd(ZUGFERD_XML);
    expect(rechnung).not.toBeNull();
    expect(rechnung!.nummer).toBe("RE-2026-0042");
    expect(rechnung!.lieferant).toBe("Materialgrosshandel GmbH");
    expect(rechnung!.datum).toBe("2026-12-15");
    expect(rechnung!.netto).toBe(841.26);
    expect(rechnung!.ust).toBe(159.84);
    expect(rechnung!.brutto).toBe(1001.1);
    expect(rechnung!.waehrung).toBe("EUR");
    expect(rechnung!.zahlungsreferenz).toBe("RE-2026-0042");
  });

  it("parseZugferd: kein CrossIndustryInvoice => null", () => {
    expect(parseZugferd("<html><body>Kein ZUGFeRD</body></html>")).toBeNull();
  });

  it("parseZugferd: Export-Format (Guideline-ID zuerst) => echte Nummer + Betraege", () => {
    // Regression: die Guideline-ID "urn:cen.eu:en16931:2017" im
    // ExchangedDocumentContext darf nicht als Rechnungsnummer gewinnen.
    const rechnung = parseZugferd(EXPORT_FORMAT_XML);
    expect(rechnung).not.toBeNull();
    expect(rechnung!.nummer).toBe("HN-2026-00018");
    expect(rechnung!.lieferant).toBe("Innungsbetrieb Krawietz GmbH");
    expect(rechnung!.datum).toBe("2026-12-28");
    expect(rechnung!.netto).toBe(100);
    expect(rechnung!.ust).toBe(19);
    expect(rechnung!.brutto).toBe(119);
    expect(rechnung!.waehrung).toBe("EUR");
    expect(rechnung!.zahlungsreferenz).toBe("HN-2026-00018");
  });

  it("holeZugferdXmlAusPdf: Rohtext und Flate-Stream", () => {
    // Uncompressiert: XML steht im Rohtext des PDF
    const direkt = Buffer.from(
      `%PDF-1.4\n3 0 obj\n<< /Length ${ZUGFERD_XML.length} >>\nstream\n${ZUGFERD_XML}\nendstream\nendobj\n%%EOF`,
      "utf8",
    );
    expect(holeZugferdXmlAusPdf(direkt)).toContain("CrossIndustryInvoice");

    // Flate-komprimiert: XML nur im entpackten Stream
    const komprimiert = zlib.deflateSync(Buffer.from(ZUGFERD_XML, "utf8"));
    const pdf = Buffer.concat([
      Buffer.from("%PDF-1.4\n", "latin1"),
      Buffer.from(`3 0 obj\n<< /Length ${komprimiert.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
      komprimiert,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]);
    const geholt = holeZugferdXmlAusPdf(pdf);
    expect(geholt).not.toBeNull();
    expect(geholt).toContain("RE-2026-0042");
  });

  it("erkenneEingangBeleg: XML ja, PDF mit ZUGFeRD ja, normaler Text nein", () => {
    expect(erkenneEingangBeleg(Buffer.from(ZUGFERD_XML, "utf8"), "rechnung.xml")).toBe("ZUGFERD_XML");
    const pdf = Buffer.from(
      `%PDF-1.4\nstream\n${ZUGFERD_XML}\nendstream\n%%EOF`,
      "utf8",
    );
    expect(erkenneEingangBeleg(pdf, "rechnung.pdf")).toBe("ZUGFERD_PDF");
    expect(erkenneEingangBeleg(Buffer.from("Hallo Welt", "utf8"), "notiz.txt")).toBeNull();
  });

  it("Endpoint: XML-Import => Eingangsrechnung mit Original (GoBD)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/e-rechnung-import",
      headers: { cookie },
      payload: { xml: ZUGFERD_XML, dateiname: "lieferung.xml" },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.id).toBeGreaterThan(0);
    expect(body.lieferant).toBe("Materialgrosshandel GmbH");
    expect(body.nummer).toBe("RE-2026-0042");
    expect(body.status).toBe("ERKANNT");

    const liste = await app.inject({
      method: "GET",
      url: "/api/buchhaltung/eingangsrechnungen",
      headers: { cookie },
    });
    expect(liste.statusCode).toBe(200);
    const eintraege = liste.json() as Array<Record<string, unknown>>;
    expect(eintraege.length).toBe(1);
    expect(eintraege[0]!.original_dateiname).toBe("lieferung.xml");
    // Original ist im Listing verborgen (nur Metadaten), aber in der DB:
    const original = await db.one<{ original_b64: string }>(
      "SELECT original_b64 FROM eingangsrechnung WHERE id = ?",
      [body.id],
    );
    expect(Buffer.from(original!.original_b64, "base64").toString("utf8")).toContain("CrossIndustryInvoice");
  });

  it("Endpoint: kein ZUGFeRD => 422", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/e-rechnung-import",
      headers: { cookie },
      payload: { xml: "<html><body>Hallo</body></html>", dateiname: "notiz.xml" },
    });
    expect(res.statusCode).toBe(422);
  });

  it("Email-Anhang: Sync erkennt ZUGFeRD => Event => Eingangsrechnung (quelle EMAIL)", async () => {
    const mails: eingehendeMail[] = [
      {
        externeId: "INBOX:99",
        von: "material@example.de",
        betreff: "Rechnung RE-2026-0042",
        empfangenAm: "2026-12-22T10:00:00.000Z",
        bodyText: "Anbei unsere Rechnung als E-Rechnung.",
        anhaenge: [{ dateiname: "rechnung.zugferd.xml", inhalt: Buffer.from(ZUGFERD_XML, "utf8") }],
      },
    ];
    (globalThis as Record<string, unknown>).__hwproMailErsatz = {
      quelle: stubMailQuelle(mails),
    };

    const sync = await app.inject({
      method: "POST",
      url: "/api/email/synchronisieren",
      headers: { cookie },
    });
    expect(sync.statusCode).toBe(200);
    expect(sync.json().eRechnungen).toBe(1);

    await events.dispatchPending(db);

    const liste = await app.inject({
      method: "GET",
      url: "/api/buchhaltung/eingangsrechnungen",
      headers: { cookie },
    });
    const eintraege = liste.json() as Array<Record<string, unknown>>;
    expect(eintraege.length).toBe(1);
    expect(eintraege[0]!.quelle).toBe("EMAIL");
    expect(eintraege[0]!.nummer).toBe("RE-2026-0042");
    expect(eintraege[0]!.email_id).not.toBeNull();
  });
});