/** Helfer und Zod-Schemas des Rechnungs-Moduls (aus index.ts ausgelagert). */
import { z } from "zod";
import type { Db } from "../../kernel/db/driver.js";
import { placeholderAt, heuteLokalIso } from "../../kernel/db/driver.js";
import { holeFirmendaten } from "../../kernel/settings/service.js";

export const NUR_DATUM = /^\d{4}-\d{2}-\d{2}$/;

export const STATUS_WERTE = ["ENTWURF", "FINALISIERT", "VERSENDET", "TEILBEZAHLT", "BEZAHLT", "STORNIERT", "KORRIGIERT"] as const;

export const ANGEBOT_STATUS_WERTE = [
  "ENTWURF", "FINALISIERT", "ANGENOMMEN", "ABGELEHNT", "UMGEWANDELT", "STORNIERT",
] as const;

export const PositionSchema = z.object({
  beschreibung: z.string().min(1).max(500),
  menge: z.coerce.number().positive(),
  einzelpreis: z.coerce.number().min(0),
  ustSatz: z.coerce.number().min(0).max(100),
  /** ARBEIT = Arbeitsleistung, MATERIAL = Lagerverkauf (Default). */
  posArt: z.enum(["ARBEIT", "MATERIAL"]).optional(),
});

export const EntwurfAnlegenSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  leistungDatums: z.string().regex(NUR_DATUM).optional(),
  faellig: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  /** Eigener Betreff (3-5 Woerter); leer = automatisch aus Position 1. */
  betreff: z.string().max(200).optional(),
  positionen: z.array(PositionSchema).max(100).optional(),
  /** Gebuchte Arbeitszeiten der Termine als Positionen uebernehmen. */
  zeitUEbernahme: z.boolean().optional(),
});

export const EntwurfAendernSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  leistungDatums: z.string().regex(NUR_DATUM).optional(),
  faellig: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  /** Eigener Betreff (3-5 Woerter); leer = automatisch aus Position 1. */
  betreff: z.string().max(200).optional(),
  positionen: z.array(PositionSchema).min(1).max(100).optional(),
});

export const AngebotAnlegenSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  gueltigBis: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  /** Eigener Betreff (3-5 Woerter); leer = automatisch aus Position 1. */
  betreff: z.string().max(200).optional(),
  positionen: z.array(PositionSchema).max(100).optional(),
  zeitUEbernahme: z.boolean().optional(),
});

export const AngebotAendernSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  gueltigBis: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  /** Eigener Betreff (3-5 Woerter); leer = automatisch aus Position 1. */
  betreff: z.string().max(200).optional(),
  positionen: z.array(PositionSchema).min(1).max(100).optional(),
});

export const AngebotEntscheidSchema = z.object({
  entscheid: z.enum(["ANGENOMMEN", "ABGELEHNT"]),
});

export interface Summen {
  netto: number;
  ust: number;
  brutto: number;
}

export function rund2(wert: number): number {
  return Math.round(wert * 100) / 100;
}

export function berechneSummen(
  positionen: readonly z.infer<typeof PositionSchema>[],
): Summen {
  let netto = 0;
  let ust = 0;
  for (const p of positionen) {
    // Pro Zeile runden (wie auf dem Beleg gedruckt), damit Zeilensummen
    // und Gesamtsumme cent-genau übereinstimmen.
    const zeilenNetto = rund2(p.menge * p.einzelpreis);
    netto += zeilenNetto;
    ust += rund2(zeilenNetto * (p.ustSatz / 100));
  }
  const nettoGerundet = rund2(netto);
  const ustGerundet = rund2(ust);
  return { netto: nettoGerundet, ust: ustGerundet, brutto: rund2(nettoGerundet + ustGerundet) };
}

/** Geschäftsform durchsetzen (Einstellungen → Firmendaten):
 *  Kleinunternehmer (§19) => alle Positionen ustSatz 0.
 *  Umsatzsteuerpflichtig => ustSatz 0 ist nicht erlaubt (19/7/5/0 nur via
 *  explizite Befreiung — hier bewusst hart). */
export async function normiereUstSatz<T extends { ustSatz: number }>(
  db: Db,
  positionen: readonly T[],
): Promise<{ ok: true; positionen: T[] } | { ok: false; fehler: string }> {
  const firma = await holeFirmendaten(db);
  if (firma.kleinunternehmer) {
    return { ok: true, positionen: positionen.map((p) => ({ ...p, ustSatz: 0 })) };
  }
  if (positionen.some((p) => p.ustSatz === 0)) {
    return {
      ok: false,
      fehler: "Umsatzsteuerpflichtig: USt-Satz 0 ist nicht erlaubt. Bitte 19 %, 7 % oder 5 % wählen.",
    };
  }
  return { ok: true, positionen: [...positionen] };
}

export function heuteIso(): string {
  return heuteLokalIso();
}

