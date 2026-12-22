/* HandwerksPro PWA â€” Vanilla-JS-Frontend (Hash-Routing, keine Build-Pipeline). */
const appRoot = document.getElementById("app");
let benutzer = null;

const esc = (wert) =>
  String(wert ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const money = (wert) => `${Number(wert ?? 0).toFixed(2).replace(".", ",")} â‚¬`;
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
// Navigation in Gruppen (Sidebar); Reihenfolge = Arbeitsablauf.
const NAV_GRUPPEN = [
  ["Ãœbersicht", [["#dashboard", "Dashboard"]]],
  ["Planung", [["#termine", "Kalender"], ["#email", "E-Mail"]]],
  ["Stammdaten", [["#kunden", "Kunden"]]],
  ["Finanzen", [["#rechnungen", "Rechnungen"], ["#buchhaltung", "Buchhaltung"], ["#mahnwesen", "Mahnwesen"]]],
  ["Werkzeug", [["#ki", "KI-Assistent"], ["#einstellungen", "Einstellungen"]]],
];
const NAV_TITEL = Object.fromEntries(NAV_GRUPPEN.flatMap(([, links]) => links));

// ---------------------------------------------------------------- Theme
function setzeTheme(wert) {
  const theme = wert === "dark" ? "dark" : "light";
  try {
    localStorage.setItem("hp-theme", theme);
  } catch {
    /* Storage kann blockiert sein */
  }
  document.documentElement.dataset.theme = theme;
  const knopf = document.getElementById("theme-umschalter");
  if (knopf) knopf.textContent = theme === "dark" ? "â˜€ Hell" : "â˜¾ Dunkel";
}

function themeStartwert() {
  try {
    const gespeichert = localStorage.getItem("hp-theme");
    if (gespeichert === "dark" || gespeichert === "light") return gespeichert;
  } catch {
    /* Storage blockiert */
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
}

function zeigeApp() {
  setzeTheme(themeStartwert());
  appRoot.innerHTML = `
    <div class="shell">
      <aside class="sidebar" id="sidebar">
        <div class="sidebar-marke"><span class="marke-punkt"></span>HandwerksPro</div>
        <nav class="side-nav" aria-label="Hauptnavigation">
          ${NAV_GRUPPEN.map(
            ([gruppe, links]) => `
          <div class="nav-gruppe">
            <div class="nav-gruppe-titel">${esc(gruppe)}</div>
            ${links.map(([hash, titel]) => `<a href="${hash}">${esc(titel)}</a>`).join("")}
          </div>`,
          ).join("")}
        </nav>
        <div class="sidebar-fuss">
          <div class="benutzer-zeile"><span class="benutzer-punkt"></span><span class="benutzer-name">${esc(benutzer?.name)}</span><small>${esc(benutzer?.rolle ?? "")}</small></div>
        </div>
      </aside>
      <div class="backdrop" id="backdrop" hidden></div>
      <div class="app-bereich">
        <header class="kopf">
          <button class="sekundaer menue-knopf" id="menue" aria-label="Navigation Ã¶ffnen">â˜°</button>
          <h1 id="kopf-titel">HandwerksPro</h1>
          <span class="benutzer">${esc(benutzer?.name)} (${esc(benutzer?.rolle)})</span>
          <button class="sekundaer" id="theme-umschalter">â˜¾ Dunkel</button>
          <button class="sekundaer" id="logout">Abmelden</button>
        </header>
        <main id="inhalt"></main>
      </div>
    </div>`;
  // Schalter-Beschriftung nach dem Rendern synchronisieren (Theme kann vorab aktiv sein).
  setzeTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  document.getElementById("logout").addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", "POST");
    } catch {
      /* Sitzung kann schon weg sein */
    }
    benutzer = null;
    zeigeLogin();
  });
  document.getElementById("theme-umschalter").addEventListener("click", () => {
    setzeTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("backdrop");
  const menueOffen = (offen) => {
    sidebar.classList.toggle("offen", offen);
    backdrop.hidden = !offen;
  };
  document.getElementById("menue").addEventListener("click", () => menueOffen(!sidebar.classList.contains("offen")));
  backdrop.addEventListener("click", () => menueOffen(false));
  sidebar.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => menueOffen(false)));
  window.addEventListener("hashchange", render);
  render();
}

function skeletonHtml() {
  return `<div class="skeleton" aria-hidden="true"><span></span><span></span><span></span><span></span></div>`;
}

async function render() {
  const hash = location.hash || "#dashboard";
  document.querySelectorAll(".side-nav a").forEach((a) => a.classList.toggle("aktiv", a.getAttribute("href") === hash));
  const kopf = document.getElementById("kopf-titel");
  if (kopf) kopf.textContent = NAV_TITEL[hash] ?? "HandwerksPro";
  const inhalt = document.getElementById("inhalt");
  inhalt.innerHTML = skeletonHtml();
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
  inhalt.classList.remove("ein");
  void inhalt.offsetWidth;
  inhalt.classList.add("ein");
}

function istAdmin() {
  return benutzer?.rolle === "ADMIN";
}

