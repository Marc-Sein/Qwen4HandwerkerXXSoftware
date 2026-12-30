/**
 * Kernel-Dienst "Mail" (Phase 9, Plan Kap. 4.10): IMAP-Quelle und SMTP-
 * Absender als austauschbare Interfaces; Stub-Implementationen fuer Tests
 * und ohne Konfiguration. Die Klassifikation (WERBUNG/KUNDE/BUCHHALTUNG)
 * sitzt im E-Mail-Modul, weil sie den Kundentabelle-Abgleich braucht.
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
  /** Anhänge (z. B. E-Rechnungen als ZUGFeRD-PDF oder XML im Email-Anhang). */
  anhaenge?: MailAnhang[];
}

export interface MailQuelle {
  name: string;
  holeUngelesene(): Promise<eingehendeMail[]>;
}

/** Ein Anhang einer ausgehenden Mail (z. B. Rechnungs- oder Mahnungs-PDF). */
export interface MailAnhang {
  dateiname: string;
  inhalt: Buffer;
}

export interface MailAbsender {
  name: string;
  sende(an: string, betreff: string, text: string, anhaenge?: MailAnhang[]): Promise<void>;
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
          const anhaenge: MailAnhang[] = (parsed.attachments ?? [])
            .map((anhang) => ({
              dateiname: String(anhang.filename ?? ""),
              inhalt: anhang.content as Buffer,
            }))
            .filter((anhang) => anhang.dateiname.length > 0);
          ergebnis.push({
            externeId: `${ordner}:${msg.uid ?? msg.seq}`,
            von: parsed.from?.value?.map((teil) => teil.address ?? "").join(", ") ?? "",
            betreff: parsed.subject ?? "",
            empfangenAm: (parsed.date ?? new Date()).toISOString(),
            bodyText: parsed.text ?? "",
            anhaenge,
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

/** Echten SMTP-Sender (nodemailer). Port/Secure kommen aus der Konfiguration. */
export function smtpAbsender(cfg: { host: string; user: string; pass: string; port?: number; secure?: boolean }): MailAbsender {
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port ?? 587,
    secure: cfg.secure ?? false,
    auth: { user: cfg.user, pass: cfg.pass },
  });
  return {
    name: `smtp (${cfg.host})`,
    async sende(an, betreff, text, anhaenge) {
      await transporter.sendMail({
        from: cfg.user,
        to: an,
        subject: betreff,
        text,
        attachments: anhaenge?.map((a) => ({ filename: a.dateiname, content: a.inhalt })),
      });
    },
  };
}

/** Staebiger Absender: merkt alles fuer Tests. */
export function stubAbsender(): MailAbsender & { gesendet: Array<{ an: string; betreff: string; text: string; anhaenge: MailAnhang[] }> } {
  const gesendet: Array<{ an: string; betreff: string; text: string; anhaenge: MailAnhang[] }> = [];
  return {
    name: "stub-smtp",
    gesendet,
    async sende(an, betreff, text, anhaenge) {
      gesendet.push({ an, betreff, text, anhaenge: anhaenge ?? [] });
    },
  };
}