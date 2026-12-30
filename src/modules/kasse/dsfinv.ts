/**
 * DSFinV-K-Export (Phase 4.1) — Digitale Schnittstelle der
 * Finanzverwaltung fuer Kassensysteme (§ 146a AO / KassenSichV).
 *
 * Erzeugt eine XLSX-Datei mit den DSFinV-K-Blaettern (Zielfassung
 * 2.3/2.4 — gueltig fuer Aufzeichnungen bis Jahresende 2028):
 *   - Bonkopf / Bonkopf_USt / Bonkopf_Zahlarten  (Belegkopf)
 *   - Bon_Referenzen                              (Storno-Bezug)
 *   - Bonpos / Bonpos_USt                         (Belegpositionen)
 *   - TSE_Transaktionen                           (TSE-Nachweis)
 *   - Stamm_Kassen / Stamm_TSE / Stamm_Orte / Stamm_USt (Stammdaten)
 *   - Z_Zahlart / Z_GV_Typ / Z_Waehrungen         (Schluesselwerte)
 *
 * Alle Blaetter teilen die Praefixe Z_KASSE_ID / Z_ERSTELLUNG / Z_NR.
 * Die Daten kommen aus den Kassen-Tabellen (kasse_vorgang, kasse_position,
 * kasse_zahlung, kasse_tse_transaktion) + Firmendaten.
 */
import ExcelJS from "exceljs";
import type { Db } from "../../kernel/db/driver.js";
import { placeholderAt } from "../../kernel/db/driver.js";
import { holeFirmendaten, holeEinstellung } from "../../kernel/settings/service.js";

/** Praefix-Spalten (identisch auf jedem Blatt). */
const PR = ["Z_KASSE_ID", "Z_ERSTELLUNG", "Z_NR"];

function blattMitPraefix(wb: ExcelJS.Workbook, name: string, spalten: string[], zeilen: (string | number)[][]): void {
  const ws = wb.addWorksheet(name);
  ws.addRow([...PR, ...spalten]);
  for (const z of zeilen) {
    ws.addRow(z);
  }
  // Kopfzeile fett.
  ws.getRow(1).font = { bold: true };
}

export interface DsfinvOptions {
  von: string; // ISO-Datum (YYYY-MM-DD)
  bis: string;
}

/**
 * Baut den DSFinV-K-Export fuer den Zeitraum [von, bis] als XLSX-Puffer.
 * `von`/`bis` filtern die Kassen-Vorgaenge nach finalisiert_am (bzw.
 * erstellt_am bei abgebrochenen).
 */
