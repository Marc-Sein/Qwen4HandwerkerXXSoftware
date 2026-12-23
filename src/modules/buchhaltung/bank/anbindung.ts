/**
 * Buchhaltung — Bank-Anbindungen (Entscheidung 23.12.2026: Direktanbindung
 * UND CSV). Gleiche Kopplung wie E-Mail/KI-Modul: austauschbares Interface,
 * klare ehrliche Antwort wenn nichts konfiguriert ist.
 *
 * - CSV-Upload bleibt der bestehende Weg (Datei hierher ziehen).
 * - FinTS/HBCI (fints.ts) holt Umsaetze direkt von der Bank.
 *
 * Beide Quellen landen als `zahlung`-Zeilen in derselben Abgleich-Engine
 * (Rechnungsnummer im Zweck => auto; Betragsgleichheit => Vorschlag).
 */

/** Ein bank- oder CSV-Buchungsexemplar, normalisiert fuer die Abgleich-Engine. */
export interface BankUmsatz {
  /** ISO-Datum "JJJJ-MM-TT" */
  buchungsdatum: string;
  /** Ueberweisungs-Partner (Name), darf leer sein */
  empfaenger: string;
  /** Verwendungszweck / Buchungstext */
  zweck: string;
  /** Positiv = Eingang, negativ = Ausgabe */
  betrag: number;
}

export interface BankAnbindung {
  /** Anzeigename (z. B. "fints") */
  readonly name: string;
  /**
   * Ist die Anbindung konfiguriert? Bei nein: `hinweis` in Alltagssprache —
   * der Bediener soll wissen, was er wo eintragen muss.
   */
  status(): Promise<{ konfiguriert: boolean; hinweis?: string; host?: string }>;
  /** Umsaetze fuer den Zeitraum (ISO-Daten) abrufen. */
  holesUmsaetze(von: string, bis: string): Promise<BankUmsatz[]>;
}