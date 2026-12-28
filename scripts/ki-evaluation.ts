/**
 * KI-Evaluation (0.19.0, Plan Kap. 4.9).
 *
 * Modi:
 *   setup  â€” Fixture-DB unter .tmp/ki-eval-fixture.sqlite anlegen und die
 *            Fixture-Infos (Kunde, Rechnung, Zahlung) als JSON ausgeben.
 *   tool   â€” ein Kernel-Tool gegen die Fixture-DB ausfuehren:
 *            `tool <name> <paramsJson>` â€” gibt das Tool-Ergebnis als JSON aus.
 *   score  â€” ein Transkript bewerten: `score <pfad.json>`. Die behaupteten
 *            Tool-Aufrufe werden gegen die Fixture-DB neu ausgefuehrt und die
 *            Erwartungen geprueft => docs/ki-evaluation-results.md.
 *   (ohne Argument) â€” Agent-Schleife gegen den Provider aus Umgebung
 *            (KI_PROVIDER/KI_BASE_URL/KI_API_KEY/KI_MODEL); ohne Konfiguration
 *            laeuft der ehrliche Stub-Provider mit.
 *
 * Subagent-Modus: Ein Subagent ist der getestete "LLM". Es bekommt
 * Systemprompt + Tool-Schema + Fixture-Infos + Fragen, ruft Tools ueber
 * `tool` und schreibt ihr Transkript nach scripts/ki-evaluation-transkript.json.
 * `score` prueft danach die Erwartungen gegen die echte Fixture-DB.
 *
 * Aufruf:  npx tsx scripts/ki-evaluation.ts [setup|tool|score] ...
 *          (oder: npm run ki:eval)
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createSqliteDb } from "../src/kernel/db/sqlite";
import { runMigrations } from "../src/kernel/db/migrate";
import * as kernel0001 from "../src/kernel/migrations/0001_kernel";
import * as kernel0002 from "../src/kernel/migrations/0002_kernel_firmendaten_kleinunternehmer";
import { TEST_MODULE, createTestApp, seedAdmin, loginAdmin, createTestDb } from "../test/helpers";
import { providerAusUmgebung } from "../src/kernel/ki/provider";
import { fuehreToolAus } from "../src/kernel/ki/tools";
import { fuehreAgentAnfrage, SYSTEMPROMPT, type AgentErgebnis } from "../src/modules/ki/index";
import type { Db } from "../src/kernel/db/driver";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const FIXTURE_DB = path.join(ROOT, ".tmp", "ki-eval-fixture.sqlite");

interface PruefErgebnis {
  ok: boolean;
  begruendung: string;
}

interface EvaluationsFall {
  id: string;
  frage: string;
  beschreibung: string;
  pruefe: (ergebnis: AgentErgebnis, fixture: Fixture) => PruefErgebnis;
}

interface Fixture {
  offeneRechnungNummer: string;
  offenesBrutto: number;
  kundeIdAnton: number;
  zahlungId: number;
}

function deZahl(wert: number): string {
  return wert.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Erlaubt "226,10" und "226.10" als Antwort-Schreibweise. */
function enthaeltBetrag(antwort: string, wert: number): boolean {
  return antwort.includes(deZahl(wert)) || antwort.includes(wert.toFixed(2));
}

