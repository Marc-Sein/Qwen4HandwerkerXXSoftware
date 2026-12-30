/**
 * CAMT.052/053-Parser (Phase 4): XML der Bank per Regex lesen — keine
 * XML-Bibliotheks-Abhaengigkeit, wie fuer ZUGFeRD-Import im Buchhaltungs-
 * Modul. Erkannte Struktur (iso20022):
 *
 *   camt.052: Document > BkToCstmrDbtFlw > Ntry (Tagesauszug, intraday)
 *   camt.053: Document > BkToCstmrStmt > Stmt > Ntry (Kontoauszug)
 *
 * Je Ntry: CdtDbtCrit (CRDB = Gutschrift/Eingang, DBIT = Lastschrift/
 * Ausgabe), Amt, BookgDt (Fallback ValDt), RmtInf/Ustrd (Verwendungszweck)
 * und Partnername (Dbtr/Nm bei CRDB, Cdtr/Nm bei DBIT — je nach Bank auch
 * vertauscht, deshalb Fallback auf den jeweils anderen Parteinamen).
 *
 * Namespace-Praefixe (z. B. <doc:Ntry>) sind erlaubt; unbekannte Elemente
 * werden ignoriert. Was nicht erkennbar ist, faellt bewusst raus (ehrliche
 * Antwort statt geraten: keine Erfindung von Betraegen/Daten).
 */
import type { BankUmsatz } from "./anbindung.js";

function zahlAusCamt(raw: string): number | null {
  const text = raw.trim();
  if (text.length === 0) return null;
  let negativ = false;
  let zeichen = text;
  if (zeichen.startsWith("-")) {
    negativ = true;
    zeichen = zeichen.slice(1);
  }
  if (zeichen.includes(",") && zeichen.includes(".")) {
    // 1.234,56 — Punkt Tausender, Komma Dezimal
    zeichen = zeichen.replaceAll(".", "").replace(",", ".");
  } else if (zeichen.includes(",")) {
    zeichen = zeichen.replace(",", ".");
  }
  const zahl = Number(zeichen);
  if (!Number.isFinite(zahl)) return null;
  return negativ ? -Math.abs(zahl) : Math.abs(zahl);
}

function textVon(block: string, element: string): string | null {
  const muster = new RegExp(
    `<(?:\\w+:)?${element}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${element}>`,
    "i",
  );
  const treffer = muster.exec(block);
  return treffer ? treffer[1]!.trim() : null;
}

/**
 * Parst CAMT.052/053-XML und liefert normalisierte Umsaetze fuer die
 * gemeinsame Abgleich-Engine (positive Betraege = Eingange, negative = Ausgaben).
 */
export function parseCamt(xml: string): BankUmsatz[] {
  const umsaetze: BankUmsatz[] = [];
  const ntryMuster = /<(?:\w+:)?Ntry(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?Ntry>/g;
  let treffer: RegExpExecArray | null;
  while ((treffer = ntryMuster.exec(xml)) !== null) {
    const body = treffer[1]!;

    const richtung = textVon(body, "CdtDbtCrit");
    if (richtung !== "CRDB" && richtung !== "DBIT") continue;

    const betragRaw = textVon(body, "Amt");
    if (betragRaw === null) continue;
    const absolut = zahlAusCamt(betragRaw);
    if (absolut === null) continue;
    const betrag = richtung === "CRDB" ? absolut : -absolut;

    const buchungstag = textVonNest(body, "BookgDt", "Dt") ?? textVonNest(body, "ValDt", "Dt") ?? "";

    // Verwendungszweck: alle Ustrd-Texte zusammengefasst
    const ustrd: string[] = [];
    const ustrdMuster = /<(?:\w+:)?Ustrd(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?Ustrd>/g;
    let u;
    while ((u = ustrdMuster.exec(body)) !== null) {
      const text = u[1]!.trim();
      if (text.length > 0) ustrd.push(text);
    }
    const zweck = ustrd.join(" ").trim();

    // Partnername: bei Gutschrift zahlte der Debtor, bei Lastschrift
    // erhielt der Creditor — Fallback auf den jeweils anderen.
    let empfaenger: string;
    if (richtung === "CRDB") {
      empfaenger = textVonNest(body, "Dbtr", "Nm") ?? textVonNest(body, "Cdtr", "Nm") ?? "";
    } else {
      empfaenger = textVonNest(body, "Cdtr", "Nm") ?? textVonNest(body, "Dbtr", "Nm") ?? "";
    }

    umsaetze.push({
      buchungsdatum: buchungstag,
      empfaenger: empfaenger.trim(),
      zweck,
      betrag,
    });
  }
  return umsaetze;
}

/** Wert eines Kind-Elements innerhalb eines Eltern-Blocks (regex, namespace-tolerant). */
function textVonNest(block: string, eltern: string, kind: string): string | null {
  const elternMuster = new RegExp(
    `<(?:\\w+:)?${eltern}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${eltern}>`,
    "i",
  );
  const elternTreffer = elternMuster.exec(block);
  if (!elternTreffer) return null;
  return textVon(elternTreffer[1]!, kind);
}