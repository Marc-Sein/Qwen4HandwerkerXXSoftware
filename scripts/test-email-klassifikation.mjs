import { klassifiziereMail } from "../dist/modules/email/index.js";

const kunden = [{ id: 1, vorname: "Erika", nachname: "Beispiel", email: "erika@beispiel.de" }];
const whitelist = ["bank@sparkasse.de", "steuer@sohnke.de"];

const faelle = [
  ["erika@beispiel.de", "Rechnung offen", "Hi", "KUNDE"],
  ["Erika Beispiel <erika@beispiel.de>", "Frage", "Text", "KUNDE"],
  ["promo@grosshandel.de", "Newsletter", "10% Rabattcode fuer Sie", "WERBUNG"],
  ["firma@x.de", "Rechnung 2026-00022", "Anhang", "BUCHHALTUNG"],
  ["bank@sparkasse.de", "Kontoauszug", "Gutschrift", "BUCHHALTUNG"],
  // Weder Betreff-Keyword noch Whitelist => SONSTIGES (korrektes Verhalten).
  ["buchhaltung@buchhaltungsbuero.de", "Monatsuebersicht", "Info", "SONSTIGES"],
  ["kollege@tischlerei.de", "Frage zum Termin", "Kann ich am Montag?", "SONSTIGES"],
];

let fehler = 0;
for (const [von, betreff, body, erwartet] of faelle) {
  const got = klassifiziereMail({ von, betreff, bodyText: body }, kunden, whitelist);
  const ok = got === erwartet;
  if (!ok) fehler++;
  console.log(`${ok ? "OK " : "FEHLER"} ${von} / ${betreff} => ${got} (erwartet ${erwartet})`);
}
process.exit(fehler > 0 ? 1 : 0);