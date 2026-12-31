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

// Global "erster Buchstabe gross": fuer ALLE Text-Eingaben im Frontend wird
// der Anfangs-Buchstabe beim Tippen/Einfuegen automatisch gross geschrieben
// (Nutzer-Wunsch 29.12.2026: Leute druecken nicht gerne Shift, das Design
// soll very human sein). Capture-Phase, damit React den korrigierten Wert
// ueber seinen Change-Handler mitbekommt.
const TEXT_INPUT_TYPES = new Set(["text", "email", "search", "url", "tel"]);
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
    const istText =
      el instanceof HTMLTextAreaElement ||
      (el instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(el.type));
    if (!istText) return;
    const wert = el.value;
    if (!wert) return;
    const erster = wert[0];
    if ((erster >= "a" && erster <= "z") || "äöüß".includes(erster)) {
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