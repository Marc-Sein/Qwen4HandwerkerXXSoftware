/**
 * TSE-Schnittstelle (KassenSichV / §146a AO) — anbieterunabhängig.
 *
 * Die Kassenlogik kennt NUR dieses Interface: kein direkter Vendor-Code.
 * Damit bleibt der Wechsel zwischen Cloud-TSE und Hardware-TSE möglich
 * (Entscheidungsregel aus docs/KASSENSYSTEM-PLAN.md) und ein Serverwechsel
 * (z. B. DGX Spark) ändert nichts an der Kassenlogik.
 *
 * Ehrlichkeit: `zertifiziert` true/false sagt, ob die Implementierung eine
 * zertifizierte TSE anspricht (Produktion) oder ein Stub ist (Dev/Test).
 * Ein Stub signiert deterministisch — er erfindet keine Zertifizierung.
 */

/** Erreichbarkeit + Klartext-Meldung (für Statusanzeige und Diagnose). */
export interface TseStatus {
  erreichbar: boolean;
  meldung: string;
}

/** Ergebnis von startTransaktion: TSE-Seite startet die Aufzeichnung. */
export interface TseTransaktionsStart {
  /** Transaktionsnummer der TSE (fortlaufend, unveränderlich). */
  transaktionsnummer: string;
  /** TSE-Zeitpunkt des Starts (ISO). */
  zeit: string;
}

/** Ergebnis von aktualisieren/abschliessen: die Signaturdaten. */
export interface TseSignatur {
  transaktionsnummer: string;
  /** TSE-Zeitpunkt (ISO). */
  zeit: string;
  /** Signaturzähler der TSE. */
  signaturZaehler: string;
  /** Signatur (Base64 oder Hex, je nach Anbieter-Konfiguration). */
  signatur: string;
}

/** Statische + aktuelle TSE-Informationen (für Beleg und §146a-Meldung). */
export interface TseInfo {
  oeffentlicherSchluessel?: string;
  seriennummer?: string;
  signaturAlgorithmus?: string;
  zertifikatEnde?: string;
  signaturAnzahl?: string;
  naechsterSelbsttest?: string;
}

/**
 * Was jede TSE-Implementierung liefern muss. Die Reihenfolge entspricht
 * dem vorgesehener Ablauf (Handout §5): starten → (aktualisieren) →
 * abschließen. Abbruch wird lokal festgehalten, weil viele TSEs offene
 * Transaktionen nur per Admin-Weg schließen können.
 */
export interface TSEService {
  /** Anzeigename (z. B. "stub", "swissbit-middleware"). */
  readonly name: string;
  /** true = zertifizierte TSE (Produktion); false = Stub (Dev/Test). */
  readonly zertifiziert: boolean;
  /** Verbindungsaufbau / Prüfhandshake. Fehler = TSE nicht bereit. */
  initialisieren(): Promise<void>;
  /** Kurzer Verfügbarkeitscheck (KeepAlive). */
  status(): Promise<TseStatus>;
  /** Transaktion starten; liefert Transaktionsnummer + TSE-Zeit. */
  startTransaktion(clientId: string): Promise<TseTransaktionsStart>;
  /** Laufende Transaktion mit Nutzdaten aktualisieren (B). */
  aktualisieren(
    clientId: string,
    transaktionsnummer: string,
    prozessTyp: string,
    prozessdaten: string,
  ): Promise<TseSignatur>;
  /** Transaktion mit finalen Nutzdaten abschließen (C); liefert Signatur. */
  abschliessen(
    clientId: string,
    transaktionsnummer: string,
    prozessTyp: string,
    prozessdaten: string,
  ): Promise<TseSignatur>;
  /** Seriennummer der TSE (für Beleg + Meldung). */
  seriennummer(): Promise<string>;
  /** TSE-Infos (PublicKey, Zertifikatsende, Signaturzähler, ...). */
  info(): Promise<TseInfo>;
  /** Offene (nicht abgeschlossene) Transaktionen dieses Clients. */
  offeneTransaktionen(clientId: string): Promise<string[]>;
}