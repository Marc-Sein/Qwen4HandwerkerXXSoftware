/* Demo-Daten für HandwerksPro via fetch (UTF-8 sauber). */
const BASE = "http://localhost:3000";
let cookie = "";

async function req(pfad, methode = "GET", body) {
  const init = { method: methode, headers: {} };
  if (cookie) init.headers.cookie = cookie;
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetch(BASE + pfad, init);
  if (res.headers.getSetCookie) {
    const sc = res.headers.getSetCookie();
    if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
  }
  if (!res.ok) throw new Error(`${methode} ${pfad} -> ${res.status} ${await res.text()}`);
  if (res.status === 204) return null;
  return res.json();
}

(async () => {
  // Login
  await req("/api/auth/login", "POST", { name: "admin", passwort: "vg49rm8wuk7lfaqzpio5" });

  // Firma
  await req("/api/einstellungen/firma", "PUT", {
    name: "Innungsbetrieb Krawietz GmbH", strasse: "Werkstraße 14", plz: "12627", ort: "Berlin",
    telefon: "030 1234567", email: "office@innungsbetrieb-krawietz.de",
    steuer_nr: "28/614/12345", ust_id: "DE123456789", bank: "12030000 | 1234567890",
  });

  // Kunden
  const k1 = await req("/api/kunden", "POST", { vorname: "Anton", nachname: "Müller", strasse: "Müllerstraße", hsnummer: "32", plz: "12345", ort: "Berlin", telefon: "0170 1234567", email: "mueller@example.de", bemerkung_1: "Zahlt immer pingelig per Überweisung", vip: 1 });
  const k2 = await req("/api/kunden", "POST", { vorname: "Sabine", nachname: "Krause", strasse: "Gartenweg", hsnummer: "7", plz: "10115", ort: "Berlin", telefon: "0171 9876543", email: "krause@example.de" });
  const k3 = await req("/api/kunden", "POST", { vorname: "Thomas", nachname: "Bergmann", strasse: "Industriestraße", hsnummer: "12", plz: "14467", ort: "Potsdam", telefon: "0331 2223344", email: "bergmann@gmbh.de", anrede: "Herr", bemerkung_1: "Firmenkunde, Rabatt 5%" });
  const k4 = await req("/api/kunden", "POST", { vorname: "Elena", nachname: "Vogt", strasse: "Lindenallee", hsnummer: "4a", plz: "10247", ort: "Berlin", email: "vogt@example.de" });

  // Termine (heute = 2026-12-22)
  const t1 = await req("/api/termine", "POST", { kundeId: k1.id, titel: "Heizungswartung jährlich", beginn: "2026-12-22T09:00", ende: "2026-12-22T11:00", ortAdresse: "Müllerstraße 32, 12345 Berlin" });
  const t2 = await req("/api/termine", "POST", { kundeId: k2.id, titel: "Badezimmer – Nacharbeit Dichtung", beginn: "2026-12-22T14:00", ende: "2026-12-22T16:00", ortAdresse: "Gartenweg 7, 10115 Berlin" });
  const t3 = await req("/api/termine", "POST", { kundeId: k3.id, titel: "Elektroprüfung nach VDE", beginn: "2026-12-23T10:00", ende: "2026-12-23T12:00", ortAdresse: "Industriestraße 12, 14467 Potsdam" });
  const t4 = await req("/api/termine", "POST", { kundeId: k1.id, titel: "Ölungsprüfung Wärmepumpe", beginn: "2026-12-27T08:00", ende: "2026-12-27T09:00", ortAdresse: "Müllerstraße 32, 12345 Berlin" });
  const t5 = await req("/api/termine", "POST", { kundeId: k2.id, titel: "Sanitärarbeiten Bad (neu)", beginn: "2026-11-20T09:00", ende: "2026-11-20T12:00", ortAdresse: "Gartenweg 7, 10115 Berlin" });
  const t6 = await req("/api/termine", "POST", { kundeId: k3.id, titel: "Messetechnik Sanierung", beginn: "2026-11-10T08:00", ende: "2026-11-10T15:00", ortAdresse: "Industriestraße 12, 14467 Potsdam" });

  // Rechnung 1: überfällig (finalisiert, unbezahlt) -> Mahnkandidat
  const r1 = await req("/api/rechnungen", "POST", { kundeId: k2.id, terminIds: [t5.id], datum: "2026-11-20", leistungDatums: "2026-11-20", faellig: "2026-11-27", positionen: [{ beschreibung: "Sanierungsarbeiten Badezimmer (Dichtung, Fliesen, Abnahme)", menge: 1, einzelpreis: 2450, ustSatz: 19 }] });
  await req(`/api/rechnungen/${r1.id}/finalisieren`, "POST", {});

  // Rechnung 2: finalisiert + bezahlt -> Termin grün
  const r2 = await req("/api/rechnungen", "POST", { kundeId: k3.id, terminIds: [t6.id], datum: "2026-11-10", leistungDatums: "2026-11-10", faellig: "2026-11-24", positionen: [{ beschreibung: "Elektroprüfung + Messprotokoll nach VDE", menge: 1, einzelpreis: 1580, ustSatz: 19 }] });
  await req(`/api/rechnungen/${r2.id}/finalisieren`, "POST", {});

  // Rechnung 3: Entwurf (offen, rot)
  const r3 = await req("/api/rechnungen", "POST", { kundeId: k1.id, terminIds: [t1.id], positionen: [{ beschreibung: "Heizungswartung jährlich inkl. Prüfprotokoll", menge: 1, einzelpreis: 189.5, ustSatz: 19 }] });

  // Buchhaltung: CSV-Import (1 exakte Zahlung, 1 offene Buchung)
  const csv = "Datum;Empfänger;Verwendungszweck;Betrag\n20.12.2026;Thomas Bergmann;Rechnung HN-2026-00002;1.880,20\n21.12.2026;Bauriese Berlin;Materialpauschale;75,00\n";
  await req("/api/buchhaltung/csv-import", "POST", { csvText: csv });

  // Mahnwesen: Vorschlag für überfällige Rechnung
  const kandidaten = await req("/api/mahnwesen/vorschlaege");
  for (const k of kandidaten.kandidaten ?? []) {
    await req(`/api/mahnwesen/vorschlaege/${k.rechnungId}`, "POST", {});
  }

  console.log("Demo-Daten angelegt.");
  console.log("Kunden:", k1.id, k2.id, k3.id, k4.id);
  console.log("Termine:", t1.id, t2.id, t3.id, t4.id, t5.id, t6.id);
  console.log("Rechnungen:", r1.id, r2.id, r3.id);
  const k2b = await req("/api/mahnwesen/vorschlaege");
  console.log("Mahnkandidaten:", (k2b.kandidaten ?? []).length);
})().catch((e) => { console.error("FEHLER:", e.message); process.exit(1); });