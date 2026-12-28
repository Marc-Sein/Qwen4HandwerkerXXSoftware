/**
 * CAMT.052/053-Import-Tests (Phase 4): Parser + Endpoint + Erstattungen.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { parseCamt } from "../src/modules/buchhaltung/bank/camt";

const CAMT_ZWEI = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.02">
  <BkToCstmrDbtFlw>
    <Ntry>
      <CdtDbtCrit>CRDB</CdtDbtCrit>
      <Amt Ccy="EUR">202.30</Amt>
      <BookgDt><Dt>2026-12-22</Dt></BookgDt>
      <NtryDtls>
        <TxDtls>
          <RmtInf><Ustrd>Rechnung HN-2026-00001</Ustrd></RmtInf>
          <Dbtr><Nm>Anton Mueller</Nm></Dbtr>
        </TxDtls>
      </NtryDtls>
    </Ntry>
    <Ntry>
      <CdtDbtCrit>DBIT</CdtDbtCrit>
      <Amt Ccy="EUR">50.00</Amt>
      <BookgDt><Dt>2026-12-23</Dt></BookgDt>
      <NtryDtls>
        <TxDtls>
          <RmtInf><Ustrd>Rueckzahlung Rechnung HN-2026-00001</Ustrd></RmtInf>
          <Cdtr><Nm>Anton Mueller</Nm></Cdtr>
        </TxDtls>
      </NtryDtls>
    </Ntry>
  </BkToCstmrDbtFlw>
</Document>`;

describe("CAMT.052-Import", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;
  let rechnungId: number;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    events = testApp.events;
    cookie = await loginAdmin(app);

    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton", nachname: "Mueller", ort: "Berlin" },
    });
    expect(kunde.statusCode).toBe(201);

    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId: kunde.json().id,
        positionen: [
          { beschreibung: "Arbeitszeit", menge: 2, einzelpreis: 60, ustSatz: 19 },
          { beschreibung: "Material", menge: 1, einzelpreis: 50, ustSatz: 19 },
        ],
      },
    });
    expect(entwurf.statusCode).toBe(201);
    rechnungId = entwurf.json().id;
    const finalisiert = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungId}/finalisieren`,
      headers: { cookie },
    });
    expect(finalisiert.statusCode).toBe(200);
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("parseCamt: CRDB positiv, DBIT negativ, Datum/Zweck/Partner erkannt", () => {
    const umsaetze = parseCamt(CAMT_ZWEI);
    expect(umsaetze.length).toBe(2);
    expect(umsaetze[0]!.betrag).toBe(202.3);
    expect(umsaetze[0]!.buchungsdatum).toBe("2026-12-22");
    expect(umsaetze[0]!.zweck).toContain("HN-2026-00001");
    expect(umsaetze[0]!.empfaenger).toBe("Anton Mueller");
    expect(umsaetze[1]!.betrag).toBe(-50);
    expect(umsaetze[1]!.buchungsdatum).toBe("2026-12-23");
    expect(umsaetze[1]!.zweck).toContain("Rueckzahlung");
  });

  it("parseCamt: Namespace-Praefixe und kommagetrennte Betraege", () => {
    const xml = `<doc:Document xmlns:doc="urn:x">
      <doc:BkToCstmrDbtFlw>
        <doc:Ntry>
          <doc:CdtDbtCrit>CRDB</doc:CdtDbtCrit>
          <doc:Amt Ccy="EUR">1.234,56</doc:Amt>
          <doc:BookgDt><doc:Dt>2026-11-05</doc:Dt></doc:BookgDt>
          <doc:NtryDtls><doc:TxDtls>
            <doc:RmtInf><doc:Ustrd>Test</doc:Ustrd></doc:RmtInf>
          </doc:TxDtls></doc:NtryDtls>
        </doc:Ntry>
      </doc:BkToCstmrDbtFlw>
    </doc:Document>`;
    const umsaetze = parseCamt(xml);
    expect(umsaetze.length).toBe(1);
    expect(umsaetze[0]!.betrag).toBe(1234.56);
    expect(umsaetze[0]!.buchungsdatum).toBe("2026-11-05");
  });

  it("Endpoint: Import + AUTO-Abgleich + Erstattung als negative AUTO-Zuordnung", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/camt-import",
      headers: { cookie },
      payload: { xml: CAMT_ZWEI, dateiname: "auszug.camt" },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.quelle).toBe("CAMT");
    expect(body.importiert).toBe(2);
    expect(body.duplikate).toBe(0);
    const zuordnungen = body.zuordnungen as Array<Record<string, unknown>>;
    expect(zuordnungen.length).toBe(2);
    expect(zuordnungen.every((z) => z.bestaetigt === true)).toBe(true);

    // Zahlung +202.30 bestaetigt zugeordnet => BEZAHLT; dann Erstattung -50
    // => Zielrechnung wird TEILBEZAHLT (negatives AUTO, bestaetigt).
    const rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.json().rechnung.zahlungsstatus).toBe("TEILBEZAHLT");

    const liste = await app.inject({
      method: "GET",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
    });
    const eintraege = liste.json() as Array<Record<string, unknown>>;
    expect(eintraege.length).toBe(2);
    const negativ = eintraege.find((z) => Number(z.betrag) < 0);
    expect(negativ).toBeDefined();
    expect(negativ!.art).toBe("AUTO");
    expect(negativ!.bestaetigt).toBe(1);
  });

  it("Endpoint: leeres/unbekennbares XML => 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/camt-import",
      headers: { cookie },
      payload: { xml: "<Document><Nichts/></Document>" },
    });
    expect(res.statusCode).toBe(400);
  });
});