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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);