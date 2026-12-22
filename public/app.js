/* HandwerksPro PWA — Vanilla-JS-Frontend (Hash-Routing, keine Build-Pipeline). */
const appRoot = document.getElementById("app");
let benutzer = null;

const esc = (wert) =>
  String(wert ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const money = (wert) => `${Number(wert ?? 0).toFixed(2).replace(".", ",")} €`;
const datum = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join(".") : "");

async function api(pfad, methode = "GET", body) {
  const init = { method: methode, credentials: "same-origin" };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(pfad, init);
  if (res.status === 401) {
    zeigeLogin();
    throw new Error("Nicht angemeldet");
  }
  if (!res.ok) {
    let meldung = `HTTP ${res.status}`;
    try {
      meldung = (await res.json()).fehler ?? meldung;
    } catch {
      /* bleibt Default */
    }
    throw new Error(meldung);
  }
  if (res.status === 204) return null;
  return res.json();
}

function meldungBox(text, fehler) {
  return `<div class="meldung ${fehler ? "fehler" : "ok"}">${esc(text)}</div>`;
}

function tabelle(spalten, zeilen, leerText) {
  if (!zeilen || zeilen.length === 0) return `<div class="leer">${esc(leerText)}</div>`;
  const kopf = spalten.map((s) => `<th class="${s.zahl ? "zahl" : ""}">${esc(s.titel)}</th>`).join("");
  const body = zeilen
    .map((zeile) => {
      const zellen = spalten
        .map((s) => {
          const wert = typeof s.wert === "function" ? s.wert(zeile) : zeile[s.feld];
          return `<td class="${s.zahl ? "zahl" : ""}">${wert ?? ""}</td>`;
        })
        .join("");
      return `<tr>${zellen}</tr>`;
    })
    .join("");
  return `<table class="tabelle"><thead><tr>${kopf}</tr></thead><tbody>${body}</tbody></table>`;
}

function ampel(farbe) {
  const f = String(farbe ?? "").toLowerCase();
  const klasse = f === "gruen" ? "gruen" : f === "gelb" ? "gelb" : "rot";
  return `<span class="ampel ${klasse}" title="${esc(farbe)}"></span>${esc(farbe)}`;
}

// ---------------------------------------------------------------- Login
function zeigeLogin(fehler) {
  appRoot.innerHTML = `
    <div class="login-wrap">
      <h1>HandwerksPro</h1>
      ${fehler ? meldungBox(fehler, true) : ""}
      <form id="login-form">
        <label>Name <input name="name" autocomplete="username" required /></label>
        <label>Passwort <input name="passwort" type="password" autocomplete="current-password" required /></label>
        <button type="submit">Anmelden</button>
      </form>
    </div>`;
  document.getElementById("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      benutzer = await api("/api/auth/login", "POST", {
        name: String(form.get("name") ?? ""),
        passwort: String(form.get("passwort") ?? ""),
      });
      benutzer = benutzer.benutzer ?? benutzer;
      zeigeApp();
    } catch (err) {
      zeigeLogin(err.message);
    }
  });
}

// ---------------------------------------------------------------- App-Geruest
const NAV = [
  ["#dashboard", "Dashboard"],
  ["#kunden", "Kunden"],
  ["#termine", "Termine"],
  ["#rechnungen", "Rechnungen"],
  ["#buchhaltung", "Buchhaltung"],
  ["#mahnwesen", "Mahnwesen"],
  ["#ki", "KI"],
  ["#email", "E-Mail"],
  ["#einstellungen", "Einstellungen"],
];

