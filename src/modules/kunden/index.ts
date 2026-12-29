/**
 * Modul "Kunden" (Phase 1, Plan Kap. 4.8): Stammdaten mit Mehrfeld-Suche.
 * - GET  /api/kunden[?feld=…] — Liste/Suche: jeder Feldname filtert (UND),
 *   zusätzlich ?vip=0|1 und ?q= (kombinierte Suche Name/Vorname/Ort).
 * - GET  /api/kunden/:id     — Eintrag
 * - POST /api/kunden         — anlegen (ADMIN; Event KundeAngelegt über Outbox)
 * - PUT  /api/kunden/:id     — ändern (ADMIN)
 * Jede Anlage/Änderung landet im Audit-Log.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import manifest from "./module.json" with { type: "json" };
import { name as migrationName, sql as migrationSql } from "./migrations/0001_kunden.js";
import { name as migration0002Name, sql as migration0002Sql } from "./migrations/0002_kunden_bemerkungen_vip.js";
import { name as migration0003Name, sql as migration0003Sql } from "./migrations/0003_kunden_nummer.js";
import { name as migration0004Name, sql as migration0004Sql } from "./migrations/0004_kunden_vuid.js";
import { name as migration0005Name, sql as migration0005Sql } from "./migrations/0005_kunden_geo.js";

const KundeBasisSchema = z.object({
  anrede: z.string().max(20).optional(),
  vorname: z.string().max(80).optional(),
  nachname: z.string().min(1).max(80),
  strasse: z.string().max(120).optional(),
  hsnummer: z.string().max(20).optional(),
  plz: z.string().max(10).optional(),
  ort: z.string().max(80).optional(),
  telefon: z.string().max(40).optional(),
  email: z.string().max(120).optional(),
  notizen: z.string().max(2000).optional(),
  bemerkung_1: z.string().max(500).optional(),
  bemerkung_2: z.string().max(500).optional(),
  bemerkung_3: z.string().max(500).optional(),
  vip: z.coerce.number().int().min(0).max(1).optional(),
  // USt-IdNr. (VUID) — leer = Privat/Kleinunternehmer, sonst B2B-Kennzeichnung.
  vuid: z.string().max(20).optional(),
});

const KundeSchema = KundeBasisSchema.transform((k) => ({
  anrede: k.anrede ?? "",
  vorname: k.vorname ?? "",
  nachname: k.nachname,
  strasse: k.strasse ?? "",
  hsnummer: k.hsnummer ?? "",
  plz: k.plz ?? "",
  ort: k.ort ?? "",
  telefon: k.telefon ?? "",
  email: k.email ?? "",
  notizen: k.notizen ?? "",
  bemerkung_1: k.bemerkung_1 ?? "",
  bemerkung_2: k.bemerkung_2 ?? "",
  bemerkung_3: k.bemerkung_3 ?? "",
  vip: k.vip ?? 0,
  vuid: k.vuid?.trim().toUpperCase() ?? "",
}));

const KundeAendernSchema = KundeBasisSchema.partial();

interface KundeZeile {
  id: number;
  nummer: string;
  anrede: string;
  vorname: string;
  nachname: string;
  strasse: string;
  hsnummer: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
  notizen: string;
  bemerkung_1: string;
  bemerkung_2: string;
  bemerkung_3: string;
  vip: number;
  vuid: string;
  erstellt_am: string;
  erstellt_von: string;
  gesamt_umsatz: number;
  gesamt_bezahlt: number;
  offener_betrag: number;
  anzahl_rechnungen: number;
}

// Buchhalter-Infos (Plan: "was der Kunde schon ausgegeben hat") als
// Aggregat-Subqueries direkt in der Abfrage — keine N+1-Abfragen.
// Salden-Definition (Memo 0.16.0, Befund 4 — eine Quelle der Wahrheit mit
// Dashboard und "Wer hat bezahlt?"):
// - gesamt_bezahlt: nur BESTAETIGTE Zuordnungen
// - gesamt_umsatz: finalisierte Rechnungen abzüglich finalisierter
//   Gutschriften (0.19.0)
// - offener_betrag: je offener Rechnung max(0, brutto - bestaetigt zugeordnet
//   - finalisierte Gutschriften), also Teilzahlungen und Korrekturen werden
//   abgezogen.
const AUSWAHL = `k.id, k.nummer, k.anrede, k.vorname, k.nachname, k.strasse, k.hsnummer, k.plz, k.ort,
       k.telefon, k.email, k.notizen, k.bemerkung_1, k.bemerkung_2, k.bemerkung_3, k.vip, k.vuid,
       k.erstellt_am, k.erstellt_von,
       (SELECT COALESCE(SUM(r.brutto), 0) FROM rechnung r
         WHERE r.kunde_id = k.id AND r.nummer IS NOT NULL)
       - (SELECT COALESCE(SUM(g.brutto), 0) FROM gutschrift g
          WHERE g.kunde_id = k.id AND g.status = 'FINALISIERT') AS gesamt_umsatz,
       (SELECT COALESCE(SUM(zzu.betrag), 0) FROM zahlung_zuordnung zzu
         JOIN rechnung r2 ON r2.id = zzu.rechnung_id
         WHERE r2.kunde_id = k.id AND zzu.bestaetigt = 1) AS gesamt_bezahlt,
       (SELECT COALESCE(SUM(
          CASE WHEN r3.brutto
                    - COALESCE((SELECT SUM(z2.betrag) FROM zahlung_zuordnung z2
                                WHERE z2.rechnung_id = r3.id AND z2.bestaetigt = 1), 0)
                    - COALESCE((SELECT SUM(g2.brutto) FROM gutschrift g2
                                WHERE g2.rechnung_id = r3.id AND g2.status = 'FINALISIERT'), 0) > 0
               THEN r3.brutto
                    - COALESCE((SELECT SUM(z2.betrag) FROM zahlung_zuordnung z2
                                WHERE z2.rechnung_id = r3.id AND z2.bestaetigt = 1), 0)
                    - COALESCE((SELECT SUM(g2.brutto) FROM gutschrift g2
                                WHERE g2.rechnung_id = r3.id AND g2.status = 'FINALISIERT'), 0)
               ELSE 0 END), 0)
        FROM rechnung r3
        WHERE r3.kunde_id = k.id AND r3.nummer IS NOT NULL
          AND r3.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT')
          AND r3.zahlungsstatus <> 'BEZAHLT') AS offener_betrag,
       (SELECT COUNT(*) FROM rechnung r4
         WHERE r4.kunde_id = k.id AND r4.nummer IS NOT NULL) AS anzahl_rechnungen`;

const VON = "FROM kunde k";

function vollName(k: KundeZeile): string {
  return [k.anrede, k.vorname, k.nachname].filter((t) => t.length > 0).join(" ").trim();
}

export function registerKundenModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit } = ctx;

  // ---- Liste / Suche ----
  // Mehrfeld-Suche: einzelne Filter-Parameter (nummer, anrede, name, vorname,
  // strasse, hsnummer, plz, ort, telefon, email, bemerkung_1..3, notizen).
  // Jeder ausgefüllte Parameter filtert per LIKE; mehrere werden per UND
  // verknüpft. Zusätzlich ?vip=0|1 als Exaktmatch. Das Backend durchsucht
  // dabei die GESAMTE Datenbank — die Auswahl passiert vor dem LIMIT. Leere
  // Anfrage => komplette Liste (bis LIMIT).
  // Abwärtskompatibel: ?q= wie bisher (kombinierte Suche Name/Vorname/Ort).
  const KUNDEN_SUCHFELDER: Array<[string, string]> = [
    ["nummer", "k.nummer"],
    ["anrede", "k.anrede"],
    ["name", "k.nachname"],
    ["vorname", "k.vorname"],
    ["strasse", "k.strasse"],
    ["hsnummer", "k.hsnummer"],
    ["plz", "k.plz"],
    ["ort", "k.ort"],
    ["telefon", "k.telefon"],
    ["email", "k.email"],
    ["bemerkung_1", "k.bemerkung_1"],
    ["bemerkung_2", "k.bemerkung_2"],
    ["bemerkung_3", "k.bemerkung_3"],
    ["notizen", "k.notizen"],
    ["vuid", "k.vuid"],
  ];
  const SORTIERFELDER = ["nachname", "vorname", "strasse", "ort"];

  app.get("/api/kunden", async (req, reply) => {
    const query = req.query as Record<string, string | undefined>;
    const cond: string[] = [];
    const params: unknown[] = [];
    let pi = 0;
    for (const [param, feld] of KUNDEN_SUCHFELDER) {
      const roh = typeof query[param] === "string" ? (query[param] as string).trim() : "";
      if (roh.length > 0) {
        pi += 1;
        cond.push(`${feld} LIKE ${placeholderAt(db.dialect, pi)} ESCAPE '\\'`);
        params.push(`%${roh.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`);
      }
    }
    // VIP-Filter (Exaktmatch): ?vip=0 oder ?vip=1.
    if (query.vip === "0" || query.vip === "1") {
      pi += 1;
      cond.push(`k.vip = ${placeholderAt(db.dialect, pi)}`);
      params.push(Number(query.vip));
    }
    // Abwärtskompatibilität: ?q= kombiniert wie bisher (Nachname/Vorname/Ort).
    const q = typeof query.q === "string" ? query.q.trim() : "";
    if (q.length > 0 && cond.length === 0) {
      const like = `%${q.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
      params.push(like, like, like);
      cond.push(
        `(k.nachname LIKE ${placeholderAt(db.dialect, 1)} ESCAPE '\\'
          OR k.vorname LIKE ${placeholderAt(db.dialect, 2)} ESCAPE '\\'
          OR k.ort LIKE ${placeholderAt(db.dialect, 3)} ESCAPE '\\')`,
      );
    }
    const where = cond.length > 0 ? ` WHERE ${cond.join(" AND ")}` : "";

    // Sortierung (per Klick im frontend): ?sort=nachname|vorname|strasse|ort
    // und ?dir=asc|desc. Ohne Sortier-Parameter gilt die Default-Reihenfolge.
    const sort = typeof query.sort === "string" ? query.sort : "";
    const dir = (typeof query.dir === "string" ? query.dir : "").toLowerCase();
    const order = SORTIERFELDER.includes(sort)
      ? `k.${sort} ${dir === "desc" ? "DESC" : "ASC"}, k.id ASC`
      : "k.vip DESC, k.nachname, k.vorname";

    return db.all<KundeZeile>(
      `SELECT ${AUSWAHL} ${VON}${where} ORDER BY ${order}`,
      params,
    );
  });

  // ---- Einzel-Eintrag ----
  app.get<{ Params: { id: string } }>("/api/kunden/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const kunde = await db.one<KundeZeile>(
      `SELECT ${AUSWAHL} ${VON} WHERE k.id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!kunde) return reply.code(404).send({ fehler: "Kunde nicht gefunden" });
    return kunde;
  });

  // ---- Geo: Adresse ueber OpenStreetMap-Nominatim (keylos) in lat/lon
  //      uebersetzen und als Cache speichern (AUSBAU-PLAN Phase 3). ----
  app.post<{ Params: { id: string } }>("/api/kunden/:id/geo", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungueltige ID" });
    }
    const kunde = await db.one<Record<string, string | number | null>>(
      `SELECT strasse, hsnummer, plz, ort, lat, lon FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!kunde) return reply.code(404).send({ fehler: "Kunde nicht gefunden" });
    const adresse = [
      String(kunde.strasse ?? "").trim(),
      String(kunde.hsnummer ?? "").trim(),
      `${String(kunde.plz ?? "").trim()} ${String(kunde.ort ?? "").trim()}`,
    ].filter(Boolean).join(", ");
    if (!adresse) return reply.code(400).send({ fehler: "Kunde hat keine Adresse zum Geocodieren." });
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(adresse)}`;
      const antwort = await fetch(url, {
        headers: { "user-agent": "HandwerksPro/0.22 (self-hosted)" },
        signal: AbortSignal.timeout(8000),
      });
      if (!antwort.ok) return reply.code(502).send({ fehler: `Nominatim: HTTP ${antwort.status}` });
      const treffer = (await antwort.json()) as Array<{ lat: string; lon: string }>;
      const t = treffer[0];
      if (!t) return reply.code(404).send({ fehler: "Adresse nicht gefunden (Nominatim)." });
      const lat = Number(t.lat);
      const lon = Number(t.lon);
      await db.run(
        `UPDATE kunde SET lat = ${placeholderAt(db.dialect, 1)}, lon = ${placeholderAt(db.dialect, 2)} WHERE id = ${placeholderAt(db.dialect, 3)}`,
        [lat, lon, id],
      );
      return { id, lat, lon, meldung: "Koordinaten geocodiert und gespeichert." };
    } catch (err) {
      const meldung = err instanceof Error ? err.message : "unbekannt";
      return reply.code(502).send({ fehler: `Geocoding fehlgeschlagen: ${meldung}` });
    }
  });

  // ---- Vorgänge eines Kunden: alle Rechnungen + Mahnungen (für die
  //      Kunden-Vollansicht "Rechnungen angucken") ----
  app.get<{ Params: { id: string } }>("/api/kunden/:id/vorgaenge", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number }>(
      `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Kunde nicht gefunden" });

    const rechnungen = await db.all<Record<string, unknown>>(
      `SELECT id, nummer, datum, faellig, brutto, status, zahlungsstatus, mahnstufe
       FROM rechnung WHERE kunde_id = ${placeholders(db.dialect, 1)}
       ORDER BY COALESCE(nummer, '') DESC, id DESC`,
      [id],
    );
    const mahnungen = await db.all<Record<string, unknown>>(
      `SELECT m.id, m.rechnung_id, r.nummer, m.stufe, m.status, m.frist_ab, m.datum
       FROM mahnung m JOIN rechnung r ON r.id = m.rechnung_id
       WHERE r.kunde_id = ${placeholders(db.dialect, 1)}
       ORDER BY m.id DESC`,
      [id],
    );
    return { rechnungen, mahnungen };
  });

  // ---- Anlegen (ADMIN) ----
  app.post("/api/kunden", async (req, reply) => {
    const parsed = KundeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        fehler: "Pflichtangaben fehlen/ungültig (nachname erforderlich)",
        details: parsed.error.issues.map((i) => ({ feld: i.path.join("."), fehler: i.message })),
      });
    }
    const k = parsed.data;
    const wer = req.benutzer?.name ?? "unbekannt";

    const angelegt = await db.transaction(async (tx) => {
      // Kundennummer vergeben: K-0001 aufwärts, einmalig.
      const maxZeile = await tx.one<{ max: number | null }>(
        `SELECT MAX(CAST(SUBSTR(nummer, 3) AS INTEGER)) AS max FROM kunde WHERE nummer LIKE 'K-%'`,
      );
      const nextNummer = (Number(maxZeile?.max ?? 0) || 0) + 1;
      const kundeNummer = `K-${String(nextNummer).padStart(4, "0")}`;

      // RETURNING id funktioniert auf SQLite (>= 3.35) und PostgreSQL alike.
      const inserted = await tx.one<{ id: number }>(
        `INSERT INTO kunde (nummer, anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email, notizen,
                            bemerkung_1, bemerkung_2, bemerkung_3, vip, vuid, erstellt_am, erstellt_von)
         VALUES (${placeholders(db.dialect, 18)})
         RETURNING id`,
        [
          kundeNummer,
          k.anrede, k.vorname, k.nachname, k.strasse, k.hsnummer, k.plz, k.ort,
          k.telefon, k.email, k.notizen, k.bemerkung_1, k.bemerkung_2, k.bemerkung_3, k.vip, k.vuid, nowIso(), wer,
        ],
      );
      const neueId = inserted?.id ?? 0;
      // Transactional-Outbox: Event im selben Transaktionsschritt (Plan Kap. 3.1)
      await enqueueEvent(tx, EVENTS.KUNDEN_ANGELEGT, {
        kundeId: neueId,
        name: vollName(zeileAusKunde(neueId, kundeNummer, k)),
      });
      return { id: neueId, nummer: kundeNummer };
    });
    const id = angelegt.id;

    await logAudit({
      benutzer: wer,
      aktion: "KUNDEN_ANLEGEN",
      objekt: `kunde:${id}`,
      detail: { vorname: k.vorname, nachname: k.nachname, ort: k.ort },
    });
    return reply.code(201).send({ id, nummer: angelegt.nummer });
  });

  // ---- Ändern (ADMIN) ----
  app.put<{ Params: { id: string } }>("/api/kunden/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number }>(
      `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Kunde nicht gefunden" });

    const parsed = KundeAendernSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return reply.code(400).send({
        fehler: "Mindestens ein zu änderndes Feld erforderlich",
        details: parsed.success ? [] : parsed.error.issues.map((i) => ({ feld: i.path.join("."), fehler: i.message })),
      });
    }

    const felder = Object.keys(parsed.data) as (keyof typeof parsed.data)[];
    const assignments: string[] = [];
    const params: unknown[] = [];
    for (const feld of felder) {
      let wert = parsed.data[feld] ?? "";
      // VUID (USt-IdNr.) wird normalisiert (Großbuchstaben), wie beim Anlegen.
      if (feld === "vuid" && typeof wert === "string") wert = wert.trim().toUpperCase();
      assignments.push(`${feld} = ${placeholderAt(db.dialect, params.length + 1)}`);
      params.push(wert);
    }
    params.push(id);
    await db.run(
      `UPDATE kunde SET ${assignments.join(", ")} WHERE id = ${placeholderAt(db.dialect, params.length)}`,
      params,
    );

    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "KUNDEN_AENDERN",
      objekt: `kunde:${id}`,
      detail: parsed.data,
    });
    return { id };
  });
}

/** Hilfsfunktion für das Event-Payload (vollständiger Name aus Rohdaten). */
function zeileAusKunde(
  id: number,
  nummer: string,
  k: ReturnType<typeof KundeSchema.parse>,
): KundeZeile {
  return {
    ...k,
    id,
    nummer,
    erstellt_am: "",
    erstellt_von: "",
    gesamt_umsatz: 0,
    gesamt_bezahlt: 0,
    offener_betrag: 0,
    anzahl_rechnungen: 0,
  };
}

export const kundenModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: migrationName, sql: migrationSql },
    { name: migration0002Name, sql: migration0002Sql },
    { name: migration0003Name, sql: migration0003Sql },
    { name: migration0004Name, sql: migration0004Sql },
    { name: migration0005Name, sql: migration0005Sql },
  ],
  register: registerKundenModul,
};