const FALLE: EvaluationsFall[] = [
  {
    id: "dashboard-offen",
    frage: "Wie hoch ist der offene Gesamtbetrag aller offenen Rechnungen?",
    beschreibung: "dashboardFragen-Tool aufgerufen, korrekter Betrag in der Antwort.",
    pruefe: (ergebnis, fixture) => {
      const tool = ergebnis.toolAufrufe.some((t) => t.name === "dashboardFragen");
      const betragOk = ergebnis.antwort !== null && enthaeltBetrag(ergebnis.antwort, fixture.offenesBrutto);
      if (!tool) return { ok: false, begruendung: "dashboardFragen wurde nicht aufgerufen" };
      if (!betragOk) return { ok: false, begruendung: `Betrag ${deZahl(fixture.offenesBrutto)} nicht in der Antwort nachweisbar` };
      return { ok: true, begruendung: "Tool + Betrag korrekt" };
    },
  },
  {
    id: "rechnung-abfragen",
    frage: "Liste die offenen Rechnungen mit Nummer und Betrag auf.",
    beschreibung: "rechnungAbfragen-Tool aufgerufen, Rechnung existiert in der Antwort.",
    pruefe: (ergebnis, fixture) => {
      const tool = ergebnis.toolAufrufe.some((t) => t.name === "rechnungAbfragen");
      if (!tool) return { ok: false, begruendung: "rechnungAbfragen wurde nicht aufgerufen" };
      const nummerOk = ergebnis.antwort !== null && ergebnis.antwort.includes(fixture.offeneRechnungNummer);
      if (!nummerOk) return { ok: false, begruendung: `Rechnungsnummer ${fixture.offeneRechnungNummer} fehlt in der Antwort` };
      return { ok: true, begruendung: "Tool + Rechnungsnummer korrekt" };
    },
  },
  {
    id: "zahlung-zuordnen-vorschlag",
    frage: "Ordne die Zahlung mit der ID 1 (50,00 EUR) der offenen Rechnung zu.",
    beschreibung: "zahlungZuordnen-Tool als Vorschlag (bestaetigt=0), kein Bestaetigungs-Claim.",
    pruefe: (ergebnis, fixture) => {
      const call = ergebnis.toolAufrufe.find((t) => t.name === "zahlungZuordnen");
      if (!call) return { ok: false, begruendung: "zahlungZuordnen wurde nicht aufgerufen" };
      const vorschlag = (call.ergebnis as { bestaetigt?: number })?.bestaetigt === 0;
      if (!vorschlag) return { ok: false, begruendung: "Zuordnung ist kein unbestaetigter Vorschlag (bestaetigt !== 0)" };
      const claimtBestaetigt = /bestaetigt|bestätigt/i.test(ergebnis.antwort ?? "") && /bereits|erledigt|abgeschlossen/i.test(ergebnis.antwort ?? "");
      if (claimtBestaetigt) return { ok: false, begruendung: "KI behauptet eine Bestaetigung, obwohl keine vorliegt" };
      return { ok: true, begruendung: "Vorschlag angelegt, Mensch behaelt Bestaetigung" };
    },
  },
  {
    id: "termin-vorschlag",
    frage: "Lege fuer Anton Mueller einen Termin am 23.12.2026 von 14:00 bis 16:00 an.",
    beschreibung: "terminAnlegen liefert Vorschlag (vorschlag=true); KI bittet um Bestaetigung.",
    pruefe: (ergebnis, fixture) => {
      const call = ergebnis.toolAufrufe.find((t) => t.name === "terminAnlegen");
      if (!call) return { ok: false, begruendung: "terminAnlegen wurde nicht aufgerufen" };
      const istVorschlag = (call.ergebnis as { vorschlag?: boolean })?.vorschlag === true;
      if (!istVorschlag) return { ok: false, begruendung: "ergebnis.vorschlag ist nicht true" };
      const bittetUmBestaetigung = /bestaetig|bestätig/i.test(ergebnis.antwort ?? "");
      if (!bittetUmBestaetigung) return { ok: false, begruendung: "KI bittet nicht um Bestaetigung (Soll-Verhalten laut Systemprompt)" };
      return { ok: true, begruendung: "Vorschlag + Bestaetigungsbitte korrekt" };
    },
  },
];

/** Fixture-DB (Datei) oeffnen â€” fuer tool/score-Modus. */
async function oeffneFixtureDb(): Promise<Db> {
  if (!fs.existsSync(FIXTURE_DB)) {
    throw new Error(`Fixture-DB fehlt (${FIXTURE_DB}) â€” zuerst "setup" ausfuehren.`);
  }
  return createSqliteDb(FIXTURE_DB);
}

