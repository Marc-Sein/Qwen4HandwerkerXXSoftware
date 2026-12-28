/**
 * Lager-Service: Artikel-Verwaltung + Bestandsfuehrung.
 *
 * Grundregel: Der Bestand in `artikel` ist der kumulierte Stand aller
 * `lager_bewegung`-Eintraege — Bewegungen sind append-only (GoBD),
 * der Artikel wird nie geloescht (aktiv=0 = archiviert).
 *
 * Bewegungstypen:
 *   EINGANG   — Bestand + menge (z. B. Einkauf, Retoure)
 *   AUSGANG   — Bestand - menge (z. B. Verkauf ueber Kasse/Rechnung)
 *   KORREKTUR — Bestand += menge (menge darf negativ sein; Inventur)
 */
import type { Db } from "../../kernel/db/driver.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { logAudit } from "../../kernel/audit/audit.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";

export type BewegungTyp = "EINGANG" | "AUSGANG" | "KORREKTUR";
export type ReferenzTyp = "" | "KASSE" | "RECHNUNG" | "MANUELL";

/** Fachlicher Fehler (Bestand zu niedrig, Artikel nicht aktiv, ...). */
export class LagerFehler extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LagerFehler";
  }
}

export interface ArtikelEingabe {
  sku: string;
  bezeichnung: string;
  beschreibung?: string;
  kategori?: string;
  lieferant?: string;
  verkaufspreis: number;
  ustSatz: number;
  ekPreis?: number;
  uvpPreis?: number;
  mindestbestand?: number;
  bestand?: number;
  benutzer: string;
}

export interface ArtikelAenderung {
  bezeichnung?: string;
  beschreibung?: string;
  kategori?: string;
  lieferant?: string;
  verkaufspreis?: number;
  ustSatz?: number;
  ekPreis?: number;
  uvpPreis?: number;
  mindestbestand?: number;
  bestand?: number;
  aktiv?: 0 | 1;
}

export async function legeArtikelAn(db: Db, eingabe: ArtikelEingabe): Promise<{ id: number; sku: string }> {
  const sku = eingabe.sku.trim();
  if (sku.length === 0) throw new LagerFehler("sku darf nicht leer sein");
  const jetzt = nowIso();
  const inserted = await db.one<{ id: number }>(
    `INSERT INTO artikel (sku, bezeichnung, beschreibung, kategori, lieferant, verkaufspreis, ust_satz, ek_preis, uvp_preis, bestand, mindestbestand, aktiv, erstellt_von, erstellt_am)
     VALUES (${placeholders(db.dialect, 14)})
     RETURNING id`,
    [
      sku,
      eingabe.bezeichnung.trim(),
      eingabe.beschreibung ?? "",
      eingabe.kategori ?? "",
      eingabe.lieferant ?? "",
      eingabe.verkaufspreis,
      eingabe.ustSatz,
      eingabe.ekPreis ?? 0,
      eingabe.uvpPreis ?? 0,
      eingabe.bestand ?? 0,
      eingabe.mindestbestand ?? 0,
      1,
      eingabe.benutzer,
      jetzt,
    ],
  );
  const id = inserted?.id ?? 0;
  await logAudit(db, {
    benutzer: eingabe.benutzer,
    aktion: "ARTIKEL_ANGELEGT",
    objekt: `artikel:${id}`,
    detail: { sku, bezeichnung: eingabe.bezeichnung, verkaufspreis: eingabe.verkaufspreis },
  });
  return { id, sku };
}