export function plusTage(iso: string, tage: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

/**
 * Kunde fuer Entwurf/Angebot ermitteln: direkt oder aus den Terminen
 * (Rechnungs-/Angebotsmodus ab Termin). Gemeinsame Logik fuer beide Doctype.
 */
export async function ermittleKundeId(
  db: Db,
  kundeId: number | undefined,
  terminIds: readonly number[],
): Promise<{ ok: true; kundeId: number } | { ok: false; fehler: string }> {
  // Duplikate in terminIds sind zulässig (derselbe Termin mehrfach übergeben);
  // die Prüfung unten arbeitet auf der einmaligen Menge.
  const uniqueTerminIds = [...new Set(terminIds)];
  if (uniqueTerminIds.length > 0) {
    const termine = await db.all<{ id: number; kunde_id: number }>(
      `SELECT id, kunde_id FROM termin WHERE id IN (${Array.from({ length: uniqueTerminIds.length }, (_, i) => placeholderAt(db.dialect, i + 1)).join(", ")})`,
      uniqueTerminIds,
    );
    if (termine.length !== uniqueTerminIds.length) {
      const gefundene = new Set(termine.map((t) => t.id));
      const fehlend = uniqueTerminIds.filter((id) => !gefundene.has(id));
      return { ok: false, fehler: `Termune existieren nicht: ${fehlend.join(", ")}` };
    }
    const kundeIds = new Set(termine.map((t) => t.kunde_id));
    if (kundeIds.size > 1) {
      return { ok: false, fehler: "Alle Termine müssen zum selben Kunden gehören" };
    }
    const terminKunde = termine[0]?.kunde_id;
    if (terminKunde === undefined) {
      return { ok: false, fehler: "Kein Kunde ermittelbar" };
    }
    if (kundeId !== undefined && kundeId !== terminKunde) {
      return { ok: false, fehler: "kundeId passt nicht zu den Terminen" };
    }
    return { ok: true, kundeId: terminKunde };
  }
  if (kundeId === undefined) {
    return { ok: false, fehler: "kundeId oder terminIds erforderlich" };
  }
  return { ok: true, kundeId };
}

export interface ZeitPosition {
  beschreibung: string;
  menge: number;
  einzelpreis: number;
  ustSatz: number;
}

/**
 * Gebuchte Arbeitszeiten (zeit_eintrag aus dem Kalender-Modul) als
 * Positionsvorlage: eine Position je Termin mit der Zeit in Stunden mal
 * Stundensatz (Einstellungen: stundensatz / ust_satz). Nur beendete Zeiten
 * — laufende Zeiten werden nicht fakturiert.
 */
export async function holeZeitPositionen(
  db: Db,
  einstellung: (schluessel: string) => Promise<string>,
  terminIds: readonly number[],
): Promise<{ positionen: ZeitPosition[]; dauer_minuten: number }> {
  if (terminIds.length === 0) return { positionen: [], dauer_minuten: 0 };

  const stundensatzRaw = Number(await einstellung("stundensatz"));
  const ustSatzRaw = Number(await einstellung("ust_satz"));
  const stundensatz = Number.isFinite(stundensatzRaw) && stundensatzRaw > 0 ? stundensatzRaw : 0;
  const ustSatz = Number.isFinite(ustSatzRaw) ? ustSatzRaw : 19;

  const terminZeilen = await db.all<{ id: number; titel: string; beginn: string }>(
    `SELECT id, titel, beginn FROM termin WHERE id IN (${Array.from({ length: terminIds.length }, (_, i) => placeholderAt(db.dialect, i + 1)).join(", ")})`,
    terminIds,
  );
  // Belegte Zeiten (abgerechnet_rechnung_id gesetzt) bleiben raus — Memo
  // 0.16.0, Befund 5: dieselben Stunden sollen nicht in zwei Rechnungen landen.
  const zeitZeilen = await db.all<{ termin_id: number; begunn: string; beendet: string }>(
    `SELECT termin_id, begunn, beendet FROM zeit_eintrag
     WHERE termin_id IN (${Array.from({ length: terminIds.length }, (_, i) => placeholderAt(db.dialect, i + 1)).join(", ")})
       AND beendet IS NOT NULL
       AND abgerechnet_rechnung_id IS NULL`,
    terminIds,
  );

  const minutenProTermin = new Map<number, number>();
  for (const z of zeitZeilen) {
    const minuten = Math.round((new Date(z.beendet).getTime() - new Date(z.begunn).getTime()) / 60000);
    minutenProTermin.set(z.termin_id, (minutenProTermin.get(z.termin_id) ?? 0) + minuten);
  }

  const positionen: ZeitPosition[] = [];
  let gesamtMinuten = 0;
  for (const t of terminZeilen) {
    const minuten = minutenProTermin.get(t.id) ?? 0;
    if (minuten <= 0) continue;
    gesamtMinuten += minuten;
    const stunden = Math.round((minuten / 60) * 100) / 100;
    const datumDeutsch = `${t.beginn.slice(8, 10)}.${t.beginn.slice(5, 7)}.${t.beginn.slice(0, 4)}`;
    positionen.push({
      beschreibung: `Arbeitszeit ${t.titel} (${datumDeutsch})`,
      menge: stunden,
      einzelpreis: stundensatz,
      ustSatz,
    });
  }
  return { positionen, dauer_minuten: gesamtMinuten };
}

export interface RechnungZeile {
  id: number;
  brief: string;
  nummer: string | null;
  jahr: number | null;
  kunde_id: number;
  datum: string;
  leistung_datum: string | null;
  faellig: string;
  status: string;
  druck_status: string;
  zahlungsstatus: string;
  mahnstufe: number;
  kunde_snapshot: string | null;
  firma_snapshot: string | null;
  netto: number;
  ust: number;
  brutto: number;
  waehrung: string;
  notiz: string;
  erstellt_von: string;
  erstellt_am: string;
  finalisiert_am: string | null;
}

export interface AngebotZeile {
  id: number;
  brief: string;
  nummer: string | null;
  jahr: number | null;
  kunde_id: number;
  datum: string;
  gueltig_bis: string | null;
  status: string;
  kunde_snapshot: string | null;
  firma_snapshot: string | null;
  netto: number;
  ust: number;
  brutto: number;
  waehrung: string;
  notiz: string;
  erstellt_von: string;
  erstellt_am: string;
  finalisiert_am: string | null;
}