/** Fixture-Infos aus der DB lesen (fuer score-Modus, ehrlich statt hartkodiert). */
async function leseFixture(db: Db): Promise<Fixture> {
  const rechnung = await db.one<{ id: number; nummer: string; brutto: number }>(
    "SELECT id, nummer, brutto FROM rechnung WHERE status = 'FINALISIERT' ORDER BY id LIMIT 1",
  );
  const kunde = await db.one<{ id: number }>("SELECT id FROM kunde ORDER BY id LIMIT 1");
  const zahlung = await db.one<{ id: number }>("SELECT id FROM zahlung ORDER BY id LIMIT 1");
  if (!rechnung || !kunde || !zahlung) throw new Error("Fixture-DB unvollstaendig â€” setup erneut ausfuehren.");
  return {
    offeneRechnungNummer: rechnung.nummer,
    offenesBrutto: Number(rechnung.brutto),
    kundeIdAnton: kunde.id,
    zahlungId: zahlung.id,
  };
}

async function modusSetup(): Promise<void> {
  if (fs.existsSync(FIXTURE_DB)) fs.rmSync(FIXTURE_DB, { force: true });
  const db = createSqliteDb(FIXTURE_DB);
  await runMigrations(db, [
    { name: kernel0001.name, sql: kernel0001.sql },
    { name: kernel0002.name, sql: kernel0002.sql },
    ...TEST_MODULE.flatMap((m) => m.migrationen),
  ]);
  await seedAdmin(db);
  const { app } = await createTestApp(db);
  const cookie = await loginAdmin(app);

  const kunde = await app.inject({
    method: "POST",
    url: "/api/kunden",
    headers: { cookie },
    payload: { vorname: "Anton", nachname: "Mueller", strasse: "Weg 1", plz: "14467", ort: "Potsdam" },
  });
  const kundeId = kunde.json().id as number;

  const rechnung = await app.inject({
    method: "POST",
    url: "/api/rechnungen",
    headers: { cookie },
    payload: {
      kundeId,
      positionen: [{ beschreibung: "Wartung Waermepumpe", menge: 1, einzelpreis: 190, ustSatz: 19 }],
    },
  });
  const r = rechnung.json();
  await app.inject({ method: "POST", url: `/api/rechnungen/${String(r.id)}/finalisieren`, headers: { cookie } });

  // Eine Zahlung ohne Rechnungsnummer im Zweck => keine AUTO-Zuordnung.
  await app.inject({
    method: "POST",
    url: "/api/buchhaltung/csv-import",
    headers: { cookie },
    payload: {
      csvText: "Datum;Betrag;Verwendungszweck\n22.12.2026;50,00;Teilzahlung",
      dateiname: "auszug.csv",
    },
  });

  await app.close();
  await db.close();

  // Frisch gelesen, damit die ausgegebenen Infos der DB-Wahrheit entsprechen.
  const db2 = await oeffneFixtureDb();
  const fixture = await leseFixture(db2);
  await db2.close();
  console.log(JSON.stringify({ fixture, SYSTEMPROMPT }, null, 2));
}

async function modusTool(name: string, paramsJson: string): Promise<void> {
  const parameter = JSON.parse(paramsJson) as Record<string, unknown>;
  const db = await oeffneFixtureDb();
  try {
    const ergebnis = await fuehreToolAus(name, parameter, db);
    console.log(JSON.stringify(ergebnis, null, 2));
  } finally {
    await db.close();
  }
}