export async function aendereArtikel(db: Db, artikelId: number, aenderung: ArtikelAenderung, wer: string): Promise<void> {
  const existiert = await db.one<{ id: number; aktiv: number }>(
    `SELECT id, aktiv FROM artikel WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [artikelId],
  );
  if (!existiert) throw new LagerFehler("Artikel nicht gefunden");

  const felder: string[] = [];
  const werte: unknown[] = [];
  const set = (spalte: string, wert: unknown) => {
    felder.push(`${spalte} = ${placeholderAt(db.dialect, werte.length + 1)}`);
    werte.push(wert);
  };
  if (aenderung.bezeichnung !== undefined) set("bezeichnung", aenderung.bezeichnung.trim());
  if (aenderung.beschreibung !== undefined) set("beschreibung", aenderung.beschreibung);
  if (aenderung.kategori !== undefined) set("kategori", aenderung.kategori);
  if (aenderung.lieferant !== undefined) set("lieferant", aenderung.lieferant);
  if (aenderung.verkaufspreis !== undefined) set("verkaufspreis", aenderung.verkaufspreis);
  if (aenderung.ustSatz !== undefined) set("ust_satz", aenderung.ustSatz);
  if (aenderung.ekPreis !== undefined) set("ek_preis", aenderung.ekPreis);
  if (aenderung.uvpPreis !== undefined) set("uvp_preis", aenderung.uvpPreis);
  if (aenderung.mindestbestand !== undefined) set("mindestbestand", aenderung.mindestbestand);
  if (aenderung.bestand !== undefined) set("bestand", aenderung.bestand);
  if (aenderung.aktiv !== undefined) set("aktiv", aenderung.aktiv);
  if (felder.length === 0) return;

  felder.push(`geaendert_am = ${placeholderAt(db.dialect, werte.length + 1)}`);
  werte.push(nowIso(), artikelId);
  await db.run(`UPDATE artikel SET ${felder.join(", ")} WHERE id = ${placeholderAt(db.dialect, werte.length)}`, werte);
  await logAudit(db, {
    benutzer: wer,
    aktion: "ARTIKEL_GEANDERT",
    objekt: `artikel:${artikelId}`,
    detail: aenderung,
  });
}

/**
 * Lager-Bewegung buchen: bewegt den Bestand und schreibt die Bewegung
 * (append-only). AUSGANG mit zu wenig Bestand => Fehler (kein Minusstand).
 * KORREKTUR darf negativ sein (Inventur).
 */
export async function bucheLagerBewegung(
  db: Db,
  eingabe: {
    artikelId: number;
    typ: BewegungTyp;
    menge: number;
    grund?: string;
    referenzTyp?: ReferenzTyp;
    referenzId?: number | null;
    notiz?: string;
    benutzer: string;
  },
): Promise<{ id: number; bestand: number }> {
  const artikel = await db.one<{ id: number; aktiv: number; bestand: number | string; bezeichnung: string }>(
    `SELECT id, aktiv, bestand, bezeichnung FROM artikel WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [eingabe.artikelId],
  );
  if (!artikel) throw new LagerFehler("Artikel nicht gefunden");
  if (!artikel.aktiv) throw new LagerFehler(`Artikel "${artikel.bezeichnung}" ist archiviert`);

  const menge = eingabe.menge;
  if (eingabe.typ !== "KORREKTUR" && menge <= 0) {
    throw new LagerFehler("menge muss positive sein (Eingang/Ausgang)");
  }
  if (eingabe.typ === "KORREKTUR" && menge === 0) {
    throw new LagerFehler("Korrektur braucht eine Menge != 0");
  }

  const delta = eingabe.typ === "AUSGANG" ? -menge : menge;
  const alterBestand = Number(artikel.bestand);
  const neuerBestand = alterBestand + delta;
  if (neuerBestand < 0) {
    throw new LagerFehler(`Bestand reicht nicht: ${alterBestand} - ${menge} waere ${neuerBestand}`);
  }

  const jetzt = nowIso();
  return db.transaction(async (tx) => {
    const inserted = await tx.one<{ id: number }>(
      `INSERT INTO lager_bewegung (artikel_id, typ, menge, grund, referenz_typ, referenz_id, notiz, benutzer, erstellt_am)
       VALUES (${placeholders(tx.dialect, 9)})
       RETURNING id`,
      [
        eingabe.artikelId,
        eingabe.typ,
        menge,
        eingabe.grund ?? "",
        eingabe.referenzTyp ?? "",
        eingabe.referenzId ?? null,
        eingabe.notiz ?? "",
        eingabe.benutzer,
        jetzt,
      ],
    );
    await tx.run(
      `UPDATE artikel SET bestand = ${placeholderAt(tx.dialect, 1)}, geaendert_am = ${placeholderAt(tx.dialect, 2)} WHERE id = ${placeholderAt(tx.dialect, 3)}`,
      [neuerBestand, jetzt, eingabe.artikelId],
    );
    await enqueueEvent(tx, EVENTS.LAGER_BEWEGUNG_GEBUCHT, {
      bewegungId: inserted?.id ?? 0,
      artikelId: eingabe.artikelId,
      typ: eingabe.typ,
      menge,
      bestand: neuerBestand,
      referenzTyp: eingabe.referenzTyp ?? "",
      referenzId: eingabe.referenzId ?? null,
    });
    await logAudit(tx, {
      benutzer: eingabe.benutzer,
      aktion: `LAGER_${eingabe.typ}_GEBUCHT`,
      objekt: `artikel:${eingabe.artikelId}`,
      detail: { menge, grund: eingabe.grund ?? "", bestand: neuerBestand },
    });
    return { id: inserted?.id ?? 0, bestand: neuerBestand };
  });
}

