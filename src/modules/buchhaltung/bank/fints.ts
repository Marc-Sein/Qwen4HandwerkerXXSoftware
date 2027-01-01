/**
 * Buchhaltung — Bank-Direktanbindung ueber FinTS/HBCI (npm "fints",
 * PinTanClient mit PIN-Verfahren). Konfiguration (Einstellungen bzw. .env):
 *
 *   bank_url  FinTS-Server-URL der Bank (z. B. https://fints.sparkasse.de/...)
 *   bank_blz  Bankleitzahl
 *   bank_user Kunden-ID / Benutzername bei der Bank
 *   bank_pin  PIN  (auch als BANK_PIN in .env moeglich — wie bei den
 *             Passwoertern bleibt das Geheimnis aus dem UI hinaus)
 *
 * Ehrliche Limits (wie im Rest des Projekts dokumentiert): PIN/TAN-Verfahren;
 * Banken mit TAN-Medium (Optik-Liste, pushTAN-App ohne PIN-Text) koennen
 * einen TanRequiredError werfen — der Import meldet das klar statt zu
 * erfinden. Mehrere Konten: alle Konten werden abgerufen und gemischt.
 */
import type { BankAnbindung, BankUmsatz } from "./anbindung.js";
import { lokalIso } from "../../../kernel/db/driver.js";

type HoleEinstellung = (schluessel: string) => Promise<string>;

interface BankZugang {
  url: string;
  blz: string;
  user: string;
  pin: string;
}

async function holeBankZugang(hole: HoleEinstellung): Promise<BankZugang> {
  return {
    url: (await hole("bank_url")).trim(),
    blz: (await hole("bank_blz")).trim(),
    user: (await hole("bank_user")).trim(),
    pin: (await hole("bank_pin")).trim(),
  };
}

/** MT940-Datenformate robust auf ISO-Datum bringen. */
export function normalisiereBankDatum(raw: string): string {
  const text = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  if (/^\d{6}$/.test(text)) return `20${text.slice(0, 2)}-${text.slice(2, 4)}-${text.slice(4, 6)}`;
  const deutsch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text);
  if (deutsch) return `${deutsch[3]}-${deutsch[2]}-${deutsch[1]}`;
  const datum = new Date(text);
  // lokalIso statt toISOString: bei "TT.MM.JJJJ hh:mm"-Texten parst Date
  // lokaler Zeitzone — toISOString koennte sonst einen Tag zurueckfallen.
  return Number.isFinite(datum.getTime()) ? lokalIso(datum) : "";
}

/**
 * Eine fints/MT940-Transaktion auf ein BankUmsatz bringen.
 * `null` = unbrauchbar (kein Datum, kein Betrag) — wird uebersprungen.
 */
export function mappeFintsTransaction(trans: Record<string, unknown>): BankUmsatz | null {
  const strukturiert = (trans.descriptionStructured ?? null) as
    | { name?: string; text?: string }
    | null;
  const betragRaw = Number(trans.amount ?? 0);
  if (!Number.isFinite(betragRaw) || betragRaw === 0) return null;
  const datum = normalisiereBankDatum(String(trans.valueDate ?? trans.entryDate ?? ""));
  if (datum.length === 0) return null;
  const ausgabe = trans.isExpense === true;
  const betrag = ausgabe ? -Math.abs(betragRaw) : Math.abs(betragRaw);
  return {
    buchungsdatum: datum,
    empfaenger: String(strukturiert?.name ?? "").trim(),
    zweck: String(strukturiert?.text ?? trans.description ?? "").trim(),
    betrag,
  };
}

/** FinTS-Anbindung aus den Einstellungen bauen (PinTanClient-Verfahren). */
export function erstelleFintsAnbindung(hole: HoleEinstellung): BankAnbindung {
  return {
    name: "fints",

    async status() {
      const zugang = await holeBankZugang(hole);
      if (zugang.url.length === 0) {
        return {
          konfiguriert: false,
          hinweis:
            "Keine Bankadresse hinterlegt — in den Einstellungen unter 'Bank (Direktanbindung)' die FinTS-URL eintragen.",
        };
      }
      if (zugang.blz.length === 0 || zugang.user.length === 0 || zugang.pin.length === 0) {
        return {
          konfiguriert: false,
          hinweis:
            "Bank-Zugang ist unvollständig — Bankleitzahl, Benutzer und PIN fehlen (PIN auch als BANK_PIN in .env).",
        };
      }
      return { konfiguriert: true, host: zugang.url };
    },

    async holesUmsaetze(von: string, bis: string) {
      const zugang = await holeBankZugang(hole);
      if (
        zugang.url.length === 0 ||
        zugang.blz.length === 0 ||
        zugang.user.length === 0 ||
        zugang.pin.length === 0
      ) {
        throw new Error(
          "FinTS ist nicht vollständig konfiguriert (bank_url, bank_blz, bank_user, bank_pin oder BANK_PIN).",
        );
      }

      const { PinTanClient } = await import("fints");
      const client = new PinTanClient({
        url: zugang.url,
        name: zugang.user,
        pin: zugang.pin,
        blz: zugang.blz,
        productId: "HANDWERKSPRO",
      });

      const konten = await client.accounts();
      const start = new Date(`${von}T00:00:00`);
      const ende = new Date(`${bis}T23:59:59`);

      const umsaetze: BankUmsatz[] = [];
      for (const konto of konten) {
        const aussagen = await client.statements(konto, start, ende);
        for (const aussage of aussagen) {
          for (const trans of aussage.transactions ?? []) {
            const gemappt = mappeFintsTransaction(trans as unknown as Record<string, unknown>);
            if (gemappt) umsaetze.push(gemappt);
          }
        }
      }
      return umsaetze;
    },
  };
}