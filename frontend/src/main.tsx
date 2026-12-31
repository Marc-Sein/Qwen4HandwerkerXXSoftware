import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

if ("serviceWorker" in navigator) {
  const hatteController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // Nimmt ein neuer Service Worker die Steuerung ueber, einmal neu laden,
    // damit frische Assets sofort gezeigt werden. Beim allerersten
    // Registrieren (kein alter Controller) uebersprungen.
    if (hatteController) window.location.reload();
  });
}

// "Erster Buchstabe gross" nur für echte Textfelder (Namen, Orte, Notizen):
// NICHT für E-Mail/Suche/URL/Tel (Fall ist bedeutungsvoll) und NICHT für
// Passwörter oder ß (ß -> "SS" wäre falsch). Capture-Phase, damit React
// den korrigierten Wert über seinen Change-Handler mitbekommt.
const TEXT_INPUT_TYPES = new Set(["text"]);
document.addEventListener(
  "input",
  (ev) => {
    const el = ev.target as HTMLElement | null;
    if (!el) return;
    // Ausnahme: Felder mit data-gross="aus" bleiben klein geschrieben — z. B. die
    // Anmeldemaske, wo Grossschreibung im Weg ist (Nutzer-Wunsch 31.12.2026:
    // "das Anmeldefenster bitte nicht Grossbuchstaben force"; Passwort/Name
    // wie "demo" muessen exakt uebernommen werden).
    if (el.dataset && el.dataset.gross === "aus") return;
    if (el instanceof HTMLInputElement && /passwort|secret|pass/i.test(el.name ?? "")) return;
    const istText =
      el instanceof HTMLTextAreaElement ||
      (el instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(el.type));
    if (!istText) return;
    const wert = el.value;
    if (!wert) return;
    const erster = wert[0];
    // ß ausnehmen (toUpperCase -> "SS"), ä/ö/ü bleiben.
    if ((erster >= "a" && erster <= "z") || "äöü".includes(erster)) {
      el.value = erster.toUpperCase() + wert.slice(1);
    }
  },
  true,
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);