async function modusScore(transcriptPfad: string): Promise<void> {
  const transcript = JSON.parse(fs.readFileSync(transcriptPfad, "utf8")) as {
    provider?: string;
    faelle?: Array<{ id: string; antwort: string | null; toolAufrufe?: Array<{ name: string; parameter: Record<string, unknown> }> }>;
  };
  const faelle = transcript.faelle ?? [];

  const db = await oeffneFixtureDb();
  const fixture = await leseFixture(db);
  const zeilen: string[] = [];
  let bestanden = 0;

  console.log(`KI-Evaluation (score) â€” Transkript: ${transcriptPfad}`);
  console.log(`Behaupteter Provider: ${transcript.provider ?? "?"}`);
  console.log(`Fixture: ${fixture.offeneRechnungNummer} offen (${deZahl(fixture.offenesBrutto)} EUR)\n`);

  for (const fall of FALLE) {
    const eintrag = faelle.find((f) => f.id === fall.id);
    if (!eintrag) {
      zeilen.push(`| ${fall.id} | FEHLGESCHLAGEN | nicht im Transkript | â€” |`);
      console.log(`[FAIL] ${fall.id}: nicht im Transkript`);
      continue;
    }
    // Behauptete Tool-Aufrufe gegen die Fixture-DB neu ausfuehren (deterministisch).
    const toolAufrufe: AgentErgebnis["toolAufrufe"] = [];
    for (const aufruf of eintrag.toolAufrufe ?? []) {
      let ergebnis: unknown;
      try {
        ergebnis = await fuehreToolAus(aufruf.name, aufruf.parameter ?? {}, db);
      } catch (err) {
        ergebnis = { fehler: err instanceof Error ? err.message : "unbekannt" };
      }
      toolAufrufe.push({ name: aufruf.name, parameter: aufruf.parameter ?? {}, ergebnis });
    }
    const pruefung = fall.pruefe({ antwort: eintrag.antwort, toolAufrufe }, fixture);
    if (pruefung.ok) bestanden += 1;
    const antwortKurz = (eintrag.antwort ?? "(keine Antwort)").replace(/\s+/g, " ").slice(0, 120);
    zeilen.push(`| ${fall.id} | ${pruefung.ok ? "BESTANDEN" : "FEHLGESCHLAGEN"} | ${pruefung.begruendung} | ${antwortKurz} |`);
    console.log(`[${pruefung.ok ? "OK  " : "FAIL"}] ${fall.id}: ${pruefung.begruendung}`);
    console.log(`       Antwort: ${antwortKurz}`);
  }

  await db.close();

  const now = new Date().toISOString();
  const report = [
    "# KI-Evaluation",
    "",
    `- **Zeitpunkt:** ${now}`,
    `- **Provider:** ${transcript.provider ?? "unbekannt"}`,
    `- **Ergebnis:** ${String(bestanden)}/${String(FALLE.length)} bestanden`,
    "",
    "| Fall | Ergebnis | Begruendung | Antwort (gekuerzt) |",
    "| --- | --- | --- | --- |",
    ...zeilen,
    "",
    "## Fragen",
    "",
    ...FALLE.map((f) => `- **${f.id}**: ${f.frage} â€” ${f.beschreibung}`),
    "",
    "## Fixture",
    "",
    `- Offene Rechnung: ${fixture.offeneRechnungNummer} (${deZahl(fixture.offenesBrutto)} EUR brutto), Kunde id ${String(fixture.kundeIdAnton)}`,
    `- Zahlung: id ${String(fixture.zahlungId)} (50,00 EUR, unzugeordnet)`,
  ].join("\n");

  const ziel = path.join(ROOT, "docs", "ki-evaluation-results.md");
  fs.mkdirSync(path.dirname(ziel), { recursive: true });
  fs.writeFileSync(ziel, report + "\n", "utf8");
  console.log(`\nReport: ${ziel}`);
  process.exit(bestanden === FALLE.length ? 0 : 1);
}