function zeigeApp() {
  appRoot.innerHTML = `
    <header class="kopf">
      <h1>HandwerksPro</h1>
      <span class="benutzer">${esc(benutzer?.name)} (${esc(benutzer?.rolle)})</span>
      <button class="sekundaer" id="logout">Abmelden</button>
    </header>
    <nav class="tabs">${NAV.map(([hash, titel]) => `<a href="${hash}">${esc(titel)}</a>`).join("")}</nav>
    <main id="inhalt"></main>`;
  document.getElementById("logout").addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", "POST");
    } catch {
      /* Sitzung kann schon weg sein */
    }
    benutzer = null;
    zeigeLogin();
  });
  window.addEventListener("hashchange", render);
  render();
}

async function render() {
  const hash = location.hash || "#dashboard";
  document.querySelectorAll("nav.tabs a").forEach((a) => a.classList.toggle("aktiv", a.getAttribute("href") === hash));
  const inhalt = document.getElementById("inhalt");
  inhalt.innerHTML = `<div class="leer">Lade …</div>`;
  try {
    if (hash === "#dashboard") await ansichtDashboard(inhalt);
    else if (hash === "#kunden") await ansichtKunden(inhalt);
    else if (hash === "#termine") await ansichtTermine(inhalt);
    else if (hash === "#rechnungen") await ansichtRechnungen(inhalt);
    else if (hash === "#buchhaltung") await ansichtBuchhaltung(inhalt);
    else if (hash === "#mahnwesen") await ansichtMahnwesen(inhalt);
    else if (hash === "#ki") await ansichtKi(inhalt);
    else if (hash === "#email") await ansichtEmail(inhalt);
    else if (hash === "#einstellungen") await ansichtEinstellungen(inhalt);
    else inhalt.innerHTML = meldungBox(`Unbekannte Ansicht: ${hash}`, true);
  } catch (err) {
    inhalt.innerHTML = meldungBox(err.message, true);
  }
}

function istAdmin() {
  return benutzer?.rolle === "ADMIN";
}

// ---------------------------------------------------------------- Dashboard
async function ansichtDashboard(inhalt) {
  const dash = await api("/api/dashboard");
  const kpis = dash.kpis ?? {};
  inhalt.innerHTML = `
    <div class="karten">
      <div class="karte"><div class="titel">Umsatz Monat</div><div class="wert">${esc(money(kpis.umsatzMonat))}</div></div>
      <div class="karte"><div class="titel">Umsatz Jahr</div><div class="wert">${esc(money(kpis.umsatzJahr))}</div></div>
      <div class="karte"><div class="titel">Zahlungseingänge Monat</div><div class="wert">${esc(money(kpis.zahlungseingaengeMonat))}</div></div>
      <div class="karte"><div class="titel">Offene Rechnungen</div><div class="wert">${esc(kpis.offeneRechnungen?.anzahl ?? 0)}</div><div>${esc(money(kpis.offeneRechnungen?.summe))}</div></div>
      <div class="karte"><div class="titel">Überfällig</div><div class="wert">${esc(kpis.ueberfaellig?.anzahl ?? 0)}</div><div>${esc(money(kpis.ueberfaellig?.summe))} — älteste ${esc(kpis.ueberfaellig?.aeltesteTage ?? 0)} Tage</div></div>
    </div>
    <section class="block"><h2>Überfällige Rechnungen</h2>${tabelle(
      [
        { titel: "Nummer", feld: "nummer" },
        { titel: "Kunde", feld: "kunde" },
        { titel: "Fällig", wert: (z) => esc(datum(z.faellig)) },
        { titel: "Tage", feld: "tageUeberfaellig", zahl: true },
        { titel: "Offen", wert: (z) => esc(money(z.offen)), zahl: true },
      ],
      dash.ueberfaellig,
      "Nichts überfällig."
    )}</section>
    <section class="block"><h2>Bald fällig</h2>${tabelle(
      [
        { titel: "Nummer", feld: "nummer" },
        { titel: "Kunde", feld: "kunde" },
        { titel: "Fällig", wert: (z) => esc(datum(z.faellig)) },
        { titel: "Tage", feld: "tageBisFaellig", zahl: true },
        { titel: "Offen", wert: (z) => esc(money(z.offen)), zahl: true },
      ],
      dash.faelligBald,
      "Nichts fällig in 14 Tagen."
    )}</section>
    <section class="block"><h2>Offene Buchungen (nicht zugeordnet)</h2>${tabelle(
      [
        { titel: "Datum", wert: (z) => esc(datum(z.buchungsdatum)) },
        { titel: "Empfänger", feld: "empfaenger" },
        { titel: "Zweck", feld: "zweck" },
        { titel: "Betrag", wert: (z) => esc(money(z.betrag)), zahl: true },
      ],
      dash.offeneBuchungen,
      "Alle Zahlungen zugeordnet."
    )}</section>
    <section class="block"><h2>Kunden-Salden</h2>${tabelle(
      [
        { titel: "Kunde", feld: "name" },
        { titel: "Offen", wert: (z) => esc(money(z.offenerBetrag)), zahl: true },
        { titel: "Bezahlt", wert: (z) => esc(money(z.bezahlterBetrag)), zahl: true },
      ],
      dash.kundenSalden,
      "Keine Salden."
    )}</section>`;
}

