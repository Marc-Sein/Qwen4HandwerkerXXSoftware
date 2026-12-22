/**
 * Kernel-Dienst "Mail" (Phase 9, Plan Kap. 4.10): IMAP-Quelle und SMTP-
 * Absender als austauschbare Interfaces; Stub-Implementationen fuer Tests
 * und ohne Konfiguration. Regelbasierte Klassifikation (deterministisch),
 * die KI-Klassifikation kann spaeter daruebergelegt werden.
 */
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";

export interface eingehendeMail {
  externeId: string;
  von: string;
  betreff: string;
  empfangenAm: string;
  bodyText: string;
}

export interface MailQuelle {
  name: string;
  holeUngelesene(): Promise<eingehendeMail[]>;
}

export interface MailAbsender {
  name: string;
  sende(an: string, betreff: string, text: string): Promise<void>;
}

/** Deterministische Quelle fuer Tests und ohne IMAP-Konfiguration. */
export function stubMailQuelle(mails: eingehendeMail[]): MailQuelle {
  return {
    name: "stub-imap",
    async holeUngelesene() {
      return mails;
    },
  };
}

/** Echten IMAP-Reader (imapflow + mailparser). */
export function imapMailQuelle(cfg: { host: string; user: string; pass: string; ordner?: string }): MailQuelle {
  return {
    name: `imap (${cfg.host})`,
    async holeUngelesene() {
      const client = new ImapFlow({
        host: cfg.host,
        port: 993,
        secure: true,
        auth: { user: cfg.user, pass: cfg.pass },
        logger: false,
      });
      const ergebnis: eingehendeMail[] = [];
      try {
        await client.connect();
        const ordner = cfg.ordner ?? "INBOX";
        await client.mailboxOpen(ordner);
        for await (const msg of client.fetch("1:*", { envelope: true, source: true })) {
          const parsed = await simpleParser(msg.source as Buffer);
          ergebnis.push({
            externeId: `${ordner}:${msg.uid ?? msg.seq}`,
            von: parsed.from?.value?.map((teil) => teil.address ?? "").join(", ") ?? "",
            betreff: parsed.subject ?? "",
            empfangenAm: (parsed.date ?? new Date()).toISOString(),
            bodyText: parsed.text ?? "",
          });
        }
        await client.logout();
      } catch (err) {
        try {
          await client.close();
        } catch {
          /* Verbindung war moeglichst schon zu */
        }
        throw err;
      }
      return ergebnis;
    },
  };
}

/** Echten SMTP-Sender (nodemailer). */
export function smtpAbsender(cfg: { host: string; user: string; pass: string }): MailAbsender {
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: Number(process.env.MAIL_SMTP_PORT ?? "587"),
    secure: process.env.MAIL_SMTP_SECURE === "1",
    auth: { user: cfg.user, pass: cfg.pass },
  });
  return {
    name: `smtp (${cfg.host})`,
    async sende(an, betreff, text) {
      await transporter.sendMail({ from: cfg.user, to: an, subject: betreff, text });
    },
  };
}

/** Staebiger Absender: merkt alles fuer Tests. */
export function stubAbsender(): MailAbsender & { gesendet: Array<{ an: string; betreff: string; text: string }> } {
  const gesendet: Array<{ an: string; betreff: string; text: string }> = [];
  return {
    name: "stub-smtp",
    gesendet,
    async sende(an, betreff, text) {
      gesendet.push({ an, betreff, text });
    },
  };
}

export type MailKlassifikation =
  | "RECHNUNG"
  | "ZAHLUNG"
  | "MAHNUNG"
  | "STEUERBERATER"
  | "SONSTIGES";

/**
 * Regelbasierte Klassifikation (deterministisch, testbar). Reihenfolge:
 * MAHNUNG > ZAHLUNG > STEUERBERATER > RECHNUNG > SONSTIGES.
 */
export function klassifiziere(mail: eingehendeMail): MailKlassifikation {
  const text = `${mail.betreff}\n${mail.bodyText}`.toLowerCase();
  if (/(mahnung|erinnerung|zahlungserinnerung)/.test(text)) return "MAHNUNG";
  if (/(ueberweisung|überweisung|zahlung eingegangen|ueberwiesen|überwiesen|gutschrift|payum)/.test(text)) {
    return "ZAHLUNG";
  }
  if (/(steuerberater|steuerbuero|steuerbüro|buchhalter|buchhaltungsbuero|buchhaltungsbüro)/.test(text)) {
    return "STEUERBERATER";
  }
  if (/(rechnung|invoice)/.test(text)) return "RECHNUNG";
  return "SONSTIGES";
}

/** Quelle/Absender aus Umgebung; Stub ohne Konfiguration. */
export function mailAusUmgebung(): { quelle: MailQuelle; absender: MailAbsender } {
  const imapHost = (process.env.MAIL_IMAP_HOST ?? "").trim();
  const smtpHost = (process.env.MAIL_SMTP_HOST ?? "").trim();
  const quelle = imapHost.length > 0
    ? imapMailQuelle({
        host: imapHost,
        user: (process.env.MAIL_IMAP_USER ?? "").trim(),
        pass: (process.env.MAIL_IMAP_PASS ?? "").trim(),
        ordner: (process.env.MAIL_IMAP_ORDNER ?? "").trim() || undefined,
      })
    : stubMailQuelle([]);
  const absender = smtpHost.length > 0
    ? smtpAbsender({
        host: smtpHost,
        user: (process.env.MAIL_SMTP_USER ?? "").trim(),
        pass: (process.env.MAIL_SMTP_PASS ?? "").trim(),
      })
    : stubAbsender();
  return { quelle, absender };
}