export async function listeArtikeln(
  db: Db,
  opt: {
    suche?: string;
    nurAktive?: boolean;
    /** Feldfilter (UND-Verknuepfung) — wie Kunden-Maske: jedes ausgefuellte
     *  Feld filtert; Textfelder LIKE, Zahlenfelder als Bereiche. */
    sku?: string;
    bezeichnung?: string;
    kategori?: string;
    lieferant?: string;
    vkVon?: number;
    vkBis?: number;
    ekVon?: number;
    ekBis?: number;
    uvpVon?: number;
    uvpBis?: number;
    minVon?: number;
    minBis?: number;
    istVon?: number;
    istBis?: number;
    ust?: number;
  } = {},
): Promise<Array<Record<string, unknown>>> {
  const bedingungen: string[] = [];
  const werte: unknown[] = [];
  if (opt.nurAktive !== false) bedingungen.push("aktiv = 1");
  if (opt.suche && opt.suche.trim().length > 0) {
    const escaped = opt.suche.trim().replace(/[\\%_]/g, (m) => `\\${m}`);
    werte.push(`%${escaped}%`);
    bedingungen.push(`(sku LIKE ${placeholderAt(db.dialect, 1)} ESCAPE '\\' OR bezeichnung LIKE ${placeholderAt(db.dialect, 2)} ESCAPE '\\')`);
    werte.push(`%${escaped}%`);
  }
  const like = (feld: string, wert: string) => {
    werte.push(`%${wert.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    bedingungen.push(`${feld} LIKE ${placeholderAt(db.dialect, werte.length)} ESCAPE '\\'`);
  };
  if (opt.sku && opt.sku.trim().length > 0) like("sku", opt.sku);
  if (opt.bezeichnung && opt.bezeichnung.trim().length > 0) like("bezeichnung", opt.bezeichnung);
  if (opt.kategori && opt.kategori.trim().length > 0) like("kategori", opt.kategori);
  if (opt.lieferant && opt.lieferant.trim().length > 0) like("lieferant", opt.lieferant);
  const bereich = (feld: string, von: number | undefined, bis: number | undefined) => {
    if (von !== undefined && Number.isFinite(von)) {
      werte.push(von);
      bedingungen.push(`${feld} >= ${placeholderAt(db.dialect, werte.length)}`);
    }
    if (bis !== undefined && Number.isFinite(bis)) {
      werte.push(bis);
      bedingungen.push(`${feld} <= ${placeholderAt(db.dialect, werte.length)}`);
    }
  };
  bereich("verkaufspreis", opt.vkVon, opt.vkBis);
  bereich("ek_preis", opt.ekVon, opt.ekBis);
  bereich("uvp_preis", opt.uvpVon, opt.uvpBis);
  bereich("mindestbestand", opt.minVon, opt.minBis);
  bereich("bestand", opt.istVon, opt.istBis);
  if (opt.ust !== undefined && Number.isFinite(opt.ust)) {
    werte.push(opt.ust);
    bedingungen.push(`ust_satz = ${placeholderAt(db.dialect, werte.length)}`);
  }
  const where = bedingungen.length > 0 ? `WHERE ${bedingungen.join(" AND ")}` : "";
  return db.all(
    `SELECT id, sku, bezeichnung, beschreibung, kategori, lieferant, verkaufspreis, ust_satz,
            ek_preis, uvp_preis,
            bestand, mindestbestand, aktiv, erstellt_am, geaendert_am
     FROM artikel ${where}
     ORDER BY bezeichnung, sku
     LIMIT 500`,
    werte,
  );
}

export async function holeArtikel(db: Db, artikelId: number): Promise<Record<string, unknown> | null> {
  return db.one(
    `SELECT id, sku, bezeichnung, beschreibung, kategori, lieferant, verkaufspreis, ust_satz,
            ek_preis, uvp_preis,
            bestand, mindestbestand, aktiv, erstellt_von, erstellt_am, geaendert_am
     FROM artikel WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [artikelId],
  );
}

export async function holeBewegungen(
  db: Db,
  artikelId: number,
): Promise<Array<Record<string, unknown>>> {
  return db.all(
    `SELECT id, artikel_id, typ, menge, grund, referenz_typ, referenz_id, notiz, benutzer, erstellt_am
     FROM lager_bewegung WHERE artikel_id = ${placeholderAt(db.dialect, 1)}
     ORDER BY id DESC LIMIT 500`,
    [artikelId],
  );
}

/** Artikel mit Bestand <= Mindestbestand (nur aktive). */
export async function holeNiedrigerBestand(db: Db): Promise<Array<Record<string, unknown>>> {
  return db.all(
    `SELECT id, sku, bezeichnung, verkaufspreis, bestand, mindestbestand
     FROM artikel WHERE aktiv = 1 AND bestand <= mindestbestand
     ORDER BY (bestand - mindestbestand), bezeichnung
     LIMIT 200`,
  );
}