// ---------------------------------------------------------------- Kunden
async function ansichtKunden(inhalt) {
  const kunden = await api("/api/kunden");
  inhalt.innerHTML = `
    <section class="block"><h2>Kunden anlegen</h2>
      <form class="formular" id="kunde-form">
        <label>Vorname <input name="vorname" /></label>
        <label>Nachname <input name="nachname" required /></label>
        <label>Straße <input name="strasse" /></label>
        <label>PLZ <input name="plz" /></label>
        <label>Ort <input name="ort" /></label>
        <label>Telefon <input name="telefon" /></label>
        <label>E-Mail <input name="email" type="email" /></label>
        <button ${istAdmin() ? "" : "disabled"}>Anlegen</button>
      </form>
    </section>
    <section class="block"><h2>Kundenliste</h2>${tabelle(
      [
        { titel: "Name", wert: (k) => esc(`${k.vorname ?? ""} ${k.nachname ?? ""}`) },
        { titel: "Straße", feld: "strasse" },
        { titel: "PLZ", feld: "plz" },
        { titel: "Ort", feld: "ort" },
        { titel: "Telefon", feld: "telefon" },
        { titel: "E-Mail", feld: "email" },
      ],
      kunden,
      "Noch keine Kunden."
    )}</section>`;
  document.getElementById("kunde-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const payload = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v ?? "").trim()]));
    try {
      await api("/api/kunden", "POST", payload);
      await render();
    } catch (err) {
      inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
    }
  });
}

// ---------------------------------------------------------------- Termine
async function ansichtTermine(inhalt) {
  const heute = new Date();
  const vonIso = new Date(heute.getFullYear(), heute.getMonth(), 1).toISOString().slice(0, 10);
  const bisIso = new Date(heute.getFullYear(), heute.getMonth() + 1, 0).toISOString().slice(0, 10);
  const kunden = await api("/api/kunden");
  let termine = [];
  try {
    termine = await api(`/api/termine?von=${vonIso}&bis=${bisIso}`);
  } catch (err) {
    inhalt.innerHTML = meldungBox(err.message, true);
    return;
  }
  inhalt.innerHTML = `
    <section class="block"><h2>Termin anlegen</h2>
      <form class="formular" id="termin-form">
        <label>Kunde <select name="kundeId" required>${kunden
          .map((k) => `<option value="${k.id}">${esc(`${k.vorname ?? ""} ${k.nachname ?? ""}`)}</option>`)
          .join("")}</select></label>
        <label>Titel <input name="titel" required /></label>
        <label>Beginn <input name="beginn" type="datetime-local" required /></label>
        <label>Ende <input name="ende" type="datetime-local" required /></label>
        <button ${istAdmin() ? "" : "disabled"}>Anlegen</button>
      </form>
    </section>
    <section class="block"><h2>Termine (${esc(vonIso)} – ${esc(bisIso)})</h2>${tabelle(
      [
        { titel: "Ampel", wert: (t) => ampel(t.farbe) },
        { titel: "Beginn", wert: (t) => esc(String(t.beginn).replace("T", " ").slice(0, 16)) },
        { titel: "Ende", wert: (t) => esc(String(t.ende).replace("T", " ").slice(0, 16)) },
        { titel: "Titel", feld: "titel" },
        { titel: "Kunde", wert: (t) => esc(`${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`) },
        { titel: "Status", feld: "status" },
      ],
      termine,
      "Keine Termine im Zeitraum."
    )}</section>`;
  document.getElementById("termin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      await api("/api/termine", "POST", {
        kundeId: Number(form.get("kundeId")),
        titel: String(form.get("titel")),
        beginn: String(form.get("beginn")),
        ende: String(form.get("ende")),
      });
      await render();
    } catch (err) {
      inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
    }
  });
}