// ---------------------------------------------------------------- Dashboard
async function ansichtDashboard(inhalt) {
  const dash = await api("/api/dashboard");
  const kpis = dash.kpis ?? {};
  const heuteIso = tagSchluessel(new Date());
  const morgenIso = tagSchluessel(new Date(Date.now() + 86400000));
  let heuteTermine = [];
  try {
    heuteTermine = await api(`/api/termine?von=${heuteIso}&bis=${morgenIso}`);
  } catch {
    heuteTermine = [];
  }
  inhalt.innerHTML = `
    <section class="block heute-block">
      <h2>Heute</h2>
      ${
        heuteTermine.length
          ? heuteTermine
              .map(
                (t) =>
                  `<a class="heute-zeile" href="#termine"><span class="heute-zeit">${ampel(t.farbe)} ${esc(String(t.beginn).slice(11, 16))}</span><span class="heute-titel">${esc(t.titel)}</span><span class="heute-kunde">${esc(`${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`)}</span></a>`,
              )
              .join("")
          : `<div class="leer">Keine Termine heute.</div>`
      }
    </section>
    <div class="karten">
      <div class="karte"><div class="titel">Umsatz Monat</div><div class="wert">${esc(money(kpis.umsatzMonat))}</div></div>
      <div class="karte"><div class="titel">Umsatz Jahr</div><div class="wert">${esc(money(kpis.umsatzJahr))}</div></div>
      <div class="karte"><div class="titel">ZahlungseingÃ¤nge Monat</div><div class="wert">${esc(money(kpis.zahlungseingaengeMonat))}</div></div>
      <div class="karte"><div class="titel">Offene Rechnungen</div><div class="wert">${esc(kpis.offeneRechnungen?.anzahl ?? 0)}</div><div>${esc(money(kpis.offeneRechnungen?.summe))}</div></div>
      <div class="karte"><div class="titel">ÃœberfÃ¤llig</div><div class="wert">${esc(kpis.ueberfaellig?.anzahl ?? 0)}</div><div>${esc(money(kpis.ueberfaellig?.summe))} â€” Ã¤lteste ${esc(kpis.ueberfaellig?.aeltesteTage ?? 0)} Tage</div></div>
    </div>
    <section class="block"><h2>ÃœberfÃ¤llige Rechnungen</h2>${tabelle(
      [
        { titel: "Nummer", feld: "nummer" },
        { titel: "Kunde", feld: "kunde" },
        { titel: "FÃ¤llig", wert: (z) => esc(datum(z.faellig)) },
        { titel: "Tage", feld: "tageUeberfaellig", zahl: true },
        { titel: "Offen", wert: (z) => esc(money(z.offen)), zahl: true },
      ],
      dash.ueberfaellig,
      "Nichts Ã¼berfÃ¤llig."
    )}</section>
    <section class="block"><h2>Bald fÃ¤llig</h2>${tabelle(
      [
        { titel: "Nummer", feld: "nummer" },
        { titel: "Kunde", feld: "kunde" },
        { titel: "FÃ¤llig", wert: (z) => esc(datum(z.faellig)) },
        { titel: "Tage", feld: "tageBisFaellig", zahl: true },
        { titel: "Offen", wert: (z) => esc(money(z.offen)), zahl: true },
      ],
      dash.faelligBald,
      "Nichts fÃ¤llig in 14 Tagen."
    )}</section>
    <section class="block"><h2>Offene Buchungen (nicht zugeordnet)</h2>${tabelle(
      [
        { titel: "Datum", wert: (z) => esc(datum(z.buchungsdatum)) },
        { titel: "EmpfÃ¤nger", feld: "empfaenger" },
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
// Links: anlegen UND suchen (Livesuche auf der rechten Seite).
// Rechts: Zeilen (Nachname/Vorname/StraÃŸe); Klick klappt die Vollansicht auf.
let kundenAlle = [];
let kundenOffen = 0;
const kundenVorgaengeCache = {};

function kundenSuchbegriffe() {
  const form = document.getElementById("kunde-form");
  if (!form) return [];
  const daten = new FormData(form);
  return ["nachname", "vorname", "ort", "strasse"]
    .map((feld) => String(daten.get(feld) ?? "").trim().toLowerCase())
    .filter((t) => t.length > 0);
}

function kundenGefiltert() {
  const begriffe = kundenSuchbegriffe();
  if (begriffe.length === 0) return kundenAlle;
  return kundenAlle.filter((k) =>
    begriffe.every((begriff) =>
      [k.nachname, k.vorname, k.ort, k.strasse].some((feld) =>
        String(feld ?? "").toLowerCase().includes(begriff),
      ),
    ),
  );
}

function kundenVorgaengeHtml(id) {
  const daten = kundenVorgaengeCache[id];
  if (!daten) return `<div class="leer">Lade VorgÃ¤ngeâ€¦</div>`;
  const rechnungen = daten.rechnungen
    .map(
      (r) => `
    <div class="vorgang-zeile">
      <span class="vorgang-titel">${esc(r.nummer ?? `Entwurf #${r.id}`)}</span>
      <span class="vorgang-datum">${esc(datum(r.datum))}</span>
      <span class="status ${esc(r.status)}">${esc(r.status)}</span>
      <span class="status ${esc(r.zahlungsstatus)}">${esc(r.zahlungsstatus)}</span>
      <span class="vorgang-betrag">${esc(money(r.brutto))}</span>
    </div>`,
    )
    .join("");
  const mahnungen = daten.mahnungen
    .map(
      (m) => `
    <div class="vorgang-zeile mahnung">
      <span class="vorgang-titel">Mahnung Stufe ${esc(m.stufe)} Â· ${esc(m.nummer ?? "")}</span>
      <span class="vorgang-datum">Frist ${esc(datum(m.frist_ab))}</span>
      <span class="status ${esc(m.status)}">${esc(m.status)}</span>
    </div>`,
    )
    .join("");
  return `
    <div class="vorgang-block"><h4>Rechnungen (${daten.rechnungen.length})</h4>
      ${rechnungen.length === 0 ? `<div class="leer">Keine Rechnungen.</div>` : rechnungen}
    </div>
    <div class="vorgang-block"><h4>Mahnungen (${daten.mahnungen.length})</h4>
      ${mahnungen.length === 0 ? `<div class="leer">Keine Mahnungen.</div>` : mahnungen}
    </div>`;
}

function renderKundenListe() {
  const box = document.getElementById("kunden-ergebnis");
  if (!box) return;
  const admin = istAdmin();
  const gefiltert = kundenGefiltert();
  const zeilen = gefiltert
    .map((k) => {
      const offen = kundenOffen === k.id;
      return `
      <article class="kunden-zeile ${offen ? "offen" : ""} ${k.vip === 1 ? "vip" : ""}">
        <button type="button" class="kunden-zeile-kopf" data-auf="${k.id}" aria-expanded="${offen}">
          <span class="kunden-zeile-name">${esc(k.nachname ?? "")}</span>
          <span class="kunden-zeile-vor">${esc(k.vorname ?? "")}</span>
          <span class="kunden-zeile-str">${esc(`${k.strasse ?? ""} ${k.hsnummer ?? ""}`.trim())}</span>
          ${k.vip === 1 ? `<span class="vip-mark" title="VIP-Kunde">&#10084;</span>` : ""}
        </button>
        <div class="kunden-detail" ${offen ? "" : "hidden"}>
          <div class="kunden-detail-kopf">
            <div class="kunden-detail-titel">${esc(`${k.vorname ?? ""} ${k.nachname ?? ""}`.trim())}</div>
            ${admin
              ? `<button class="vip-knopf ${k.vip === 1 ? "an" : ""}" data-vip="${k.id}" data-vip-neu="${k.vip === 1 ? 0 : 1}" title="VIP-Markierung">&#10084;</button>`
              : ""}
          </div>
          <div class="kunden-detail-felder">
            <div><label>StraÃŸe</label>${esc(k.strasse ?? "")}</div>
            <div><label>Hausnummer</label>${esc(k.hsnummer ?? "")}</div>
            <div><label>PLZ</label>${esc(k.plz ?? "")}</div>
            <div><label>Ort</label>${esc(k.ort ?? "")}</div>
            <div><label>Telefon</label>${esc(k.telefon ?? "")}</div>
            <div><label>E-Mail</label>${esc(k.email ?? "")}</div>
            <div><label>Notiz</label>${esc(k.notizen ?? "")}</div>
          </div>
          <div class="buch-info">
            <div class="buch-info-wert"><div class="buch-info-zahl">${esc(money(k.gesamt_umsatz))}</div><div class="buch-info-label">Umsatz gesamt</div></div>
            <div class="buch-info-wert"><div class="buch-info-zahl">${esc(money(k.gesamt_bezahlt))}</div><div class="buch-info-label">Bezahlt</div></div>
            <div class="buch-info-wert"><div class="buch-info-zahl ${Number(k.offener_betrag) > 0 ? "offen" : ""}">${esc(money(k.offener_betrag))}</div><div class="buch-info-label">Offen</div></div>
            <div class="buch-info-wert"><div class="buch-info-zahl">${esc(k.anzahl_rechnungen)}</div><div class="buch-info-label">Rechnungen</div></div>
          </div>
          <div class="bemerkungen">
            ${[1, 2, 3]
              .map(
                (n) => `<label class="bemerkung schmal">Bemerkung ${n}
                  <input data-bemerkung="${k.id}" data-feld="bemerkung_${n}" ${admin ? "" : "readonly"} value="${esc(k[`bemerkung_${n}`] ?? "")}" />
                </label>`,
              )
              .join("")}
          </div>
          <div class="kunden-detail-aktionen">
            ${admin ? `<button class="sekundaer" data-bemerk-speichern="${k.id}">Bemerkungen speichern</button>` : ""}
            <button class="orange" data-vorgaenge="${k.id}">Rechnungen angucken</button>
          </div>
          <div class="vorgange" data-vorgaenge-box="${k.id}">
            ${offen && kundenVorgaengeCache[k.id] ? kundenVorgaengeHtml(k.id) : ""}
          </div>
        </div>
      </article>`;
    })
    .join("");
  box.innerHTML = `
    <div class="kunden-ergebnis-kopf">Treffer: ${gefiltert.length} von ${kundenAlle.length}</div>
    ${gefiltert.length === 0 ? `<div class="leer">Keine Kunden gefunden.</div>` : zeilen}`;

  document.querySelectorAll("[data-auf]").forEach((knopf) =>
    knopf.addEventListener("click", () => {
      const id = Number(knopf.dataset.auf);
      kundenOffen = kundenOffen === id ? 0 : id;
      renderKundenListe();
    }),
  );
  document.querySelectorAll("[data-vip]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      try {
        await api(`/api/kunden/${knopf.dataset.vip}`, "PUT", { vip: Number(knopf.dataset.vipNeu) });
        kundenAlle = await api("/api/kunden");
        renderKundenListe();
      } catch (err) {
        box.insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
      }
    }),
  );
  document.querySelectorAll("[data-bemerk-speichern]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      const id = knopf.dataset.bemerkSpeichern;
      const payload = {};
      document.querySelectorAll(`[data-bemerkung="${id}"]`).forEach((feld) => {
        payload[feld.dataset.feld] = feld.value;
      });
      try {
        await api(`/api/kunden/${id}`, "PUT", payload);
        knopf.outerHTML = meldungBox("Bemerkungen gespeichert.", false);
      } catch (err) {
        knopf.outerHTML = meldungBox(err.message, true);
      }
    }),
  );
  document.querySelectorAll("[data-vorgaenge]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      const id = Number(knopf.dataset.vorgaenge);
      try {
        kundenVorgaengeCache[id] = await api(`/api/kunden/${id}/vorgaenge`);
      } catch (err) {
        const box3 = document.querySelector(`[data-vorgaenge-box="${id}"]`);
        if (box3) box3.innerHTML = meldungBox(err.message, true);
        return;
      }
      const box2 = document.querySelector(`[data-vorgaenge-box="${id}"]`);
      if (box2) box2.innerHTML = kundenVorgaengeHtml(id);
    }),
  );
}

async function ansichtKunden(inhalt) {
  kundenAlle = await api("/api/kunden");
  kundenOffen = 0;
  const admin = istAdmin();

  inhalt.innerHTML = `
    <section class="block kunden-bereich">
      <div class="kunden-layout">
        <form class="kunden-seite" id="kunde-form">
          <h2>Kunde anlegen &amp; suchen</h2>
          <p class="hinweis-text">Felder ausfÃ¼llen = anlegen. Nachname/Vorname/Ort/StraÃŸe tippt die Liste rechts live durch.</p>
          <label>Vorname <input name="vorname" /></label>
          <label>Nachname <input name="nachname" data-suche /></label>
          <label>StraÃŸe <input name="strasse" data-suche /></label>
          <label>Hausnummer <input name="hsnummer" /></label>
          <label>PLZ <input name="plz" /></label>
          <label>Ort <input name="ort" data-suche /></label>
          <label>Telefon <input name="telefon" /></label>
          <label>E-Mail <input name="email" type="email" /></label>
          <label class="schmal">Bemerkung 1 <input name="bemerkung_1" /></label>
          <label class="schmal">Bemerkung 2 <input name="bemerkung_2" /></label>
          <label class="schmal">Bemerkung 3 <input name="bemerkung_3" /></label>
          <div class="kunden-seite-aktionen">
            <button ${admin ? "" : "disabled"}>Anlegen</button>
            <button type="button" class="sekundaer" id="suche-leeren">Suche zurÃ¼cksetzen</button>
          </div>
          <div id="kunde-meldung"></div>
        </form>
        <div class="kunden-ergebnis" id="kunden-ergebnis"></div>
      </div>
    </section>`;

  document.querySelectorAll("[data-suche]").forEach((feld) =>
    feld.addEventListener("input", () => renderKundenListe()),
  );
  document.getElementById("suche-leeren").addEventListener("click", () => {
    document.getElementById("kunde-form").reset();
    renderKundenListe();
  });
  renderKundenListe();

  document.getElementById("kunde-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const payload = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v ?? "").trim()]));
    try {
      await api("/api/kunden", "POST", payload);
      event.target.reset();
      kundenAlle = await api("/api/kunden");
      renderKundenListe();
      document.getElementById("kunde-meldung").innerHTML = meldungBox("Kunde angelegt.", false);
    } catch (err) {
      document.getElementById("kunde-meldung").innerHTML = meldungBox(err.message, true);
    }
  });
}

// ---------------------------------------------------------------- Termine (Kalender-App)
let kalenderZeiger = new Date();
let ausgewaehlterTag = "";
let kalMeldung = null;

const MONATS_NAMEN = [
  "Januar", "Februar", "Maez", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

function tagSchluessel(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

let kalenderAnsicht = "monat";
let kalenderSuche = "";

function kalenderZeitraum() {
  const z = kalenderZeiger;
  if (kalenderAnsicht === "tag") {
    const von = new Date(z.getFullYear(), z.getMonth(), z.getDate());
    return { von, bis: new Date(von.getTime() + 86400000), tage: 1 };
  }
  if (kalenderAnsicht === "woche") {
    const von = new Date(z.getFullYear(), z.getMonth(), z.getDate() - ((z.getDay() + 6) % 7));
    return { von, bis: new Date(von.getTime() + 7 * 86400000), tage: 7 };
  }
  const von = new Date(z.getFullYear(), z.getMonth(), 1 - ((z.getDay() + 6) % 7));
  return { von, bis: new Date(von.getFullYear(), von.getMonth(), von.getDate() + 42), tage: 42 };
}

function kalenderSchritt(richtung) {
  const z = kalenderZeiger;
  if (kalenderAnsicht === "tag") return new Date(z.getFullYear(), z.getMonth(), z.getDate() + richtung);
  if (kalenderAnsicht === "woche") return new Date(z.getFullYear(), z.getMonth(), z.getDate() + 7 * richtung);
  return new Date(z.getFullYear(), z.getMonth() + richtung, 1);
}

function kalenderUeberschrift(von, bis) {
  if (kalenderAnsicht === "tag") {
    const worte = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
    return `${worte[von.getDay()]}, ${datum(tagSchluessel(von))}`;
  }
  if (kalenderAnsicht === "woche") {
    return `${datum(tagSchluessel(von))} â€“ ${datum(tagSchluessel(new Date(bis.getTime() - 86400000)))}`;
  }
  return `${MONATS_NAMEN[kalenderZeiger.getMonth()]} ${kalenderZeiger.getFullYear()}`;
}

const KALENDER_START_STUNDE = 6;
const STUNDEN_HOEHE = 56;

function zeitBlockStil(t) {
  const b = new Date(String(t.beginn));
  const e = new Date(String(t.ende));
  const startMin = b.getHours() * 60 + b.getMinutes();
  const dauerMin = Math.max(20, Math.round((e.getTime() - b.getTime()) / 60000));
  const top = ((startMin - KALENDER_START_STUNDE * 60) / 60) * STUNDEN_HOEHE;
  const hoehe = Math.max(24, (dauerMin / 60) * STUNDEN_HOEHE - 2);
  return `top:${Math.max(0, top)}px;height:${hoehe}px;`;
}

// Ueberlappungen nebeneinander stapeln (Cluster-Bildung nach Ende-Zeit).
function ueberlappungLayout(events) {
  const sortiert = [...events].sort((a, b) => String(a.beginn).localeCompare(String(b.beginn)));
  const spalten = new Map();
  let cluster = [];
  let clusterBis = -1;
  const abschliessen = () => {
    const bisJeSpalte = [];
    for (const ev of cluster) {
      const start = new Date(String(ev.beginn)).getTime();
      let sp = bisJeSpalte.findIndex((ende) => ende <= start);
      if (sp === -1) {
        sp = bisJeSpalte.length;
        bisJeSpalte.push(0);
      }
      bisJeSpalte[sp] = new Date(String(ev.ende)).getTime();
      spalten.set(ev.id, { sp });
    }
    for (const ev of cluster) spalten.get(ev.id).n = bisJeSpalte.length;
    cluster = [];
    clusterBis = -1;
  };
  for (const ev of sortiert) {
    const start = new Date(String(ev.beginn)).getTime();
    const ende = new Date(String(ev.ende)).getTime();
    if (cluster.length > 0 && start >= clusterBis) abschliessen();
    cluster.push(ev);
    clusterBis = Math.max(clusterBis, ende);
  }
  if (cluster.length > 0) abschliessen();
  return spalten;
}

function terminChipHtml(t, admin, mitKunde) {
  const kunde = mitKunde ? ` Â· ${esc(`${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`)}` : "";
  return `<div class="chip ${String(t.farbe).toLowerCase()}"${admin ? ` draggable="true" data-termin="${t.id}" data-beginn="${esc(String(t.beginn))}" data-ende="${esc(String(t.ende))}"` : ""} title="${esc(t.titel)} â€” ${esc(String(t.beginn).replace("T", " ").slice(0, 16))}">${esc(String(t.beginn).slice(11, 16))} ${esc(t.titel)}${kunde}</div>`;
}

function terminBlockHtml(t, admin, layout) {
  const info = layout.get(t.id) ?? { sp: 0, n: 1 };
  const kunde = `${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`;
  return `<div class="zeit-block ${String(t.farbe).toLowerCase()}"${admin ? ` draggable="true" data-termin="${t.id}" data-beginn="${esc(String(t.beginn))}" data-ende="${esc(String(t.ende))}"` : ""} style="${zeitBlockStil(t)}left:calc(${info.sp} * (100% / ${info.n}) + 2px);width:calc(100% / ${info.n} - 4px);" title="${esc(t.titel)} â€” ${esc(kunde)}">${esc(String(t.beginn).slice(11, 16))} ${esc(t.titel)}</div>`;
}

function terminZeileHtml(t, admin) {
  return `
    <div class="termin-zeile" data-termin-zeile="${t.id}">
      <div class="termin-zeit">${esc(String(t.beginn).slice(11, 16))}â€“${esc(String(t.ende).slice(11, 16))}</div>
      <div class="termin-info">
        <div class="termin-titel">${ampel(t.farbe)} ${esc(t.titel)}</div>
        <div class="termin-kunde">${esc(`${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`)}${t.ort_adresse ? ` Â· ${esc(t.ort_adresse)}` : ""} Â· ${esc(t.status)}</div>
      </div>
      <span class="termin-rechnung" data-rz="${t.id}"></span>
      ${admin
        ? `<button class="sekundaer" data-erledigt="${t.id}">Erledigt</button>
           <button class="sekundaer" data-absagen="${t.id}">Absagen</button>`
        : ""}
    </div>`;
}

function zeitGitterHtml(von, tage, nachTag, admin, heuteSchluessel, ausgewaehlt) {
  const worte = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
  const spalten = [];
  for (let i = 0; i < tage; i += 1) {
    const tag = new Date(von.getFullYear(), von.getMonth(), von.getDate() + i);
    const schluessel = tagSchluessel(tag);
    const events = nachTag[schluessel] ?? [];
    const layout = ueberlappungLayout(events);
    const heute = schluessel === heuteSchluessel ? "heute" : "";
    const gewaehlt = schluessel === ausgewaehlt ? "ausgewaehlt" : "";
    spalten.push(
      `<div class="zeit-spalte ${heute} ${gewaehlt}" data-tag="${schluessel}">` +
        `<div class="zeit-spalte-kopf"><button class="zeit-spalte-datum" data-tagwahl="${schluessel}">${worte[i % 7]} ${tag.getDate()}.${String(tag.getMonth() + 1).padStart(2, "0")}.</button></div>` +
        `<div class="zeit-spalte-flaeche" data-tag="${schluessel}">` +
          events.map((t) => terminBlockHtml(t, admin, layout)).join("") +
        `</div>` +
        `</div>`,
    );
  }
  return `<div class="zeitgitter">${spalten.join("")}</div>`;
}

async function ansichtTermine(inhalt) {
  const { von, bis } = kalenderZeitraum();
  const vonIso = tagSchluessel(von);

  const kunden = await api("/api/kunden");
  let alleTermine = [];
  try {
    alleTermine = await api(`/api/termine?von=${vonIso}&bis=${tagSchluessel(bis)}`);
  } catch (err) {
    inhalt.innerHTML = meldungBox(err.message, true);
    return;
  }
  const begriff = kalenderSuche.trim().toLowerCase();
  const termine = begriff
    ? alleTermine.filter((t) =>
        `${t.titel} ${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`.toLowerCase().includes(begriff),
      )
    : alleTermine;

  const nachTag = {};
  for (const t of termine) {
    const schluessel = String(t.beginn).slice(0, 10);
    (nachTag[schluessel] ??= []).push(t);
  }

  const admin = istAdmin();
  const heuteSchluessel = tagSchluessel(new Date());

  let gridHtml;
  if (kalenderAnsicht === "tag") {
    gridHtml = zeitGitterHtml(von, 1, nachTag, admin, heuteSchluessel, ausgewaehlterTag);
  } else if (kalenderAnsicht === "woche") {
    gridHtml = zeitGitterHtml(von, 7, nachTag, admin, heuteSchluessel, ausgewaehlterTag);
  } else {
    const zellen = [];
    for (let i = 0; i < 42; i += 1) {
      const tag = new Date(von.getFullYear(), von.getMonth(), von.getDate() + i);
      const schluessel = tagSchluessel(tag);
      const events = nachTag[schluessel] ?? [];
      const fremd = tag.getMonth() !== kalenderZeiger.getMonth() ? "fremd" : "";
      const heute = schluessel === heuteSchluessel ? "heute" : "";
      const gewaehlt = schluessel === ausgewaehlterTag ? "ausgewaehlt" : "";
      zellen.push(
        `<div class="kalender-tag ${fremd} ${heute} ${gewaehlt}" data-tag="${schluessel}">` +
          `<div class="tagnummer">${tag.getDate()}</div>` +
          events.map((t) => terminChipHtml(t, admin, false)).join("") +
          `</div>`,
      );
    }
    gridHtml = `<div class="kalender-woche">${["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((t) => `<div>${t}</div>`).join("")}</div><div class="kalender-grid">${zellen.join("")}</div>`;
  }

  const tagTermine = kalenderAnsicht !== "tag" && ausgewaehlterTag ? (nachTag[ausgewaehlterTag] ?? []) : [];

  inhalt.innerHTML = `
    <section class="block">
      <div class="kalender-toolbar">
        <button id="kal-vor" class="sekundaer" aria-label="FrÃ¼her">&#8249;</button>
        <div class="kalender-monat">${esc(kalenderUeberschrift(von, bis))}</div>
        <button id="kal-zurueck" class="sekundaer">Heute</button>
        <div class="ansicht-umschalter" role="group" aria-label="Kalenderansicht">
          <button data-ansicht="monat" class="${kalenderAnsicht === "monat" ? "aktiv" : ""}">Monat</button>
          <button data-ansicht="woche" class="${kalenderAnsicht === "woche" ? "aktiv" : ""}">Woche</button>
          <button data-ansicht="tag" class="${kalenderAnsicht === "tag" ? "aktiv" : ""}">Tag</button>
        </div>
        <input id="kal-suche" class="kalender-suche" placeholder="Kunde/Titel filtern" value="${esc(kalenderSuche)}" />
        <button id="kal-ics" class="sekundaer" title="Ansicht als ICS exportieren">ICS</button>
        <button id="kal-nas" class="orange">NAS-Sync</button>
        <button id="kal-neu">Neuer Termin</button>
      </div>
      <div id="kal-meldung">${kalMeldung ? meldungBox(kalMeldung.text, kalMeldung.fehler) : ""}</div>
      ${gridHtml}
    </section>
    ${
      kalenderAnsicht !== "tag"
        ? `<section class="block" id="tag-details"${tagTermine.length === 0 && ausgewaehlterTag === "" ? " hidden" : ""}>
      <h2>${ausgewaehlterTag ? `Termine am ${esc(ausgewaehlterTag)}` : "Termin-Details"}</h2>
      ${tagTermine.length === 0 ? `<div class="leer">Keine Termine an diesem Tag.</div>` : tagTermine.map((t) => terminZeileHtml(t, admin)).join("")}
    </section>`
        : ""
    }
    <section class="block" id="termin-anlegen" hidden>
      <h2>Termin anlegen</h2>
      <form class="formular" id="termin-form">
        <label>Kunde <select name="kundeId" required>${kunden
          .map((k) => `<option value="${k.id}">${esc(`${k.vorname ?? ""} ${k.nachname ?? ""}`)}</option>`)
          .join("")}</select></label>
        <label>Titel <input name="titel" required /></label>
        <label>Beginn <input name="beginn" type="datetime-local" required /></label>
        <label>Ende <input name="ende" type="datetime-local" required /></label>
        <label>Ort <input name="ortAdresse" /></label>
        <button ${admin ? "" : "disabled"}>Anlegen</button>
      </form>
    </section>`;

  kalMeldung = null;

  document.querySelectorAll("[data-ansicht]").forEach((knopf) =>
    knopf.addEventListener("click", () => {
      kalenderAnsicht = String(knopf.dataset.ansicht);
      ansichtTermine(inhalt);
    }),
  );
  document.getElementById("kal-suche").addEventListener("input", (event) => {
    kalenderSuche = String(event.target.value);
    ansichtTermine(inhalt);
    const feld = document.getElementById("kal-suche");
    if (feld) {
      feld.focus();
      feld.setSelectionRange(feld.value.length, feld.value.length);
    }
  });
  document.getElementById("kal-vor").addEventListener("click", () => {
    kalenderZeiger = kalenderSchritt(-1);
    ansichtTermine(inhalt);
  });
  document.getElementById("kal-zurueck").addEventListener("click", () => {
    kalenderZeiger = new Date();
    ausgewaehlterTag = "";
    ansichtTermine(inhalt);
  });
  document.querySelectorAll(".kalender-tag").forEach((tag) =>
    tag.addEventListener("click", () => {
      const schluessel = tag.dataset.tag;
      ausgewaehlterTag = ausgewaehlterTag === schluessel ? "" : schluessel;
      ansichtTermine(inhalt);
    }),
  );
  document.querySelectorAll("[data-tagwahl]").forEach((knopf) =>
    knopf.addEventListener("click", (event) => {
      event.stopPropagation();
      ausgewaehlterTag = knopf.dataset.tagwahl;
      ansichtTermine(inhalt);
    }),
  );

  // Drag & Drop: Chips (Monat) und Zeit-Blocks (Woche/Tag) auf andere Tage ziehen.
  if (admin) {
    document.querySelectorAll("[data-termin]").forEach((element) => {
      element.addEventListener("dragstart", (event) => {
        event.dataTransfer.setData("text/plain", element.dataset.termin ?? "");
        event.dataTransfer.effectAllowed = "move";
        element.classList.add("drag");
      });
      element.addEventListener("dragend", () => element.classList.remove("drag"));
    });
    const verschiebeTermin = async (id, zielTag, zielMin) => {
      const quelle = document.querySelector(`[data-termin="${id}"]`);
      const altBeginn = quelle?.dataset.beginn ?? "";
      const altEnde = quelle?.dataset.ende ?? "";
      const dauerMs = Math.max(0, new Date(altEnde).getTime() - new Date(altBeginn).getTime());
      let neuB;
      if (zielMin === null || zielMin === undefined) {
        neuB = new Date(`${zielTag}T${altBeginn.slice(11, 16) || "08:00"}`);
      } else {
        neuB = new Date(zielTag);
        neuB.setHours(0, zielMin, 0, 0);
      }
      const neuE = new Date(neuB.getTime() + dauerMs);
      const isoLokal = (d) =>
        `${tagSchluessel(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      try {
        await api(`/api/termine/${id}`, "PUT", { beginn: isoLokal(neuB), ende: isoLokal(neuE) });
        kalMeldung = { text: `Termin verschoben: ${datum(tagSchluessel(neuB))} ${isoLokal(neuB).slice(11, 16)}.`, fehler: false };
      } catch (err) {
        kalMeldung = { text: err.message, fehler: true };
      }
      ansichtTermine(inhalt);
    };
    document.querySelectorAll(".kalender-tag").forEach((tag) => {
      tag.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        tag.classList.add("drop-ziel");
      });
      tag.addEventListener("dragleave", () => tag.classList.remove("drop-ziel"));
      tag.addEventListener("drop", async (event) => {
        event.preventDefault();
        tag.classList.remove("drop-ziel");
        const id = event.dataTransfer.getData("text/plain");
        if (id) await verschiebeTermin(id, tag.dataset.tag, null);
      });
    });
    document.querySelectorAll(".zeit-spalte-flaeche").forEach((flaeche) => {
      flaeche.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        flaeche.classList.add("drop-ziel");
      });
      flaeche.addEventListener("dragleave", () => flaeche.classList.remove("drop-ziel"));
      flaeche.addEventListener("drop", async (event) => {
        event.preventDefault();
        flaeche.classList.remove("drop-ziel");
        const id = event.dataTransfer.getData("text/plain");
        if (!id) return;
        const minute = (event.offsetY / STUNDEN_HOEHE) * 60;
        const zeitMin = KALENDER_START_STUNDE * 60 + Math.max(0, Math.min(21 * 60, Math.round(minute / 30) * 30));
        await verschiebeTermin(id, flaeche.dataset.tag, zeitMin);
      });
      // Klick auf freie Zeit oeffnet das Anlegen-Formular mit vorbelegtem Zeitfenster.
      flaeche.addEventListener("click", (event) => {
        if (event.target !== flaeche || !admin) return;
        const minute = (event.offsetY / STUNDEN_HOEHE) * 60;
        const zeitMin = KALENDER_START_STUNDE * 60 + Math.max(0, Math.min(21 * 60, Math.round(minute / 30) * 30));
        const b = new Date(flaeche.dataset.tag);
        b.setHours(0, zeitMin, 0, 0);
        const e = new Date(b.getTime() + 60 * 60000);
        const iso = (d) => `${tagSchluessel(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        const box = document.getElementById("termin-anlegen");
        box.hidden = false;
        box.querySelector("input[name='beginn']").value = iso(b);
        box.querySelector("input[name='ende']").value = iso(e);
        box.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });
  }

  // Rechnungs-Verknuepfung: existiert eine Rechnung zum Termin, Link; sonst Entwurf anlegen.
  const fuelleRechnungLinks = async () => {
    for (const box of document.querySelectorAll("[data-rz]")) {
      const id = box.dataset.rz;
      try {
        const list = await api(`/api/termine/${id}/rechnungen`);
        if (list.length > 0) {
          const r = list[0];
          box.innerHTML = `<a class="sekundaer" href="#rechnungen" title="Status ${esc(r.status)}">${esc(r.nummer ?? "Entwurf")} Ã¶ffnen</a>`;
        } else if (admin) {
          box.innerHTML = `<button class="orange" data-entwurf="${id}">Rechnung entwerfen</button>`;
        }
      } catch {
        box.innerHTML = "";
      }
    }
    document.querySelectorAll("[data-entwurf]").forEach((knopf) =>
      knopf.addEventListener("click", async () => {
        const id = Number(knopf.dataset.entwurf);
        const t = termine.find((x) => x.id === id);
        if (!t) return;
        knopf.disabled = true;
        try {
          await api("/api/rechnungen", "POST", {
            kundeId: t.kunde_id,
            terminIds: [id],
            positionen: [{ beschreibung: `Leistung: ${t.titel}`, menge: 1, einzelpreis: 0, ustSatz: 19 }],
          });
          kalMeldung = { text: "Rechnungsentwurf angelegt â€” oeffnen unter Rechnungen.", fehler: false };
          location.hash = "#rechnungen";
        } catch (err) {
          knopf.disabled = false;
          knopf.textContent = err.message;
        }
      }),
    );
  };
  fuelleRechnungLinks();

  // ICS-Export der sichtbaren Auswahl (fuer Apple-Kalender & Co.).
  document.getElementById("kal-ics").addEventListener("click", () => {
    const zeilen = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//HandwerksPro//Kalender//DE"];
    for (const t of termine) {
      const fmt = (iso) => String(iso).slice(0, 15).replace(" ", "T");
      zeilen.push(
        "BEGIN:VEVENT",
        `UID:termin-${t.id}@handwerkspro`,
        `DTSTART:${fmt(t.beginn)}`,
        `DTEND:${fmt(t.ende)}`,
        `SUMMARY:${String(t.titel).replaceAll(",", "\\,")}`,
        `DESCRIPTION:${String(t.beschreibung ?? "").replaceAll("\n", "\\n")}`,
        `LOCATION:${String(t.ort_adresse ?? "")}`,
        "END:VEVENT",
      );
    }
    zeilen.push("END:VCALENDAR");
    const blob = new Blob([zeilen.join("\r\n")], { type: "text/calendar" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `termine-${vonIso}.ics`;
    link.click();
    URL.revokeObjectURL(link.href);
  });

  document.getElementById("kal-neu").addEventListener("click", () => {
    const box = document.getElementById("termin-anlegen");
    box.hidden = !box.hidden;
  });
  document.getElementById("kal-nas").addEventListener("click", async () => {
    try {
      const ergebnis = await api("/api/kalender/sync", "POST");
      kalMeldung = {
        text: `NAS-Sync: ${ergebnis.importiert} importiert, ${ergebnis.exportiert} exportiert, ${ergebnis.ohneKundeZurueckgewiesen} ohne Kundenzuordnung (${ergebnis.client}).`,
        fehler: false,
      };
    } catch (err) {
      kalMeldung = { text: err.message, fehler: true };
    }
    ansichtTermine(inhalt);
  });
  document.querySelectorAll("[data-erledigt]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      try {
        await api(`/api/termine/${knopf.dataset.erledigt}`, "PUT", { status: "ABGESCHLOSSEN" });
        kalMeldung = { text: "Termin als erledigt markiert.", fehler: false };
      } catch (err) {
        kalMeldung = { text: err.message, fehler: true };
      }
      ansichtTermine(inhalt);
    }),
  );
  document.querySelectorAll("[data-absagen]").forEach((knopf) =>
    knopf.addEventListener("click", async () => {
      try {
        await api(`/api/termine/${knopf.dataset.absagen}`, "PUT", { status: "ABGESAGT" });
        kalMeldung = { text: "Termin abgesagt.", fehler: false };
      } catch (err) {
        kalMeldung = { text: err.message, fehler: true };
      }
      ansichtTermine(inhalt);
    }),
  );
  document.getElementById("termin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      await api("/api/termine", "POST", {
        kundeId: Number(form.get("kundeId")),
        titel: String(form.get("titel")),
        beginn: String(form.get("beginn")),
        ende: String(form.get("ende")),
        ortAdresse: String(form.get("ortAdresse") ?? ""),
      });
      kalMeldung = { text: "Termin angelegt.", fehler: false };
      ansichtTermine(inhalt);
    } catch (err) {
      document.getElementById("kal-meldung").innerHTML = meldungBox(err.message, true);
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
        <button type="button" id="position-hinzufuegen" class="sekundaer">Position hinzufÃ¼gen</button>
        <button ${istAdmin() ? "" : "disabled"}>Entwurf anlegen</button>
      </form>
    </section>
    <section class="block"><h2>Rechnungen (${rechnungen.length})</h2>
      ${rechnungen.length === 0
        ? `<div class="leer">Noch keine Rechnungen.</div>`
        : `<div class="karten-grid">${rechnungen.map(rechnungKarte).join("")}</div>`}
    </section>`;

  document.getElementById("position-hinzufuegen").addEventListener("click", () => {
    const zeile = document.createElement("div");
    zeile.className = "positionen-zeile";
    zeile.innerHTML = `
      <input name="beschreibung" placeholder="Leistung" required />
      <input name="menge" type="number" step="0.01" min="0.01" value="1" required />
      <input name="einzelpreis" type="number" step="0.01" min="0.01" value="100" required />
      <input name="ustSatz" type="number" step="1" min="0" max="30" value="19" required />
      <button type="button" class="sekundaer" data-entferne>Ã—</button>`;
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

function rechnungKarte(r) {
  return `
  <article class="karte rechnung-karte">
    <div class="rechnung-kopf">
      <div class="rechnung-nummer">${esc(r.nummer ?? `Entwurf #${r.id}`)}</div>
      <span class="status ${esc(r.status)}">${esc(r.status)}</span>
      <span class="status ${esc(r.zahlungsstatus)}">${esc(r.zahlungsstatus)}</span>
    </div>
    <div class="rechnung-betrag">${esc(money(r.brutto))}</div>
    <div class="rechnung-meta">${esc(`${r.kunde_vorname ?? ""} ${r.kunde_nachname ?? ""}`)}${r.datum ? ` Â· ${esc(datum(r.datum))}` : ""}</div>
    <div class="rechnung-aktionen">${rechnungAktionen(r)}</div>
  </article>`;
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
    <section class="block"><h2>Zuordnungen (${zuordnungen.length})</h2>
      ${zuordnungen.length === 0
        ? `<div class="leer">Keine Zuordnungen.</div>`
        : `<div class="karten-grid">${zuordnungen
            .map(
              (z) => `
        <article class="karte">
          <div class="rechnung-kopf">
            <div class="rechnung-nummer">${esc(z.rechnung_nummer ?? `#${z.id}`)}</div>
            <span class="status ${z.bestaetigt === 1 ? "FINALISIERT" : "ENTWURF"}">${z.bestaetigt === 1 ? "BestÃ¤tigt" : "Offen"}</span>
          </div>
          <div class="rechnung-betrag">${esc(money(z.betrag))}</div>
          <div class="rechnung-meta">${esc(z.art ?? "")} Â· ${esc(`${datum(z.buchungsdatum)} ${z.empfaenger ?? ""} ${z.zweck ?? ""}`)}</div>
          ${z.bestaetigt === 1 ? "" : `<div class="rechnung-aktionen"><button data-bestaetige="${z.id}">BestÃ¤tigen</button></div>`}
        </article>`,
            )
            .join("")}</div>`}
    </section>
    <section class="block"><h2>Zahlungen (${zahlungen.length})</h2>
      ${zahlungen.length === 0
        ? `<div class="leer">Noch keine Zahlungen.</div>`
        : `<div class="karten-grid">${zahlungen
            .map(
              (z) => `
        <article class="karte">
          <div class="rechnung-kopf"><div class="rechnung-nummer">${esc(datum(z.buchungsdatum))}</div></div>
          <div class="rechnung-betrag">${esc(money(z.betrag))}</div>
          <div class="rechnung-meta">${esc(`${z.empfaenger ?? ""} ${z.zweck ?? ""}`)}</div>
        </article>`,
            )
            .join("")}</div>`}
    </section>`;

  document.getElementById("csv-import").addEventListener("click", async () => {
    const datei = document.getElementById("csv-datei").files[0];
    if (!datei) {
      document.getElementById("csv-ergebnis").innerHTML = meldungBox("Bitte CSV-Datei wÃ¤hlen.", true);
      return;
    }
    const text = await datei.text();
    try {
      const ergebnis = await api("/api/buchhaltung/csv-import", "POST", { csvText: text });
      document.getElementById("csv-ergebnis").innerHTML = meldungBox(
        `Import: ${ergebnis.importierte ?? 0} Zeilen, ${ergebnis.zuordnungen ?? 0} Zuordnungen/VorschlÃ¤ge.`,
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
    <section class="block"><h2>Mahnkandidaten (${vorschlaege.kandidaten.length})</h2>
      ${vorschlaege.kandidaten.length === 0
        ? `<div class="leer">Keine mahnfaelligen Rechnungen.</div>`
        : `<div class="karten-grid">${vorschlaege.kandidaten
            .map(
              (k) => `
        <article class="karte mahn-karte">
          <div class="rechnung-kopf">
            <div class="rechnung-nummer">${esc(k.nummer ?? "")}</div>
            <span class="status UEBERFAELLIG">${esc(k.tageUeberfaellig)} Tage</span>
          </div>
          <div class="rechnung-betrag">${esc(money(k.brutto))}</div>
          <div class="rechnung-meta">${esc(k.kunde ?? "")}</div>
          ${istAdmin() ? `<div class="rechnung-aktionen"><button data-vorschlag="${k.rechnungId}">Vorschlag anlegen</button></div>` : ""}
        </article>`,
            )
            .join("")}</div>`}
    </section>
    <section class="block"><h2>Mahnungen (${mahnwesen.mahnungen.length})</h2>
      ${mahnwesen.mahnungen.length === 0
        ? `<div class="leer">Keine Mahnungen.</div>`
        : `<div class="karten-grid">${mahnwesen.mahnungen
            .map(
              (m) => `
        <article class="karte mahn-karte">
          <div class="rechnung-kopf">
            <div class="rechnung-nummer">${esc(m.nummer ?? "")}</div>
            <span class="status ${esc(m.status)}">${esc(m.status)}</span>
          </div>
          <div class="rechnung-betrag">Stufe ${esc(m.stufe)}</div>
          <div class="rechnung-meta">${esc(m.kunde_name ?? "")} Â· Frist ${esc(datum(m.frist_ab))}</div>
          <div class="rechnung-aktionen">${mahnAktionen(m)}</div>
        </article>`,
            )
            .join("")}</div>`}
    </section>
    <section class="block"><h2>Druckwarteschlange <button id="arbeiten" class="sekundaer">Abarbeiten</button></h2>
      <div id="arbeit-ergebnis"></div>
      ${auftraege.auftraege.length === 0
        ? `<div class="leer">Warteschlange leer.</div>`
        : `<div class="karten-grid">${auftraege.auftraege
            .map(
              (a) => `
        <article class="karte">
          <div class="rechnung-kopf">
            <div class="rechnung-nummer">Auftrag #${esc(a.id)}</div>
            <span class="status ${esc(a.status)}">${esc(a.status)}</span>
          </div>
          <div class="rechnung-meta">Mahnung ${esc(a.mahnung_id)} Â· Versuche ${esc(a.versuche)} Â· Gedruckt ${esc(a.gedruckt_am ? datum(a.gedruckt_am) : "â€”")}</div>
        </article>`,
            )
            .join("")}</div>`}
    </section>`;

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
    teile.push(`<button data-mahn-bestaetige="${m.id}">BestÃ¤tigen</button>`);
  }
  if (m.status === "BESTAETIGT" && istAdmin()) {
    teile.push(`<button data-druckauftrag="${m.id}">Druckauftrag</button>`);
    teile.push(`<a class="knopf sekundaer" href="/api/druck/mahnung/${m.id}/pdf" target="_blank" rel="noopener">PDF</a>`);
  }
  return teile.join(" ");
}

// ---------------------------------------------------------------- KI-Assistent
let kiChat = [];
async function ansichtKi(inhalt) {
  const info = await api("/api/ki/tools");
  const kiKarte = (m) => {
    if (m.rolle === "ich") return `<div class="ki-nachricht ich">${esc(m.text)}</div>`;
    if (m.rolle === "wartet")
      return `<div class="ki-nachricht bot wartet"><span class="ki-punkt"></span><span class="ki-punkt"></span><span class="ki-punkt"></span><span>Assistent antwortet â€¦</span></div>`;
    const tools = (m.tools ?? []).length
      ? `<details class="ki-aktionen"><summary>${m.tools.length} Tool-Aufrufe angesehen</summary><ul>${m.tools
          .map((t) => `<li><code>${esc(t.name)}</code> â€” ${esc(JSON.stringify(t.ergebnis).slice(0, 300))}</li>`)
          .join("")}</ul></details>`
      : "";
    return `<div class="ki-nachricht bot">${esc(m.text ?? "(keine Antwort)")}
      <div class="ki-fuss">KI-Vorschlag â€” Aktionen werden erst nach BestÃ¤tigung ausgefÃ¼hrt.</div>${tools}</div>`;
  };
  const kiZeichnen = () => {
    inhalt.innerHTML = `
      <section class="block ki-block">
        <div class="ki-kopf">
          <h2>KI-Assistent</h2>
          <span class="ki-provider">Provider: ${esc(info.provider)}</span>
        </div>
        <div class="ki-chat" id="ki-chat">
          ${
            kiChat.length
              ? kiChat.map(kiKarte).join("")
              : `<div class="leer">Stell eine Frage â€” der Assistent kann Daten abfragen und dir bei Rechnungen, Kunden und Terminen helfen.</div>`
          }
        </div>
        <form id="ki-form" class="ki-form">
          <input name="frage" placeholder="Frage an den Assistent â€¦" autocomplete="off" required />
          <button ${istAdmin() ? "" : "disabled"}>Senden</button>
        </form>
      </section>`;
    document.getElementById("ki-form").addEventListener("submit", kiSenden);
    const chat = document.getElementById("ki-chat");
    chat.scrollTop = chat.scrollHeight;
  };
  const kiSenden = async (event) => {
    event.preventDefault();
    const input = event.target.querySelector("input[name='frage']");
    const frage = String(input?.value ?? "").trim();
    if (!frage) return;
    kiChat.push({ rolle: "ich", text: frage });
    kiChat.push({ rolle: "wartet" });
    kiZeichnen();
    try {
      const ergebnis = await api("/api/ki/anfrage", "POST", { frage });
      kiChat[kiChat.length - 1] = { rolle: "bot", text: ergebnis.antwort, tools: ergebnis.toolAufrufe ?? [] };
    } catch (err) {
      kiChat[kiChat.length - 1] = { rolle: "bot", text: `Fehler: ${err.message}` };
    }
    kiZeichnen();
  };
  kiZeichnen();
}

// ---------------------------------------------------------------- E-Mail (Board)
let mailAusgewaehlt = null;

const MAIL_KATEGORIEN = [
  { key: "WERBUNG", titel: "Werbung", farbe: "grau" },
  { key: "KUNDE", titel: "Kunden", farbe: "blau" },
  { key: "BUCHHALTUNG", titel: "Buchhaltung", farbe: "orange" },
];

async function ansichtEmail(inhalt) {
  inhalt.innerHTML = `
    <section class="block">
      <div class="mail-toolbar">
        <h2>E-Mail-Assistent</h2>
        <button id="sync" class="orange">Synchronisieren</button>
      </div>
      <div id="sync-ergebnis"></div>
      <div id="mail-board"></div>
    </section>
    <section class="block"><h2>Sendungen</h2><div id="sendungen-liste"></div></section>`;

  document.getElementById("sync").addEventListener("click", async () => {
    try {
      const ergebnis = await api("/api/email/synchronisieren", "POST");
      document.getElementById("sync-ergebnis").innerHTML = meldungBox(
        `Neu: ${ergebnis.neu}, Zahlungen: ${ergebnis.zahlungen}, Steuer-Entwuerfe: ${ergebnis.steuerEntwuerfe} (Quelle: ${esc(ergebnis.quelle)}).`,
        false,
      );
      await aktualisiereMailBoard();
    } catch (err) {
      document.getElementById("sync-ergebnis").innerHTML = meldungBox(err.message, true);
    }
  });

  await aktualisiereMailBoard();
}

function mailKarte(m) {
  return `
  <article class="mail-karte ${mailAusgewaehlt === m.id ? "offen" : ""}" data-mail="${m.id}">
    <div class="mail-von">${esc(m.von)}</div>
    <div class="mail-betreff">${esc(m.betreff)}</div>
    <div class="mail-meta">${esc(datum(m.empfangen_am))}${m.routung ? ` Â· ${esc(m.routung)}` : ""}</div>
  </article>`;
}

function sendungKarte(s) {
  return `
  <article class="karte">
    <div class="rechnung-kopf">
      <div class="rechnung-nummer">${esc(s.an)}</div>
      <span class="status ${esc(s.status)}">${esc(s.status)}</span>
    </div>
    <div class="rechnung-meta">${esc(s.betreff)}${s.gesendet_am ? ` Â· gesendet ${esc(datum(s.gesendet_am))}` : ""}</div>
    ${s.status === "GESENDET" ? "" : `<div class="rechnung-aktionen"><button data-sende="${s.id}">Senden</button></div>`}
  </article>`;
}

async function aktualisiereMailBoard() {
  const [mails, sendungen] = await Promise.all([api("/api/email"), api("/api/email/sendungen")]);
  const board = document.getElementById("mail-board");
  const sendungBox = document.getElementById("sendungen-liste");
  if (!board) return;

  let detail = "";
  if (mailAusgewaehlt !== null) {
    const m = mails.find((x) => x.id === mailAusgewaehlt);
    if (!m) {
      mailAusgewaehlt = null;
    } else {
      const voll = await api(`/api/email/${m.id}`);
      detail = `
      <div class="mail-detail">
        <div class="mail-detail-kopf">
          <strong>${esc(voll.betreff)}</strong>
          <span>${esc(voll.von)} Â· ${esc(datum(voll.empfangen_am))} Â· ${esc(voll.klassifikation)}</span>
        </div>
        <pre class="mail-body">${esc(voll.body_text ?? "")}</pre>
        <div class="mail-detail-aktionen">
          ${istAdmin() ? `<button id="mail-antwort">Antwort-Entwurf</button>` : ""}
          <button class="sekundaer" id="mail-schliessen">SchlieÃŸen</button>
        </div>
      </div>`;
    }
  }

  board.innerHTML = `
    <div class="mail-board">${MAIL_KATEGORIEN.map(
      (k) => `
      <div class="mail-spalte ${k.farbe}">
        <div class="mail-spalte-kopf">${esc(k.titel)} <span class="zaehler">${mails.filter((m) => m.klassifikation === k.key).length}</span></div>
        ${
          mails.filter((m) => m.klassifikation === k.key).length === 0
            ? `<div class="leer">Leer.</div>`
            : mails
                .filter((m) => m.klassifikation === k.key)
                .map(mailKarte)
                .join("")
        }
      </div>`,
    ).join("")}</div>
    ${detail}`;

  document.querySelectorAll("[data-mail]").forEach((karte) =>
    karte.addEventListener("click", async () => {
      const id = Number(karte.dataset.mail);
      mailAusgewaehlt = mailAusgewaehlt === id ? null : id;
      await aktualisiereMailBoard();
    }),
  );

  const schliessen = document.getElementById("mail-schliessen");
  if (schliessen) {
    schliessen.addEventListener("click", async () => {
      mailAusgewaehlt = null;
      await aktualisiereMailBoard();
    });
  }

  const antwort = document.getElementById("mail-antwort");
  if (antwort) {
    antwort.addEventListener("click", async () => {
      try {
        await api(`/api/email/${mailAusgewaehlt}/antwort-entwurf`, "POST");
        mailAusgewaehlt = null;
        await aktualisiereMailBoard();
      } catch (err) {
        document.getElementById("sync-ergebnis").innerHTML = meldungBox(err.message, true);
      }
    });
  }

  if (sendungBox) {
    sendungBox.innerHTML =
      sendungen.length === 0
        ? `<div class="leer">Keine Sendungen.</div>`
        : `<div class="karten-grid">${sendungen.map(sendungKarte).join("")}</div>`;
    document.querySelectorAll("[data-sende]").forEach((knopf) =>
      knopf.addEventListener("click", async () => {
        try {
          await api(`/api/email/sendungen/${knopf.dataset.sende}/senden`, "POST");
          await aktualisiereMailBoard();
        } catch (err) {
          document.getElementById("sync-ergebnis").innerHTML = meldungBox(err.message, true);
        }
      }),
    );
  }
}

// ---------------------------------------------------------------- Einstellungen (Konfigurationszentrale)
function hinweiseHtml(hinweise) {
  if (!hinweise || hinweise.length === 0) return `<div class="leer">Keine Hinweise â€” alles im grÃ¼nen Bereich.</div>`;
  return `<div class="karten-grid">${hinweise
    .map(
      (h) => `
    <div class="hinweis-karte ${esc(h.dringlichkeit.toLowerCase())}">
      <div class="hinweis-code">${esc(h.code)}</div>
      <div class="hinweis-text">${esc(h.text)}</div>
    </div>`,
    )
    .join("")}</div>`;
}

async function ansichtEinstellungen(inhalt) {
  const [firma, einstellungen, hinweise] = await Promise.all([
    api("/api/einstellungen/firma"),
    api("/api/einstellungen"),
    api("/api/hinweise"),
  ]);
  const wert = (schluessel) => esc(einstellungen[schluessel] ?? "");
  const admin = istAdmin();

  inhalt.innerHTML = `
    <section class="block"><h2>Firmendaten (Stammdaten)</h2>
      <form class="formular" id="firma-form">
        <label>Name <input name="name" value="${esc(firma.name)}" /></label>
        <label>StraÃŸe <input name="strasse" value="${esc(firma.strasse)}" /></label>
        <label>PLZ <input name="plz" value="${esc(firma.plz)}" /></label>
        <label>Ort <input name="ort" value="${esc(firma.ort)}" /></label>
        <label>Telefon <input name="telefon" value="${esc(firma.telefon)}" /></label>
        <label>E-Mail <input name="email" value="${esc(firma.email)}" /></label>
        <label>Steuer-Nr. <input name="steuer_nr" value="${esc(firma.steuer_nr)}" /></label>
        <label>USt-IdNr. <input name="ust_id" value="${esc(firma.ust_id)}" /></label>
        <label>Bank <input name="bank" value="${esc(firma.bank)}" /></label>
        <button ${admin ? "" : "disabled"}>Speichern</button>
      </form>
    </section>

    <section class="block"><h2>Drucker &amp; NAS</h2>
      <form class="formular" id="form-druck">
        <label>Ausgabeordner (PDF) <input name="druck_ordner" value="${wert("druck_ordner")}" placeholder="drucksachen" /></label>
        <label>Druckziel-Name <input name="druck_ziel" value="${wert("druck_ziel")}" placeholder="z.B. Netzwerkdrucker-BÃ¼ro" /></label>
        <label>NAS-Host <input name="nas_host" value="${wert("nas_host")}" placeholder="z.B. synology.local" /></label>
        <label>Backup-Ordner <input name="backup_dir" value="${wert("backup_dir")}" placeholder="z.B. /volume1/backups" /></label>
        <button ${admin ? "" : "disabled"}>Speichern</button>
      </form>
      <p class="hinweis-text">CalDAV (Kalender-NAS-Sync): URL/Benutzer/Passwort Ã¼ber CALDAV_* in .env â€” siehe README.</p>
    </section>

    <section class="block"><h2>E-Mail</h2>
      <form class="formular" id="form-email">
        <label>IMAP-Host <input name="email_imap_host" value="${wert("email_imap_host")}" placeholder="z.B. mail.example.de" /></label>
        <label>SMTP-Host <input name="email_smtp_host" value="${wert("email_smtp_host")}" placeholder="z.B. mail.example.de" /></label>
        <button ${admin ? "" : "disabled"}>Speichern</button>
      </form>
      <p class="hinweis-text">Benutzer/Passwort: MAIL_IMAP_USER, MAIL_IMAP_PASS, MAIL_SMTP_USER, MAIL_SMTP_PASS in .env.</p>
    </section>

    <section class="block"><h2>KI-Assistent</h2>
      <form class="formular" id="form-ki">
        <label>Provider
          <select name="ki_provider">
            <option value="" ${einstellungen.ki_provider === "" || !einstellungen.ki_provider ? "selected" : ""}>Umgebung / Auto (.env)</option>
            <option value="ollama" ${einstellungen.ki_provider === "ollama" ? "selected" : ""}>Ollama (lokal)</option>
            <option value="openai" ${einstellungen.ki_provider === "openai" ? "selected" : ""}>OpenAI-kompatibel</option>
          </select>
        </label>
        <label>Base-URL <input name="ki_base_url" value="${wert("ki_base_url")}" placeholder="z.B. http://nas.local:11434/v1" /></label>
        <label>Modell <input name="ki_model" value="${wert("ki_model")}" placeholder="z.B. qwen3.5:4b" /></label>
        <button ${admin ? "" : "disabled"}>Speichern</button>
      </form>
      <p class="hinweis-text">API-Key: KI_API_KEY in .env.</p>
    </section>

    <section class="block"><h2>Erinnerungs-Loop (Hinweise &amp; Automation)</h2>
      <form class="formular" id="form-loop">
        <label>RechnungslÃ¼cke-Warnung ab (Tagen) <input name="erinnerung_rechnung_luecke_tage" type="number" min="0" value="${wert("erinnerung_rechnung_luecke_tage")}" /></label>
        <label>Auto-Mahnung bei ÃœberfÃ¤lligkeit
          <select name="erinnerung_mahn_auto">
            <option value="1" ${einstellungen.erinnerung_mahn_auto === "0" ? "" : "selected"}>An</option>
            <option value="0" ${einstellungen.erinnerung_mahn_auto === "0" ? "selected" : ""}>Aus</option>
          </select>
        </label>
        <label>Zuordnung-Warnung ab (Tagen) <input name="erinnerung_zuordnung_tage" type="number" min="0" value="${wert("erinnerung_zuordnung_tage")}" /></label>
        <label>Backup-Alt-Warnung ab (Tagen) <input name="erinnerung_backup_tage" type="number" min="0" value="${wert("erinnerung_backup_tage")}" /></label>
        <button ${admin ? "" : "disabled"}>Speichern</button>
      </form>
      <div class="hinweis-kopf">
        <h3>Aktuelle Hinweise</h3>
        ${admin ? `<button id="hinweise-pruefen" class="sekundaer">Jetzt prÃ¼fen</button>` : ""}
      </div>
      <div id="hinweise-liste">${hinweiseHtml(hinweise)}</div>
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

  function bulkSpeichern(formId) {
    document.getElementById(formId).addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const werte = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v ?? "").trim()]));
      try {
        await api("/api/einstellungen/bulk", "PUT", { werte });
        document.getElementById(formId).insertAdjacentHTML("afterbegin", meldungBox("Gespeichert.", false));
      } catch (err) {
        document.getElementById(formId).insertAdjacentHTML("afterbegin", meldungBox(err.message, true));
      }
    });
  }
  bulkSpeichern("form-druck");
  bulkSpeichern("form-email");
  bulkSpeichern("form-ki");
  bulkSpeichern("form-loop");

  const pruefen = document.getElementById("hinweise-pruefen");
  if (pruefen) {
    pruefen.addEventListener("click", async () => {
      try {
        const frisch = await api("/api/hinweise/pruefen", "POST");
        document.getElementById("hinweise-liste").innerHTML = hinweiseHtml(frisch);
      } catch (err) {
        document.getElementById("hinweise-liste").innerHTML = meldungBox(err.message, true);
      }
    });
  }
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
