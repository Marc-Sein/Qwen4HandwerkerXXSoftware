/** CSV-Parsing fuer den Buchhaltungs-Import (aus index.ts ausgelagert). */

export function erkenneTrennzeichen(text: string): string {
  const nl = text.indexOf("\n");
  const ersteZeile = nl === -1 ? text : text.slice(0, nl);
  const semikolons = (ersteZeile.match(/;/g) ?? []).length;
  const kommas = (ersteZeile.match(/,/g) ?? []).length;
  return semikolons >= kommas ? ";" : ",";
}

/** Einfacher CSV-Parser mit Quote-Support; Trennzeichen wird pro Datei erkannt. */
export function parseCsv(text: string): string[][] {
  const trennzeichen = erkenneTrennzeichen(text);
  const zeilen: string[][] = [];
  let feld = "";
  let zeile: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] as string;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          feld += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        feld += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === trennzeichen) {
      zeile.push(feld);
      feld = "";
    } else if (c === "\n") {
      zeile.push(feld);
      feld = "";
      if (zeile.some((z) => z.trim().length > 0)) zeilen.push(zeile);
      zeile = [];
    } else if (c !== "\r") {
      feld += c;
    }
  }
  if (feld.length > 0 || zeile.length > 0) {
    zeile.push(feld);
    if (zeile.some((z) => z.trim().length > 0)) zeilen.push(zeile);
  }
  return zeilen;
}

/** Betrag parsen: "1.234,56", "1234.56", "-50,00", "(50,00)", "1.234" => number. */
export function parseBetrag(raw: string): number | null {
  let text = raw.trim().replaceAll("\u00A0", "").replaceAll("€", "").trim();
  if (text.length === 0) return null;
  let negativ = false;
  if (text.startsWith("-")) {
    negativ = true;
    text = text.slice(1);
  }
  if (text.startsWith("(") && text.endsWith(")")) {
    negativ = true;
    text = text.slice(1, -1);
  }
  if (text.includes(",")) {
    // Deutsches Format: Punkte = Tausender, Komma = Dezimal
    text = text.replaceAll(".", "").replace(",", ".");
  } else if (text.includes(".")) {
    const teile = text.split(".");
    const istTausender = teile.slice(1).every((t) => t.length === 3);
    if (istTausender) text = text.replaceAll(".", "");
  }
  const zahl = Number(text);
  if (!Number.isFinite(zahl)) return null;
  return negativ ? -Math.abs(zahl) : zahl;
}

/** "22.12.2026" => "2026-12-22"; ISO-Daten bleiben unveraendert. */
export function normalisiereDatum(raw: string): string {
  const deutsch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw.trim());
  if (deutsch) return `${deutsch[3]}-${deutsch[2]}-${deutsch[1]}`;
  return raw.trim();
}

export const ALIAS: Record<"datum" | "empfaenger" | "zweck" | "betrag", readonly string[]> = {
  datum: ["datum", "buchungsdatum", "wertung", "valuta", "date", "buchungstag"],
  empfaenger: ["empfaenger", "auftraggeber", "beguenstigter", "name", "recipient", "payee", "partner"],
  zweck: ["verwendungszweck", "zweck", "text", "buchungstext", "reference", "memo", "description", "notiz"],
  betrag: ["betrag", "amount", "wert", "summe"],
};

export function normalisiere(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("_", " ")
    .replaceAll("ü", "u")
    .replaceAll("ä", "a")
    .replaceAll("ö", "o")
    .replaceAll("ß", "ss")
    .trim();
}

export interface CsvSpalten {
  datum: number;
  empfaenger: number;
  zweck: number;
  betrag: number;
}

/** Header-Zeile in den ersten 20 Zeilen finden und Spalten zuordnen. */
export function findeSpalten(zeilen: string[][]): { spalten: CsvSpalten;datenIndex: number } | null {
  for (let i = 0; i < Math.min(zeilen.length, 20); i += 1) {
    const zelle = (zeilen[i] as string[]).map(normalisiere);
    const gefunden: Partial<CsvSpalten> = {};
    for (const [feld, aliasse] of Object.entries(ALIAS) as Array<[keyof CsvSpalten, readonly string[]]>) {
      for (let s = 0; s < zelle.length; s += 1) {
        if (aliasse.includes(zelle[s] as string)) {
          gefunden[feld] = s;
          break;
        }
      }
    }
    if (gefunden.datum !== undefined && gefunden.betrag !== undefined) {
      return {
        spalten: {
          datum: gefunden.datum,
          empfaenger: gefunden.empfaenger ?? -1,
          zweck: gefunden.zweck ?? -1,
          betrag: gefunden.betrag,
        },
        datenIndex: i + 1,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------- Abgleich