// ---------------------------------------------------------------- Rechnungen
async function ansichtRechnungen(inhalt) {
  const [rechnungen, kunden] = await Promise.all([api("/api/rechnungen"), api("/api/kunden")]);
  inhalt.innerHTML = `
    <section class="block"><h2>Rechnung (Entwurf) anlegen</h2>
      <form id="rechnung-form">
        <label>Kunde <select name="kundeId" required>${kunden
          .map((k) => `<option value="${k.id}">${esc(`${k.vorname ?? ""} ${k.nachname ?? ""}`)}</option>`)
          .join("")}</select></label>
        <div id="positionen">
          <div class="positionen-zeile">
            <input name="beschreibung" placeholder="Leistung" required />
            <input name="menge" type="number" step="0.01" min="0.01" value="1" required />
            <input name="einzelpreis" type="number" step="0.01" min="0.01" value="100" required />
            <input name="ustSatz" type="number" step="1" min="0" max="30" value="19" required />
            <span></span>
          </div>
        </div>
        <button type="button" id="position-hinzufuegen" class="sekundaer">Position hinzufügen</button>
        <button ${istAdmin() ? "" : "disabled"}>Entwurf anlegen</button>
      </form>
    </section>
    <section class="block"><h2>Rechnungen</h2>${tabelle(
      [
        { titel: "Nummer", feld: "nummer" },
        { titel: "Kunde", wert: (r) => esc(`${r.kunde_vorname ?? ""} ${r.kunde_nachname ?? ""}`) },
        { titel: "Datum", wert: (r) => esc(datum(r.datum)) },
        { titel: "Brutto", wert: (r) => esc(money(r.brutto)), zahl: true },
        { titel: "Status", wert: (r) => `<span class="status ${esc(r.status)}">${esc(r.status)}</span>` },
        { titel: "Zahlung", feld: "zahlungsstatus" },
        { titel: "Aktionen", wert: (r) => rechnungAktionen(r) },
      ],
      rechnungen,
      "Noch keine Rechnungen."
    )}</section>`;

  document.getElementById("position-hinzufuegen").addEventListener("click", () => {
    const zeile = document.createElement("div");
    zeile.className = "positionen-zeile";
    zeile.innerHTML = `
      <input name="beschreibung" placeholder="Leistung" required />
      <input name="menge" type="number" step="0.01" min="0.01" value="1" required />
      <input name="einzelpreis" type="number" step="0.01" min="0.01" value="100" required />
      <input name="ustSatz" type="number" step="1" min="0" max="30" value="19" required />
      <button type="button" class="sekundaer" data-entferne>×</button>`;
    document.getElementById("positionen").appendChild(zeile);
  });
  document.getElementById("positionen").addEventListener("click", (event) => {
    const knopf = event.target.closest("[data-entferne]");
    if (knopf) knopf.closest(".positionen-zeile").remove();
  });
  document.getElementById("rechnung-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const positionen = [...document.querySelectorAll("#positionen .positionen-zeile")].map((zeile) => ({
      beschreibung: String(zeile.querySelector('[name="beschreibung"]').value),
      menge: Number(zeile.querySelector('[name="menge"]').value),
      einzelpreis: Number(zeile.querySelector('[name="einzelpreis"]').value),
      ustSatz: Number(zeile.querySelector('[name="ustSatz"]').value),
    }));
    try {
      await api("/api/rechnungen", "POST", { kundeId: Number(form.get("kundeId")), positionen });
      await render();
    } catch (err) {
      inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
    }
  });

  document.querySelectorAll("[data-finalisiere]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      try {
        await api(`/api/rechnungen/${knopf.dataset.finalisiere}/finalisieren`, "POST");
        await render();
      } catch (err) {
        inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
      }
    }),
  );
}

