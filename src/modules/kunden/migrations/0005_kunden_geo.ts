/**
 * Modul "Kunden" — Migration 0005: Geokoordinaten (AUSBAU-PLAN Phase 3).
 * lat/lon werden per OpenStreetMap-Nominatim (keylos) aus der Adresse
 * geocodiert und als Cache gespeichert; die Karte im Kunden-Modul nutzt
 * sie fuer den Marker.
 */
export const name = "0005_kunden_geo";

export const sql = `
ALTER TABLE kunde ADD COLUMN lat REAL NULL;
ALTER TABLE kunde ADD COLUMN lon REAL NULL;
`;