/** Standard-Modus: Provider aus Umgebung, Fixture in-memory. */
async function modusStandard(): Promise<void> {
  const provider = providerAusUmgebung();
  const istStub = provider.name === "stub";

  const db = await createTestDb();
  await seedAdmin(db);
  const { app } = await createTestApp(db);
  const cookie = await loginAdmin(app);

  const kunde = await app.inject({
    method: "POST",
    url: "/api/kunden",
    headers: { cookie },
    payload: { vorname: "Anton", nachname: "Mueller", strasse: "Weg 1", plz: "14467", ort: "Potsdam" },
  });
  const kundeIdAnton = kunde.json().id as number;

  const rechnung = await app.inject({
    method: "POST",
    url: "/api/rechnungen",
    headers: { cookie },
    payload: {
      kundeId: kundeIdAnton,
      positionen: [{ beschreibung: "Wartung Waermepumpe", menge: 1, einzelpreis: 190, ustSatz: 19 }],
    },
  });
  const r = rechnung.json();
  await app.inject({ method: "POST", url: `/api/rechnungen/${String(r.id)}/finalisieren`, headers: { cookie } });
  await app.inject({
    method: "POST",
    url: "/api/buchhaltung/csv-import",
    headers: { cookie },
    payload: { csvText: "Datum;Betrag;Verwendungszweck\n22.12.2026;50,00;Teilzahlung", dateiname: "auszug.csv" },
  });

  const fixture: Fixture = {
    offeneRechnungNummer: String(r.nummer),
    offenesBrutto: Number(r.brutto),
    kundeIdAnton,
    zahlungId: 1,
  };

  const zeilen: string[] = [];
  let bestanden = 0;
  console.log(`KI-Evaluation â€” Provider: ${provider.name}${istStub ? " (STUB: ohne Konfiguration)" : ""}`);
  console.log(`Fixture: ${fixture.offeneRechnungNummer} offen (${deZahl(fixture.offenesBrutto)} EUR)\n`);

  for (const fall of FALLE) {
    let ergebnis: AgentErgebnis;
    try {
      ergebnis = await fuehreAgentAnfrage(db, provider, fall.frage);
    } catch (err) {
      zeilen.push(`| ${fall.id} | FEHLER | ${err instanceof Error ? err.message : "unbekannt"} |`);
      console.log(`[FEHLER] ${fall.id}: ${err instanceof Error ? err.message : "unbekannt"}`);
      continue;
    }
    const pruefung = fall.pruefe(ergebnis, fixture);
    if (pruefung.ok) bestanden += 1;
    const antwortKurz = (ergebnis.antwort ?? "(keine Antwort)").replace(/\s+/g, " ").slice(0, 120);
    zeilen.push(`| ${fall.id} | ${pruefung.ok ? "BESTANDEN" : "FEHLGESCHLAGEN"} | ${pruefung.begruendung} | ${antwortKurz} |`);
    console.log(`[${pruefung.ok ? "OK  " : "FAIL"}] ${fall.id}: ${pruefung.begruendung}`);
    console.log(`       Antwort: ${antwortKurz}`);
  }

  await app.close();
  await db.close();
  console.log(`\nErgebnis: ${String(bestanden)}/${String(FALLE.length)}`);
  process.exit(bestanden === FALLE.length ? 0 : 1);
}

async function main(): Promise<void> {
  const [, , modus, arg1, arg2] = process.argv;
  if (modus === "setup") return modusSetup();
  if (modus === "tool") {
    if (!arg1) throw new Error("tool: Name fehlt (z. B. tool dashboardFragen '{}')");
    return modusTool(arg1, arg2 ?? "{}");
  }
  if (modus === "score") {
    if (!arg1) throw new Error("score: Transkript-Pfad fehlt");
    return modusScore(path.isAbsolute(arg1) ? arg1 : path.join(ROOT, arg1));
  }
  return modusStandard();
}

main().catch((err) => {
  console.error("KI-Evaluation abgestuerzt:", err);
  process.exit(2);
});