function rechnungAktionen(r) {
  const teile = [];
  teile.push(`<a class="knopf sekundaer" href="/api/druck/rechnung/${r.id}/pdf" target="_blank" rel="noopener">PDF</a>`);
  if (r.nummer) teile.push(`<a class="knopf sekundaer" href="/api/export/zugferd/${r.id}" target="_blank" rel="noopener">ZUGFeRD</a>`);
  if (r.status === "ENTWURF" && istAdmin()) {
    teile.push(`<button data-finalisiere="${r.id}">Finalisieren</button>`);
  }
  return teile.join(" ");
}

// ---------------------------------------------------------------- Buchhaltung
async function ansichtBuchhaltung(inhalt) {
  const [zuordnungen, zahlungen] = await Promise.all([api("/api/buchhaltung/zuordnungen"), api("/api/buchhaltung/zahlungen")]);
  inhalt.innerHTML = `
    <section class="block"><h2>Kontoauszug-CSV importieren</h2>
      <input type="file" id="csv-datei" accept=".csv,.txt,text/csv" />
      <button ${istAdmin() ? "" : "disabled"} id="csv-import">Importieren</button>
      <div id="csv-ergebnis"></div>
    </section>
    <section class="block"><h2>Zuordnungen</h2>${tabelle(
      [
        { titel: "ID", feld: "id" },
        { titel: "Rechnung", feld: "rechnung_nummer" },
        { titel: "Betrag", wert: (z) => esc(money(z.betrag)), zahl: true },
        { titel: "Art", feld: "art" },
        { titel: "Zahlung", wert: (z) => esc(`${datum(z.buchungsdatum)} ${z.empfaenger ?? ""} ${z.zweck ?? ""}`) },
        { titel: "Bestätigt", wert: (z) => (z.bestaetigt === 1 ? "ja" : "nein") },
        { titel: "Aktion", wert: (z) => (z.bestaetigt === 1 ? "" : `<button data-bestaetige="${z.id}">Bestätigen</button>`) },
      ],
      zuordnungen,
      "Keine Zuordnungen."
    )}</section>
    <section class="block"><h2>Zahlungen</h2>${tabelle(
      [
        { titel: "Datum", wert: (z) => esc(datum(z.buchungsdatum)) },
        { titel: "Empfänger", feld: "empfaenger" },
        { titel: "Zweck", feld: "zweck" },
        { titel: "Betrag", wert: (z) => esc(money(z.betrag)), zahl: true },
      ],
      zahlungen,
      "Noch keine Zahlungen."
    )}</section>`;

  document.getElementById("csv-import").addEventListener("click", async () => {
    const datei = document.getElementById("csv-datei").files[0];
    if (!datei) {
      document.getElementById("csv-ergebnis").innerHTML = meldungBox("Bitte CSV-Datei wählen.", true);
      return;
    }
    const text = await datei.text();
    try {
      const ergebnis = await api("/api/buchhaltung/csv-import", "POST", { csvText: text });
      document.getElementById("csv-ergebnis").innerHTML = meldungBox(
        `Import: ${ergebnis.importierte ?? 0} Zeilen, ${ergebnis.zuordnungen ?? 0} Zuordnungen/Vorschläge.`,
        false,
      );
      await render();
    } catch (err) {
      document.getElementById("csv-ergebnis").innerHTML = meldungBox(err.message, true);
    }
  });

  document.querySelectorAll("[data-bestaetige]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      try {
        await api(`/api/buchhaltung/zuordnungen/${knopf.dataset.bestaetige}/bestaetigen`, "PUT");
        await render();
      } catch (err) {
        inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
      }
    }),
  );
}