export async function baueDsfinvExport(db: Db, opts: DsfinvOptions): Promise<Buffer> {
  const firma = await holeFirmendaten(db);
  const kassenSeriennummer = (await holeEinstellung(db, "kasse_seriennummer")).trim();
  const zKasseId = kassenSeriennummer.length > 0 ? kassenSeriennummer : "KASSE-1";
  const zErstellung = new Date().toISOString();

  // Kassen-Vorgaenge im Zeitraum (abgeschlossen + storniert).
  const vorgaenge = await db.all<{
    id: number;
    uuid: string;
    status: string;
    netto: number | string;
    ust: number | string;
    brutto: number | string;
    waehrung: string;
    zahlungsart: string;
    notiz: string;
    erstellt_von: string;
    erstellt_am: string;
    finalisiert_am: string | null;
    storniert_von_vorgang_id: number | null;
    kunde_id: number | null;
    kunde_name: string | null;
    kunde_strasse: string | null;
    kunde_plz: string | null;
    kunde_ort: string | null;
    kunde_land?: string | null;
    kunde_ustid?: string | null;
  }>(
    `SELECT v.id, v.uuid, v.status, v.netto, v.ust, v.brutto, v.waehrung, v.zahlungsart,
            v.notiz, v.erstellt_von, v.erstellt_am, v.finalisiert_am, v.storniert_von_vorgang_id,
            v.kunde_id, k.vorname || ' ' || k.nachname AS kunde_name,
            k.strasse AS kunde_strasse, k.plz AS kunde_plz, k.ort AS kunde_ort
       FROM kasse_vorgang v
       LEFT JOIN kunde k ON k.id = v.kunde_id
      WHERE v.status IN ('ABGESCHLOSSEN', 'STORNIERT')
        AND substr(COALESCE(v.finalisiert_am, v.erstellt_am), 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(COALESCE(v.finalisiert_am, v.erstellt_am), 1, 10) <= ${placeholderAt(db.dialect, 2)}
      ORDER BY v.id`,
    [opts.von, opts.bis],
  );

  const ids = vorgaenge.map((v) => v.id);

  // Positionen + Zahlungen + TSE fuer alle Vorgaenge im Batch.
  let positionen: Array<Record<string, unknown>> = [];
  let zahlungen: Array<Record<string, unknown>> = [];
  let tseZeilen: Array<Record<string, unknown>> = [];
  if (ids.length > 0) {
    // Pro Position ein eigener Placeholder ($1,$2,… auf PG; ? auf SQLite).
    const placeholders = ids.map((_, i) => placeholderAt(db.dialect, i + 1)).join(",");
    positionen = await db.all<Record<string, unknown>>(
      `SELECT vorgang_id, bezeichnung, menge, einzelpreis, ust_satz, artikel_id
         FROM kasse_position WHERE vorgang_id IN (${placeholders}) ORDER BY vorgang_id, id`,
      ids,
    );
    zahlungen = await db.all<Record<string, unknown>>(
      `SELECT vorgang_id, art, betrag FROM kasse_zahlung WHERE vorgang_id IN (${placeholders}) ORDER BY vorgang_id, id`,
      ids,
    );
    tseZeilen = await db.all<Record<string, unknown>>(
      `SELECT t.vorgang_id, t.transaktionsnummer, t.signatur_zahler, t.signatur,
              t.tse_seriennummer, t.tse_anbieter, t.start_zeit, t.end_zeit, t.status
         FROM kasse_tse_transaktion t WHERE t.vorgang_id IN (${placeholders}) ORDER BY t.vorgang_id, t.id`,
      ids,
    );
  }

  const posByVorgang = new Map<number, Array<Record<string, unknown>>>();
  for (const p of positionen) {
    const vid = Number(p.vorgang_id);
    if (!posByVorgang.has(vid)) posByVorgang.set(vid, []);
    posByVorgang.get(vid)!.push(p);
  }
  const zahlByVorgang = new Map<number, Array<Record<string, unknown>>>();
  for (const z of zahlungen) {
    const vid = Number(z.vorgang_id);
    if (!zahlByVorgang.has(vid)) zahlByVorgang.set(vid, []);
    zahlByVorgang.get(vid)!.push(z);
  }
  const tseByVorgang = new Map<number, Array<Record<string, unknown>>>();
  for (const t of tseZeilen) {
    const vid = Number(t.vorgang_id);
    if (!tseByVorgang.has(vid)) tseByVorgang.set(vid, []);
    tseByVorgang.get(vid)!.push(t);
  }

  const wb = new ExcelJS.Workbook();

  // ---- Bonkopf ----
  const bonkopf: (string | number)[][] = [];
  const bonkopfUst: (string | number)[][] = [];
  const bonkopfZahlarten: (string | number)[][] = [];
  const bonReferenzen: (string | number)[][] = [];
  const bonpos: (string | number)[][] = [];
  const bonposUst: (string | number)[][] = [];

  let zNr = 0;
  for (const v of vorgaenge) {
    zNr += 1;
    const istStorno = v.status === "STORNIERT";
    const bonId = `V-${v.id}`;
    const bonNr = v.uuid.slice(0, 8);
    const gvTyp = istStorno ? 4 : 1; // 1 = Umsatz, 4 = Storno/Rueckerstattung
    const zeit = v.finalisiert_am ?? v.erstellt_am;
    const operator = v.erstellt_von || "";
    bonkopf.push([
      zKasseId,
      zErstellung,
      zNr,
      bonId,
      bonNr,
      gvTyp,
      istStorno ? "Storno" : "Verkauf",
      1, // Abrechnungskreis
      "", // Terminal-ID
      istStorno ? 1 : 0,
      zeit,
      zeit,
      "", // Bediener-ID
      operator,
      Number(v.brutto),
      v.kunde_name ?? "",
      v.kunde_id ?? "",
      v.kunde_id ? "Kunde" : "",
      v.kunde_strasse ?? "",
      v.kunde_plz ?? "",
      v.kunde_ort ?? "",
      v.kunde_land ?? "",
      v.kunde_ustid ?? "",
      "", // KUNDE_W_IDNR
      v.notiz ?? "",
    ]);

    // Bonkopf_USt — eine Zeile pro USt-Schuessel (hier: 19%).
    bonkopfUst.push([zKasseId, zErstellung, zNr, bonId, 19, Number(v.brutto), Number(v.netto), Number(v.ust)]);

    // Bonkopf_Zahlarten.
    for (const z of zahlByVorgang.get(v.id) ?? []) {
      bonkopfZahlarten.push([
        zKasseId,
        zErstellung,
        zNr,
        bonId,
        zahlartTyp(String(z.art)),
        zahlartName(String(z.art)),
        "EUR",
        Number(z.betrag),
        Number(z.betrag),
      ]);
    }

    // Bon_Referenzen — Storno-Bezug auf den Ursprung.
    if (istStorno && v.storniert_von_vorgang_id) {
      bonReferenzen.push([
        zKasseId,
        zErstellung,
        zNr,
        bonId,
        1,
        "Bon",
        `Ursprung ${v.storniert_von_vorgang_id}`,
        zeit,
        zKasseId,
        "",
        `V-${v.storniert_von_vorgang_id}`,
        "",
      ]);
    }

    // Bonpos + Bonpos_USt.
    let zeile = 0;
    for (const p of posByVorgang.get(v.id) ?? []) {
      zeile += 1;
      const menge = Number(p.menge);
      const einzelpreis = Number(p.einzelpreis);
      const ustSatz = Number(p.ust_satz);
      const posBrutto = Math.round(menge * einzelpreis * 100) / 100;
      const posNetto = Math.round((posBrutto / (1 + ustSatz / 100)) * 100) / 100;
      const posUst = Math.round((posBrutto - posNetto) * 100) / 100;
      bonpos.push([
        zKasseId,
        zErstellung,
        zNr,
        bonId,
        zeile,
        "", // TA_NR
        "", // GUTSCHEIN_NR
        String(p.bezeichnung ?? ""),
        "", // POS_TERMINAL_ID
        gvTyp,
        istStorno ? "Storno" : "Verkauf",
        "", // BON_ID_VON
        "", // BON_ID_NACH
        "", // ABR_KREIS_VON
        "", // ABR_KREIS_NACH
        "", // POS_ZEILE_HL
        0, // INHAUS
        istStorno ? 1 : 0, // P_STORNO
        "", // AGENTUR_ID
        "", // ART_NR
        "", // GTIN
        Number(p.artikel_id ?? "") || "",
        "", // WARENGR
        menge,
        1, // FAKTOR
        "Stk",
        einzelpreis,
        Math.round((einzelpreis / (1 + ustSatz / 100)) * 100) / 100, // STK_NE
      ]);
      bonposUst.push([zKasseId, zErstellung, zNr, bonId, zeile, ustSatz, posBrutto, posNetto, posUst]);
    }
  }

  blattMitPraefix(
    wb,
    "Bonkopf",
    [
      "BON_ID", "BON_NR", "BON_TYP", "BON_NAME", "ABRECHNUNGSKREIS", "TERMINAL_ID",
      "BON_STORNO", "BON_START", "BON_ENDE", "BEDIENER_ID", "BEDIENER_NAME",
      "UMS_BRUTTO", "KUNDE_NAME", "KUNDE_ID", "KUNDE_TYP", "KUNDE_STRASSE",
      "KUNDE_PLZ", "KUNDE_ORT", "KUNDE_LAND", "KUNDE_USTID", "KUNDE_W_IDNR", "BON_NOTIZ",
    ],
    bonkopf,
  );
  blattMitPraefix(
    wb,
    "Bonkopf_USt",
    ["BON_ID", "UST_SCHLUESSEL", "BON_BRUTTO", "BON_NETTO", "BON_UST"],
    bonkopfUst,
  );
  blattMitPraefix(
    wb,
    "Bonkopf_Zahlarten",
    ["BON_ID", "ZAHLART_TYP", "ZAHLART_NAME", "ZAHLWAEH_CODE", "ZAHLWAEH_BETRAG", "BASISWAEH_BETRAG"],
    bonkopfZahlarten,
  );
  blattMitPraefix(
    wb,
    "Bon_Referenzen",
    ["BON_ID", "POS_ZEILE", "REF_TYP", "REF_NAME", "REF_DATUM", "REF_Z_KASSE_ID", "REF_Z_NR", "REF_BON_ID", "REF_POS_ZEILE"],
    bonReferenzen,
  );
  blattMitPraefix(
    wb,
    "Bonpos",
    [
      "BON_ID", "POS_ZEILE", "TA_NR", "GUTSCHEIN_NR", "ARTIKELTEXT", "POS_TERMINAL_ID",
      "GV_TYP", "GV_NAME", "BON_ID_VON", "BON_ID_NACH", "ABR_KREIS_VON", "ABR_KREIS_NACH",
      "POS_ZEILE_HL", "INHAUS", "P_STORNO", "AGENTUR_ID", "ART_NR", "GTIN", "WARENGR_ID",
      "WARENGR", "MENGE", "FAKTOR", "EINHEIT", "STK_BR", "STK_NE",
    ],
    bonpos,
  );
  blattMitPraefix(
    wb,
    "Bonpos_USt",
    ["BON_ID", "POS_ZEILE", "UST_SCHLUESSEL", "POS_BRUTTO", "POS_NETTO", "POS_UST"],
    bonposUst,
  );

  // ---- TSE_Transaktionen ----
  const tseExport: (string | number)[][] = [];
  let zNrTse = 0;
  for (const v of vorgaenge) {
    for (const t of tseByVorgang.get(v.id) ?? []) {
      zNrTse += 1;
      tseExport.push([
        zKasseId,
        zErstellung,
        zNrTse,
        `V-${v.id}`,
        "", // TSE_ID
        String(t.transaktionsnummer ?? ""),
        String(t.start_zeit ?? ""),
        String(t.end_zeit ?? ""),
        "Bon",
        Number(t.signatur_zahler ?? 0),
        String(t.signatur ?? ""),
        String(t.status ?? ""),
        "", // TSE_VORGANGSDATEN
      ]);
    }
  }
  blattMitPraefix(
    wb,
    "TSE_Transaktionen",
    ["BON_ID", "TSE_ID", "TSE_TANR", "TSE_TA_START", "TSE_TA_ENDE", "TSE_TA_VORGANGSART", "TSE_TA_SIGZ", "TSE_TA_SIG", "TSE_TA_FEHLER", "TSE_VORGANGSDATEN"],
    tseExport,
  );

  // ---- Stammdaten ----
  blattMitPraefix(
    wb,
    "Stamm_Kassen",
    ["KASSE_BRAND", "KASSE_MODELL", "KASSE_SERIENNR", "KASSE_SW_BRAND", "KASSE_SW_VERSION", "KASSE_BASISWAEH_CODE", "KEINE_UST_ZUORDNUNG"],
    [[String(firma.name ?? "HandwerksPro"), "HandwerksPro-Kasse", zKasseId, "HandwerksPro", "0.20.0", "EUR", 0]],
  );
  blattMitPraefix(
    wb,
    "Stamm_TSE",
    ["TSE_ID", "TSE_SERIAL", "TSE_SIG_ALGO", "TSE_ZEITFORMAT", "TSE_PD_ENCODING", "TSE_PUBLIC_KEY", "TSE_ZERTIFIKAT"],
    [["1", "", "", "", "", "", ""]],
  );
  blattMitPraefix(
    wb,
    "Stamm_Orte",
    ["LOC_NAME", "LOC_STRASSE", "LOC_PLZ", "LOC_ORT", "LOC_LAND", "LOC_USTID", "LOC_W_IDNR"],
    [[String(firma.name ?? ""), String(firma.strasse ?? ""), String(firma.plz ?? ""), String(firma.ort ?? ""), "DE", String(firma.ust_id ?? ""), ""]],
  );
  blattMitPraefix(
    wb,
    "Stamm_USt",
    ["UST_SCHLUESSEL", "UST_SATZ", "UST_BESCHR"],
    [
      [19, 19, "USt 19%"],
      [7, 7, "USt 7%"],
      [0, 0, "Steuerfrei"],
    ],
  );

  // ---- Schluesselwerte (Z_*) ----
  blattMitPraefix(
    wb,
    "Z_Zahlart",
    ["ZAHLART_TYP", "ZAHLART_NAME", "Z_ZAHLART_BETRAG"],
    [
      ["BAR", "Bar", 0],
      ["EC", "EC-Karte", 0],
      ["UEBERWEISUNG", "Ueberweisung", 0],
      ["SONSTIG", "Sonstige", 0],
    ],
  );
  blattMitPraefix(
    wb,
    "Z_GV_Typ",
    ["GV_TYP", "GV_NAME", "AGENTUR_ID", "UST_SCHLUESSEL", "Z_UMS_BRUTTO", "Z_UMS_NETTO", "Z_UST"],
    [
      [1, "Umsatz", "", 19, 0, 0, 0],
      [4, "Storno", "", 19, 0, 0, 0],
    ],
  );
  blattMitPraefix(
    wb,
    "Z_Waehrungen",
    ["ZAHLART_WAEH", "ZAHLART_BETRAG_WAEH"],
    [["EUR", 0]],
  );

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

function zahlartTyp(art: string): number {
  switch (art) {
    case "BAR": return 1;
    case "EC": return 2;
    case "UEBERWEISUNG": return 3;
    default: return 9;
  }
}

function zahlartName(art: string): string {
  switch (art) {
    case "BAR": return "Bar";
    case "EC": return "EC-Karte";
    case "UEBERWEISUNG": return "Ueberweisung";
    default: return "Sonstige";
  }
}