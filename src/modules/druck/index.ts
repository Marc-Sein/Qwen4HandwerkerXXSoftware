/**
 * Modul "Druck" (Plan Kap. 2.3 & 12.3 Schritt 6).
 *
 * - PDF-Erzeugung (pdfkit) fuer finalisierte Rechnungen und Mahnungen.
 * - Druckziel-Interface: aktuell PDF-Datei-Abgabe in einen Ausgabeordner;
 *   Netzwerkdrucker, E-Mail-Versand oder E-Rechnungs-Portal lassen sich
 *   spaeter austauschbar andocken (Plan Kap. 2.3).
 * - Consumer fuer die Druckwarteschlange (druck_auftrag, Tabelle im
 *   Mahnwesen-Modul) mit Retry (max. 3 Versuche) und Statusprotokoll.
 */
import type { FastifyInstance } from "fastify";
import manifest from "./module.json" with { type: "json" };
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { Db } from "../../kernel/db/driver.js";
import { placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { druckWurzel } from "../../kernel/pfade.js";
import { baueRechnungPdf, baueMahnungPdf, baueGutschriftPdf, baueKassenbelegPdf } from "./pdf-builder.js";
export { baueRechnungPdf, baueMahnungPdf, baueGutschriftPdf, baueKassenbelegPdf } from "./pdf-builder.js";
export { briefAbsaetze } from "./pdf-helpers.js";

/**
 * Eingebettete TrueType-Schriften fuer strikte PDF/A-3 (0.19.0). Arial ist
 * metrisch zu Helvetica kompatibel — das DIN-5008-Layout bleibt unveraendert.
 * Die Dateien liegen unter public/fonts (Docker/runtime kopiert public/).
 * Fehlen sie, faellt pdfkit ehrlich auf die eingebaute Helvetica zurueck.
 * Registrierung unter den Standard-Namen: pdfkit bevorzugt registrierte
 * Schriften vor den eingebauten — die 30+ .font()-Aufrufe bleiben unangetastet.
 */
export type DruckDokument =
  | { art: "MAHNUNG"; mahnungId: number; dateiname: string; pdf: () => Promise<Buffer> }
  | { art: "RECHNUNG"; rechnungId: number; dateiname: string; pdf: () => Promise<Buffer> }
  | { art: "GUTSCHRIFT"; gutschriftId: number; dateiname: string; pdf: () => Promise<Buffer> }
  | { art: "KASSENBELEG"; kasseVorgangId: number; dateiname: string; pdf: () => Promise<Buffer> };

export interface DruckErgebnis {
  ok: boolean;
  meldung: string;
  datei?: string;
}

/** Austauschbares Druckziel (Plan Kap. 2.3): Netzwerkdrucker => E-Mail => Portal. */
export interface Druckziel {
  name: string;
  drucke(dokument: DruckDokument): Promise<DruckErgebnis>;
}

/** PDF-Datei-Abgabe in einen Ausgabeordner (aktuelles Ziel; kein echter Treiber). */
export function pdfDateiZiel(ordner: string): Druckziel {
  return {
    name: `PDF-Datei (${ordner})`,
    async drucke(dokument) {
      const buffer = await dokument.pdf();
      const fs = await import("node:fs/promises");
      await fs.mkdir(ordner, { recursive: true });
      const ziel = `${ordner}/${dokument.dateiname}`;
      await fs.writeFile(ziel, buffer);
      return { ok: true, meldung: `Geschrieben: ${ziel}`, datei: ziel };
    },
  };
}

/**
 * Echter Netzwerkdrucker ueber Raw-TCP (Port 9100, "JetDirect"): PDF-Rohdaten
 * direkt an den Drucker — der Standardweg fuer Brother/Epson-Netzwerkdrucker
 * mit PDF-Direktdruck. `adresse` = "1.2.3.4" (Port-Default 9100) oder
 * "1.2.3.4:9100". Fehler (nicht erreichbar/Timeout) als Druckfehler melden —
 * die Warteschlange retried dann (max. 3 Versuche).
 */
export function rawDruckerZiel(adresse: string): Druckziel {
  const teile = adresse.trim().split(":");
  const host = (teile[0] ?? "").trim();
  const portText = (teile[1] ?? "").trim();
  const port = /^\d+$/.test(portText) ? Number(portText) : 9100;
  return {
    name: `Netzwerkdrucker (${host}:${port})`,
    async drucke(dokument) {
      const buffer = await dokument.pdf();
      const net = await import("node:net");
      return await new Promise<DruckErgebnis>((resolve) => {
        const socket = net.createConnection({ host, port });
        let erledigt = false;
        const fertig = (ergebnis: DruckErgebnis): void => {
          if (erledigt) return;
          erledigt = true;
          socket.destroy();
          resolve(ergebnis);
        };
        socket.setTimeout(30_000, () =>
          fertig({ ok: false, meldung: `Drucker ${host}:${port} nicht innerhalb 30 s erreichbar` }),
        );
        socket.on("error", (err) =>
          fertig({ ok: false, meldung: `Drucker ${host}:${port} nicht erreichbar: ${err.message}` }),
        );
        socket.on("connect", () => {
          socket.write(new Uint8Array(buffer));
          socket.end();
        });
        socket.on("finish", () =>
          fertig({ ok: true, meldung: `An Drucker ${host}:${port} uebergeben`, datei: dokument.dateiname }),
        );
      });
    },
  };
}

/**
 * Echter Netzwerkdrucker als Druckziel (Plan Kap. 2.3 / 12.5): POST des
 * PDFs an eine konfigurierbare Druck-URL (z. B. CUPS-Print-Service,
 * Synology-ePrint-Bruecke oder ein kleiner Helper im LAN). Ein Fehler
 * (nicht-2xx, Verbindung) wird als Druckfehler gemeldet — die
 * Warteschlange retried dann (max. 3 Versuche).
 */
export function httpDruckerZiel(url: string): Druckziel {
  return {
    name: `Netzwerkdrucker (${url})`,
    async drucke(dokument) {
      const buffer = await dokument.pdf();
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/pdf",
            "x-dokument": dokument.art,
            "x-dateiname": dokument.dateiname,
          },
          body: new Uint8Array(buffer),
        });
        if (!res.ok) {
          const text = (await res.text().catch(() => "")).slice(0, 200);
          return { ok: false, meldung: `Drucker antwortete ${res.status}${text ? `: ${text}` : ""}` };
        }
        return { ok: true, meldung: `An Netzwerkdrucker uebergeben: ${url}`, datei: dokument.dateiname };
      } catch (err) {
        return {
          ok: false,
          meldung: `Netzwerkdrucker nicht erreichbar (${url}): ${err instanceof Error ? err.message : "unbekannt"}`,
        };
      }
    },
  };
}