// ---------------------------------------------------------------- Mahnwesen
async function ansichtMahnwesen(inhalt) {
  const [vorschlaege, mahnwesen, auftraege] = await Promise.all([
    api("/api/mahnwesen/vorschlaege"),
    api("/api/mahnwesen"),
    api("/api/mahnwesen/druckauftraege"),
  ]);
  inhalt.innerHTML = `
    <section class="block"><h2>Mahnkandidaten</h2>${tabelle(
      [
        { titel: "Rechnung", feld: "nummer" },
        { titel: "Kunde", feld: "kunde" },
        { titel: "Tage überfällig", feld: "tageUeberfaellig", zahl: true },
        { titel: "Brutto", wert: (k) => esc(money(k.brutto)), zahl: true },
        { titel: "Aktion", wert: (k) => `<button data-vorschlag="${k.rechnungId}">Vorschlag anlegen</button>` },
      ],
      vorschlaege.kandidaten,
      "Keine mahnfaelligen Rechnungen."
    )}</section>
    <section class="block"><h2>Mahnungen</h2>${tabelle(
      [
        { titel: "ID", feld: "id" },
        { titel: "Rechnung", feld: "nummer" },
        { titel: "Kunde", feld: "kunde_name" },
        { titel: "Stufe", feld: "stufe" },
        { titel: "Status", feld: "status" },
        { titel: "Frist", wert: (m) => esc(datum(m.frist_ab)) },
        { titel: "Aktionen", wert: (m) => mahnAktionen(m) },
      ],
      mahnwesen.mahnungen,
      "Keine Mahnungen."
    )}</section>
    <section class="block"><h2>Druckwarteschlange <button id="arbeiten" class="sekundaer">Abarbeiten</button></h2>
      <div id="arbeit-ergebnis"></div>${tabelle(
        [
          { titel: "ID", feld: "id" },
          { titel: "Mahnung", feld: "mahnung_id" },
          { titel: "Status", feld: "status" },
          { titel: "Versuche", feld: "versuche" },
          { titel: "Gedruckt", wert: (a) => esc(a.gedruckt_am ? datum(a.gedruckt_am) : "—") },
        ],
        auftraege.auftraege,
        "Warteschlange leer."
      )}</section>`;

  document.querySelectorAll("[data-vorschlag]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      try {
        await api(`/api/mahnwesen/vorschlaege/${knopf.dataset.vorschlag}`, "POST");
        await render();
      } catch (err) {
        inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
      }
    }),
  );
  document.querySelectorAll("[data-mahn-bestaetige]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      try {
        await api(`/api/mahnwesen/${knopf.dataset.mahnBestaetige}/bestaetigen`, "POST");
        await render();
      } catch (err) {
        inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
      }
    }),
  );
  document.querySelectorAll("[data-druckauftrag]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      try {
        await api(`/api/mahnwesen/${knopf.dataset.druckauftrag}/druckauftrag`, "POST");
        await render();
      } catch (err) {
        inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
      }
    }),
  );
  document.getElementById("arbeiten").addEventListener("click", async () => {
    try {
      const ergebnis = await api("/api/druck/arbeiten", "POST");
      document.getElementById("arbeit-ergebnis").innerHTML = meldungBox(
        `Verarbeitet: ${ergebnis.verarbeitet}, Fehler: ${ergebnis.fehler}.`,
        ergebnis.fehler > 0,
      );
      await render();
    } catch (err) {
      document.getElementById("arbeit-ergebnis").innerHTML = meldungBox(err.message, true);
    }
  });
}

