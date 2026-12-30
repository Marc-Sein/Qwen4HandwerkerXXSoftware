import type { Benutzer } from "../api";

// Gemeinsame API-Vertraege: eine gemeinsame Quelle (src/contract/api-types.ts),
// damit Frontend und Backend nicht auseinanderdriften. Die Entitaets-Typen
// (Kunde/Termin/Rechnung) kommen von dort; hier nur der UI-eigene Teil.
export type { Kunde, Termin, Rechnung } from "../../../src/contract/api-types";

export interface AnsichtProps {
  benutzer: Benutzer;
  query: URLSearchParams;
  admin: boolean;
}