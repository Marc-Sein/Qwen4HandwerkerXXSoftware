/** Klartext-Labels für den Bediener — kein Entwickler-Jargon im Screen. */

export type Ton = "success" | "warn" | "danger" | "info" | "neutral";

/** Ampelfarbe des Termins => Alltagssprache. */
export function ampelLabel(farbe: string): string {
  const f = String(farbe ?? "").toLowerCase();
  if (f === "gruen") return "Bezahlt";
  if (f === "gelb") return "Rechnung geschrieben";
  return "Offen";
}

const STATUS_LABEL: Record<string, string> = {
  // Rechnung & Zahlung
  ENTWURF: "Entwurf",
  FINALISIERT: "Finalisiert",
  VERSENDET: "Versendet",
  TEILBEZAHLT: "Teilbezahlt",
  BEZAHLT: "Bezahlt",
  STORNIERT: "Storniert",
  KORRIGIERT: "Korrigiert",
  OFFEN: "Offen",
  UEBERFAELLIG: "Überfällig",
  // Angebote
  ANGENOMMEN: "Angenommen",
  ABGELEHNT: "Abgelehnt",
  UMGEWANDELT: "In Rechnung gewandelt",
  // Eingangsbelege (E-Rechnungs-Empfang)
  ERKANNT: "Erkannt (Vorschlag)",
  // Mahnwesen
  VORGESCHLAGEN: "Wartet auf Bestätigung",
  BESTAETIGT: "Bestätigt",
  ERLEDIGT: "Erledigt",
  // Termine
  ABGESAGT: "Abgesagt",
  ABGESCHLOSSEN: "Abgeschlossen",
  GEPLACED: "Geplant",
  // Druck & Sendung
  IN_WARTESCHLANGE: "In Warteschlange",
  GEDRUCKT: "Gedruckt",
  ZWEITAUSDRUCK: "Zweitausdruck",
  GESENDET: "Gesendet",
  FEHLER: "Fehler",
  // Kasse (KassenSichV)
  TSE_GESTARTET: "Wird signiert",
  ABGEBROCHEN: "Abgebrochen",
  // Zuordnungsart
  AUTO: "Automatisch",
  VORSCHLAG: "Vorschlag",
  MANUELL: "Manuell",
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[String(status ?? "").toUpperCase()] ?? String(status ?? "");
}

/** Farbton einer Status-Pille (semantisch, konsistent über alle Module). */
export function statusTon(status: string): Ton {
  const s = String(status ?? "").toUpperCase();
  if (["BEZAHLT", "ERLEDIGT", "BESTAETIGT", "ABGESCHLOSSEN", "GEDRUCKT", "GESENDET", "ANGENOMMEN"].includes(s)) return "success";
  if (["UEBERFAELLIG", "FEHLER", "STORNIERT", "ABGELEHNT"].includes(s)) return "danger";
  if (["TEILBEZAHLT", "VORGESCHLAGEN", "IN_WARTESCHLANGE", "OFFEN"].includes(s)) return "warn";
  if (["FINALISIERT", "VERSENDET", "GEPLACED", "UMGEWANDELT", "ERKANNT", "TSE_GESTARTET"].includes(s)) return "info";
  return "neutral";
}

export function rolleLabel(rolle: string): string {
  const r = String(rolle ?? "").toUpperCase();
  if (r === "ADMIN") return "Admin";
  if (r === "NUR_LESEN") return "Nur Lesen";
  return rolle || "";
}

export function providerLabel(name: string): string {
  const n = String(name ?? "").toLowerCase();
  if (!n || n === "stub") return "Nicht konfiguriert";
  if (n.includes("ollama")) return "Lokal (Ollama)";
  if (n.includes("openai") || n.includes("cloud")) return "Cloud-API";
  return name;
}

export function zuordnungArtLabel(art: string): string {
  const a = String(art ?? "").toUpperCase();
  if (a === "AUTO") return "Automatisch zugeordnet";
  if (a === "VORSCHLAG") return "Vorschlag — bitte prüfen";
  if (a === "MANUELL") return "Manuell zugeordnet";
  return art || "";
}