export async function verarbeiteWarteschlange(
  db: Db,
  ziel: Druckziel,
  logAudit?: (eintrag: { benutzer: string; aktion: string; objekt: string }) => Promise<void>,
): Promise<{ verarbeitet: number;fehler: number }> {
  const auftraege = await db.all<{ id: number; mahnung_id: number; versuche: number }>(
    `SELECT id, mahnung_id, versuche FROM druck_auftrag
     WHERE status = 'WARTET' OR (status = 'FEHLER' AND versuche < 3)
     ORDER BY id`,
  );
  let verarbeitet = 0;
  let fehler = 0;
  for (const auftrag of auftraege) {
    const dokument: DruckDokument = {
      art: "MAHNUNG",
      mahnungId: auftrag.mahnung_id,
      dateiname: `mahnung-${auftrag.mahnung_id}.pdf`,
      pdf: () => baueMahnungPdf(db, auftrag.mahnung_id) as Promise<Buffer>,
    };
    try {
      const ergebnis = await ziel.drucke(dokument);
      if (ergebnis.ok) {
        await db.run(
          `UPDATE druck_auftrag SET status = 'ERLEDIGT', gedruckt_am = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
          [nowIso(), auftrag.id],
        );
        verarbeitet++;
        if (logAudit) {
          await logAudit({ benutzer: "SYSTEM", aktion: "DRUCK_VERARBEITET", objekt: `druck_auftrag:${auftrag.id} ziel:${ziel.name}` });
        }
      } else {
        throw new Error(ergebnis.meldung);
      }
    } catch (err) {
      fehler++;
      await db.run(
        `UPDATE druck_auftrag SET versuche = ${placeholderAt(db.dialect, 1)}, status = 'FEHLER' WHERE id = ${placeholderAt(db.dialect, 2)}`,
        [auftrag.versuche + 1, auftrag.id],
      );
      if (logAudit) {
        await logAudit({ benutzer: "SYSTEM", aktion: "DRUCK_FEHLER", objekt: `druck_auftrag:${auftrag.id} meldung:${err instanceof Error ? err.message : "unbekannt"}` });
      }
    }
  }
  return { verarbeitet, fehler };
}

/** Dateiname fuer eine Rechnungs-PDF: "Name_des_Kunden_Rechnungsnummer.pdf". */
async function rechnungPdfDateiname(db: Db, id: number): Promise<string | null> {
  const info = await db.one<{ kunde_snapshot: string | null; nummer: string | null }>(
    `SELECT kunde_snapshot, nummer FROM rechnung WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [id],
  );
  if (!info) return null;
  let name = "";
  if (info.kunde_snapshot) {
    try {
      const k = JSON.parse(info.kunde_snapshot) as { vorname?: string; nachname?: string };
      name = [k.vorname, k.nachname].filter(Boolean).join(" ");
    } catch {
      name = "";
    }
  }
  name = name
    .replace(/[^\p{L}\p{N}äöüÄÖÜß\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "_");
  const nummer = String(info.nummer ?? `Entwurf-${id}`);
  return `${name || "Kunde"}_${nummer}.pdf`;
}

/**
 * Erzeugt das Rechnungs-PDF und legt es als Datei in denuebergebenen Ordner
 * (Rechnungsordner). Genutzt vom Finalisieren (Rechnungs-Modul) —
 * Produktentscheidung 28.12.2026: finalisieren => erst DB, dann PDF im Ordner,
 * danach waehlt der Nutzer per Dialog E-Mail oder Drucker.
 */
export async function schreibeRechnungPdfInOrdner(
  db: Db,
  rechnungId: number,
  ordner: string,
): Promise<{ dateiname: string; pfad: string } | null> {
  const dateiname = await rechnungPdfDateiname(db, rechnungId);
  if (!dateiname) return null;
  const pdf = await baueRechnungPdf(db, rechnungId);
  if (!pdf) return null;
  const fs = await import("node:fs/promises");
  await fs.mkdir(ordner, { recursive: true });
  const pfad = `${ordner}/${dateiname}`;
  await fs.writeFile(pfad, pdf);
  return { dateiname, pfad };
}

/**
 * Legt das Gutschrift-PDF in den Rechnungsordner (die Gutschrift gehört zum
 * Dossier der Ursprungsrechnung). Genutzt vom Gutschrift-Finalisieren.
 */
export async function schreibeGutschriftPdfInOrdner(
  db: Db,
  gutschriftId: number,
  ordner: string,
): Promise<{ dateiname: string; pfad: string } | null> {
  const info = await db.one<{ kunde_snapshot: string | null; nummer: string | null }>(
    `SELECT kunde_snapshot, nummer FROM gutschrift WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [gutschriftId],
  );
  if (!info) return null;
  let name = "";
  if (info.kunde_snapshot) {
    try {
      const k = JSON.parse(info.kunde_snapshot) as { vorname?: string; nachname?: string };
      name = [k.vorname, k.nachname].filter(Boolean).join(" ");
    } catch {
      name = "";
    }
  }
  name = name
    .replace(/[^\p{L}\p{N}äöüÄÖÜß\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "_");
  const dateiname = `${name || "Kunde"}_Gutschrift_${String(info.nummer ?? `Entwurf-${gutschriftId}`)}.pdf`;
  const pdf = await baueGutschriftPdf(db, gutschriftId);
  if (!pdf) return null;
  const fs = await import("node:fs/promises");
  await fs.mkdir(ordner, { recursive: true });
  const pfad = `${ordner}/${dateiname}`;
  await fs.writeFile(pfad, pdf);
  return { dateiname, pfad };
}

export function registerDruckModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, einstellung } = ctx;

  // Druckziel (Prioritaet): "drucker_adresse" = Raw-TCP an einen
  // Netzwerkdrucker (z. B. Brother/Epson "192.168.178.32"), sonst
  // "drucker_url" = PDF-POST, sonst PDF-Datei-Abgabe in den Ausgabeordner.
  // Alle Werte aus der DB (Einstellungen) — keine .env mehr.
  async function zielAusgebung(): Promise<Druckziel> {
    const adresse = (await einstellung("drucker_adresse")).trim();
    if (adresse.length > 0) return rawDruckerZiel(adresse);
    const druckerUrl = (await einstellung("drucker_url")).trim();
    if (druckerUrl.length > 0) return httpDruckerZiel(druckerUrl);
    const ordner = druckWurzel(await einstellung("druck_ordner"));
    return pdfDateiZiel(ordner);
  }

  // ---- Rechnung als PDF ----
  // Dateiname: Name_des_Kunden_Rechnungsnummer.pdf
  app.get("/api/druck/rechnung/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const dateiname = await rechnungPdfDateiname(db, id);
    if (!dateiname) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    const pdf = await baueRechnungPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    // ?inline=1 zeigt die Rechnung direkt im Browser-Tab (sonst Download).
    const inline = (req.query as { inline?: string } | undefined)?.inline === "1";
    return reply
      .header("content-type", "application/pdf")
      .header(
        "content-disposition",
        inline ? `inline; filename="${dateiname}"` : `attachment; filename="${dateiname}"`,
      )
      .send(pdf);
  });

  // ---- Rechnung direkt an den Drucker uebergeben (Papier) ----
  app.post("/api/druck/rechnung/:id/drucken", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const dateiname = await rechnungPdfDateiname(db, id);
    if (!dateiname) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    const ziel = await zielAusgebung();
    const dokument: DruckDokument = {
      art: "RECHNUNG",
      rechnungId: id,
      dateiname,
      pdf: () => baueRechnungPdf(db, id) as Promise<Buffer>,
    };
    const ergebnis = await ziel.drucke(dokument);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "RECHNUNG_GEDRUCKT",
      objekt: `rechnung:${id} ziel:${ziel.name} ok:${ergebnis.ok}`,
    });
    return ergebnis;
  });

  // ---- Mahnung als PDF ----
  app.get("/api/druck/mahnung/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const pdf = await baueMahnungPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Mahnung nicht gefunden" });
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="mahnung-${id}.pdf"`)
      .send(pdf);
  });

  // ---- Mahnung direkt an den Drucker uebergeben (Papier) ----
  app.post("/api/druck/mahnung/:id/drucken", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const ziel = await zielAusgebung();
    const dokument: DruckDokument = {
      art: "MAHNUNG",
      mahnungId: id,
      dateiname: `mahnung-${id}.pdf`,
      pdf: () => baueMahnungPdf(db, id) as Promise<Buffer>,
    };
    const ergebnis = await ziel.drucke(dokument);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "MAHNUNG_GEDRUCKT",
      objekt: `mahnung:${id} ziel:${ziel.name} ok:${ergebnis.ok}`,
    });
    return ergebnis;
  });

  // ---- Gutschrift als PDF ----
  app.get("/api/druck/gutschrift/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const pdf = await baueGutschriftPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Gutschrift nicht gefunden" });
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="gutschrift-${id}.pdf"`)
      .send(pdf);
  });

  // ---- Gutschrift direkt an den Drucker uebergeben (Papier) ----
  app.post("/api/druck/gutschrift/:id/drucken", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const ziel = await zielAusgebung();
    const dokument: DruckDokument = {
      art: "GUTSCHRIFT",
      gutschriftId: id,
      dateiname: `gutschrift-${id}.pdf`,
      pdf: () => baueGutschriftPdf(db, id) as Promise<Buffer>,
    };
    const ergebnis = await ziel.drucke(dokument);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "GUTSCHRIFT_GEDRUCKT",
      objekt: `gutschrift:${id} ziel:${ziel.name} ok:${ergebnis.ok}`,
    });
    return ergebnis;
  });

  // ---- Kassenbeleg als PDF (Plan 1.8) ----
  app.get("/api/druck/kasse/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const pdf = await baueKassenbelegPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Kassen-Vorgang nicht gefunden" });
    // ?inline=1 zeigt den Beleg direkt im Browser-Tab (sonst Download).
    // Der Bon-Dialog der App nutzt denselben Endpoint ueber ladeBase64.
    const inline = (req.query as { inline?: string } | undefined)?.inline === "1";
    return reply
      .header("content-type", "application/pdf")
      .header(
        "content-disposition",
        inline ? `inline; filename="kassenbeleg-${id}.pdf"` : `attachment; filename="kassenbeleg-${id}.pdf"`,
      )
      .send(pdf);
  });

  // ---- Kassenbeleg direkt an den Drucker uebergeben (Papier) ----
  app.post("/api/druck/kasse/:id/drucken", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const ziel = await zielAusgebung();
    const dokument: DruckDokument = {
      art: "KASSENBELEG",
      kasseVorgangId: id,
      dateiname: `kassenbeleg-${id}.pdf`,
      pdf: () => baueKassenbelegPdf(db, id) as Promise<Buffer>,
    };
    const ergebnis = await ziel.drucke(dokument);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "KASSENBELEG_GEDRUCKT",
      objekt: `kasse_vorgang:${id} ziel:${ziel.name} ok:${ergebnis.ok}`,
    });
    return ergebnis;
  });

  // ---- Warteschlange abarbeiten (ADMIN) ----
  app.post("/api/druck/arbeiten", async (req, reply) => {
    const ergebnis = await verarbeiteWarteschlange(db, await zielAusgebung(), logAudit);
    return ergebnis;
  });
}

export const druckModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [],
  register: registerDruckModul,
};