function mahnAktionen(m) {
  const teile = [];
  if (m.status === "VORGESCHLAGEN" && istAdmin()) {
    teile.push(`<button data-mahn-bestaetige="${m.id}">Bestätigen</button>`);
  }
  if (m.status === "BESTAETIGT" && istAdmin()) {
    teile.push(`<button data-druckauftrag="${m.id}">Druckauftrag</button>`);
    teile.push(`<a class="knopf sekundaer" href="/api/druck/mahnung/${m.id}/pdf" target="_blank" rel="noopener">PDF</a>`);
  }
  return teile.join(" ");
}

// ---------------------------------------------------------------- KI-Assistent
async function ansichtKi(inhalt) {
  const info = await api("/api/ki/tools");
  inhalt.innerHTML = `
    <section class="block"><h2>KI-Assistent</h2>
      <div class="leer">Aktiver Provider: ${esc(info.provider)} — Kernel-Tools: ${info.tools.map((t) => esc(t.name)).join(", ")}</div>
      <form id="ki-form" class="formular">
        <label style="flex:1">Frage <textarea name="frage" rows="3" required></textarea></label>
        <button ${istAdmin() ? "" : "disabled"}>Fragen</button>
      </form>
      <div id="ki-antwort"></div>
    </section>`;
  document.getElementById("ki-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const frage = String(new FormData(event.target).get("frage") ?? "");
    try {
      const ergebnis = await api("/api/ki/anfrage", "POST", { frage });
      const tools = (ergebnis.toolAufrufe ?? [])
        .map((t) => `<li>${esc(t.name)}: ${esc(JSON.stringify(t.ergebnis).slice(0, 300))}</li>`)
        .join("");
      document.getElementById("ki-antwort").innerHTML =
        `<div class="meldung ok">${esc(ergebnis.antwort ?? "(keine Antwort)")}</div>${tools ? `<ul>${tools}</ul>` : ""}`;
    } catch (err) {
      document.getElementById("ki-antwort").innerHTML = meldungBox(err.message, true);
    }
  });
}

// ---------------------------------------------------------------- E-Mail
async function ansichtEmail(inhalt) {
  const [mails, sendungen] = await Promise.all([api("/api/email"), api("/api/email/sendungen")]);
  inhalt.innerHTML = `
    <section class="block"><h2>E-Mail-Assistent <button id="sync" class="sekundaer">Synchronisieren</button></h2>
      <div id="sync-ergebnis"></div>
      <div id="mail-liste">${tabelle(
        [
          { titel: "Datum", wert: (m) => esc(datum(m.empfangen_am)) },
          { titel: "Von", feld: "von" },
          { titel: "Betreff", feld: "betreff" },
          { titel: "Klassifikation", feld: "klassifikation" },
          { titel: "Routung", feld: "routung" },
        ],
        mails,
        "Noch keine Mails."
      )}</div>
    </section>
    <section class="block"><h2>Sendungen</h2><div id="sendungen-liste">${tabelle(
      [
        { titel: "ID", feld: "id" },
        { titel: "An", feld: "an" },
        { titel: "Betreff", feld: "betreff" },
        { titel: "Status", feld: "status" },
        { titel: "Versuche", feld: "versuche" },
        { titel: "Aktion", wert: (s) => (s.status === "GESENDET" ? "" : `<button data-sende="${s.id}">Senden</button>`) },
      ],
      sendungen,
      "Keine Sendungen."
    )}</div></section>`;
  const mailSpalten = [
    { titel: "Datum", wert: (m) => esc(datum(m.empfangen_am)) },
    { titel: "Von", feld: "von" },
    { titel: "Betreff", feld: "betreff" },
    { titel: "Klassifikation", feld: "klassifikation" },
    { titel: "Routung", feld: "routung" },
  ];
  const sendungSpalten = [
    { titel: "ID", feld: "id" },
    { titel: "An", feld: "an" },
    { titel: "Betreff", feld: "betreff" },
    { titel: "Status", feld: "status" },
    { titel: "Versuche", feld: "versuche" },
    { titel: "Aktion", wert: (s) => (s.status === "GESENDET" ? "" : `<button data-sende="${s.id}">Senden</button>`) },
  ];
  async function aktualisiereListen() {
    const [frischeMails, frischeSendungen] = await Promise.all([api("/api/email"), api("/api/email/sendungen")]);
    const mailBox = document.getElementById("mail-liste");
    const sendungBox = document.getElementById("sendungen-liste");
    if (mailBox) mailBox.innerHTML = tabelle(mailSpalten, frischeMails, "Noch keine Mails.");
    if (sendungBox) sendungBox.innerHTML = tabelle(sendungSpalten, frischeSendungen, "Keine Sendungen.");
    if (sendungBox) bindSendeknoepfe();
  }
  function bindSendeknoepfe() {
    document.querySelectorAll("[data-sende]").forEach((knopf) =>
      knopf.addEventListener("click", async () => {
        try {
          await api(`/api/email/sendungen/${knopf.dataset.sende}/senden`, "POST");
          await aktualisiereListen();
        } catch (err) {
          inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
        }
      }),
    );
  }
  bindSendeknoepfe();
  document.getElementById("sync").addEventListener("click", async () => {
    try {
      const ergebnis = await api("/api/email/synchronisieren", "POST");
      document.getElementById("sync-ergebnis").innerHTML = meldungBox(
        `Neu: ${ergebnis.neu}, Zahlungen: ${ergebnis.zahlungen}, Steuer-Entwuerfe: ${ergebnis.steuerEntwuerfe} (Quelle: ${esc(ergebnis.quelle)}).`,
        false,
      );
      await aktualisiereListen();
    } catch (err) {
      document.getElementById("sync-ergebnis").innerHTML = meldungBox(err.message, true);
    }
  });
}

// ---------------------------------------------------------------- Einstellungen
async function ansichtEinstellungen(inhalt) {
  const firma = await api("/api/einstellungen/firma");
  inhalt.innerHTML = `
    <section class="block"><h2>Firmendaten</h2>
      <form class="formular" id="firma-form">
        <label>Name <input name="name" value="${esc(firma.name)}" /></label>
        <label>Straße <input name="strasse" value="${esc(firma.strasse)}" /></label>
        <label>PLZ <input name="plz" value="${esc(firma.plz)}" /></label>
        <label>Ort <input name="ort" value="${esc(firma.ort)}" /></label>
        <label>Telefon <input name="telefon" value="${esc(firma.telefon)}" /></label>
        <label>E-Mail <input name="email" value="${esc(firma.email)}" /></label>
        <label>Steuer-Nr. <input name="steuer_nr" value="${esc(firma.steuer_nr)}" /></label>
        <label>USt-IdNr. <input name="ust_id" value="${esc(firma.ust_id)}" /></label>
        <label>Bank <input name="bank" value="${esc(firma.bank)}" /></label>
        <button ${istAdmin() ? "" : "disabled"}>Speichern</button>
      </form>
    </section>`;
  document.getElementById("firma-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const payload = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v ?? "").trim()]));
    try {
      await api("/api/einstellungen/firma", "PUT", payload);
      inhalt.insertAdjacentHTML("afterbegin", meldungBox("Firmendaten gespeichert.", false));
    } catch (err) {
      inhalt.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
    }
  });
}

// ---------------------------------------------------------------- Start
(async function start() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  try {
    benutzer = await api("/api/auth/me");
  } catch {
    benutzer = null;
  }
  if (!benutzer) zeigeLogin();
  else zeigeApp();
})();