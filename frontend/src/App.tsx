/** HandwerksPro — App-Shell: Theme, Login, Navigation, globale Suche. */
import { useEffect, useRef, useState } from "react";
import {
  BellRing,
  Boxes,
  Building2,
  CalendarDays,
  Coins,
  Contact,
  FileText,
  FlaskConical,
  HardHat,
  Info,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  RefreshCw,
  Search,
  Settings,
  WifiOff,
  Sparkles,
  StickyNote,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { api, setSitzungVerloren, type Benutzer } from "./api";
import { synchronisiere, wartendeAnzahl } from "./offline";
import { useRoute } from "./router";
import { rolleLabel } from "./labels";
import {
  Avatar,
  Button,
  cx,
  Dialog,
  Feld,
  IconButton,
  Skeleton,
  ToastProvider,
  eingabeKlasse,
  useDebounced,
} from "./ui";
import DashboardView from "./views/Dashboard";
import KalenderView from "./views/Kalender";
import KundenView from "./views/Kunden";
import KontakteView from "./views/Kontakte";
import NotizenView from "./views/Notizen";
import LagerView from "./views/Lager";
import BaustellenView from "./views/Baustellen";
import RechnungenView from "./views/Rechnungen";
import BuchhaltungView from "./views/Buchhaltung";
import KassenbuchView from "./views/Kassenbuch";
import KasseView from "./views/Kasse";
import MahnwesenView from "./views/Mahnwesen";
import KiView from "./views/Ki";
import EmailView from "./views/Email";
import EinstellungenView from "./views/Einstellungen";


type Dichte = "komfortabel" | "kompakt";

const KI_EINTRAG = { name: "ki", titel: "Qwen4", icon: Sparkles };
/** Werkzeug-Eintraege: leben jetzt als eigene Gruppe direkt unter Logistik
 *  in der Hauptnavigation (Nutzer-Wunsch 29.12.2026), nicht mehr unten. */
const WERKZEUG = [
  { name: "dashboard", titel: "Dashboard", icon: LayoutDashboard },
  KI_EINTRAG,
  { name: "email", titel: "E-Mail", icon: Mail },
  { name: "notizen", titel: "Notizen", icon: StickyNote },
  { name: "kontakte", titel: "Kontakte", icon: Contact },
];

const NAV: Array<{ gruppe: string; eintraege: Array<{ name: string; titel: string; icon: LucideIcon }> }> = [
  {
    gruppe: "Planung",
    eintraege: [{ name: "termine", titel: "Kalender", icon: CalendarDays }],
  },
  {
    gruppe: "Stammdaten",
    eintraege: [
      { name: "kunden", titel: "Kunden", icon: Users },
      { name: "rechnungen", titel: "Rechnungen", icon: FileText },
      { name: "kasse", titel: "Kasse", icon: ReceiptText },
    ],
  },
  {
    gruppe: "Finanzen",
    eintraege: [
      { name: "buchhaltung", titel: "Buchhaltung", icon: Wallet },
      { name: "kassenbuch", titel: "Kassenbuch", icon: Coins },
      { name: "mahnwesen", titel: "Mahnwesen", icon: BellRing },
    ],
  },
  {
    gruppe: "Logistik",
    eintraege: [
      { name: "lager", titel: "Lager", icon: Boxes },
      { name: "baustellen", titel: "Baustellen", icon: Building2 },
    ],
  },
  // Werkzeug-Gruppe direkt unter Logistik (Nutzer-Wunsch 29.12.2026).
  {
    gruppe: "Werkzeug",
    eintraege: WERKZEUG,
  },
];


const TITEL: Record<string, string> = {
  ...Object.fromEntries(NAV.flatMap((g) => g.eintraege.map((e) => [e.name, e.titel]))),
  // Einstellungen lives als Zahnrad neben dem Benutzer (Sidebar-Fuß / Handy-Menü).
  einstellungen: "Einstellungen",
  // Qwen4 lives separat unten in der Seitenleiste (Nutzer-Wunsch 29.12.2026).
  ki: KI_EINTRAG.titel,
  dashboard: "Dashboard",
  email: "E-Mail",
  // Werkzeug-Block-Eintraege (Nutzer-Wunsch 29.12.2026).
  notizen: "Notizen",
  kontakte: "Kontakte",
};

/** Kurze Seitenbeschreibung je Modul — steht einheitlich unter dem fetten
 *  Titel der Kopfzeile (Nutzer-Wunsch 29.12.2026: kein doppelter Titel,
 *  kein Datum; Beschreibung direkt unter dem Titel). */
const BESCHREIBUNG: Record<string, string> = {
  dashboard: "Kennzahlen, Heute-Termine und fällige Rechnungen auf einen Blick.",
  termine: "Termine anlegen, bearbeiten und abhaken — farbig markiert.",
  kunden: "Kunden suchen oder direkt als neuen Kunden anlegen.",
  notizen: "Zettel für Dinge außerhalb von Kalender und Rechnung.",
  kontakte: "Geschäftskontakte-Kartei mit Visitenkarten-Fotos.",
  lager: "Artikelkatalog und Bestandsführung, Wareneingang und -ausgang.",
  baustellen: "Baustellen je Kunde und Adresse mit Terminen und Rechnungen.",
  email: "Rechnungsversand, Export an den Steuerberater, Vorlagen.",
  rechnungen: "Rechnungen schreiben, finalisieren und drucken.",
  buchhaltung: "Zahlungseingänge automatisch Rechnungen zuordnen.",
  kasse: "Verkauf mit TSE, Kassensturz; Dokumentation im Kassenbuch.",
  kassenbuch: "Kassen-Journal, Tages- und Monatsabschluss, DSFinV-K-Export.",
  mahnwesen: "Automatische Mahnstufen für überfällige Rechnungen.",
  ki: "Qwen4 beantwortet Fragen und hilft bei Texten und Kalkulationen.",
  einstellungen: "Firma, Benutzer und System — Zugangsdaten direkt eintippen.",
};


function dichteInit(): Dichte {
  try {
    return localStorage.getItem("hp-dichte") === "kompakt" ? "kompakt" : "komfortabel";
  } catch {
    return "komfortabel";
  }
}

export default function App() {
  const [benutzer, setBenutzer] = useState<Benutzer | null>(null);
  const [geladen, setGeladen] = useState(false);
  const [dichte, setDichte] = useState<Dichte>(dichteInit);

  useEffect(() => { document.documentElement.dataset.theme = "dark"; }, []);
  useEffect(() => {
    document.documentElement.dataset.density = dichte;
    try {
      localStorage.setItem("hp-dichte", dichte);
    } catch {
      /* egal */
    }
  }, [dichte]);

  useEffect(() => {
    setSitzungVerloren(() => setBenutzer(null));
    api<Benutzer>("/api/auth/me")
      .then((b) => setBenutzer((b as { benutzer?: Benutzer }).benutzer ?? (b as Benutzer)))
      .catch(() => {})
      .finally(() => setGeladen(true));
  }, []);

  if (!geladen) {
    return (
      <div className="mx-auto max-w-5xl p-6">
        <Skeleton anzahl={4} />
      </div>
    );
  }

  return (
    <ToastProvider>
      {benutzer ? (
        <Shell
          benutzer={benutzer}
          dichte={dichte}
          setDichte={setDichte}
          onLogout={async () => {
            try {
              await api("/api/auth/logout", "POST");
            } catch {
              /* Sitzung kann schon weg sein */
            }
            setBenutzer(null);
          }}
        />
      ) : (
        <Login onAngemeldet={setBenutzer} />
      )}
    </ToastProvider>
  );
}

/* ---------------------------------------------------------------- Login */

function Login({ onAngemeldet }: { onAngemeldet: (b: Benutzer) => void }) {
  // Anmeldung per URL-Parameter vorbelegen (?name=…&passwort=…) — praktisch zum
  // Direkteinloggen (Lesezeichen/Tests); ohne Parameter bleibt beides leer.
  const urlParams = new URLSearchParams(window.location.search);
  const [name, setName] = useState(urlParams.get("name") ?? "");
  const [passwort, setPasswort] = useState(urlParams.get("passwort") ?? "");
  // Dev-Modus (Nutzer-Entscheidung 28.12.2026): Passwort voruebergehend
  // entfallen — leere Anmeldung loggt den ersten ADMIN ein. Vor dem
  // Release Pflicht-Checks wieder aktivieren (Server: devOhnePasswort).
  const devOhnePasswort =
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  const [fehler, setFehler] = useState<string | null>(null);
  const [lade, setLade] = useState(false);

  const senden = async (e: React.FormEvent) => {
    e.preventDefault();
    setLade(true);
    setFehler(null);
    try {
      const b = await api<Benutzer>("/api/auth/login", "POST", { name, passwort });
      onAngemeldet((b as { benutzer?: Benutzer }).benutzer ?? (b as Benutzer));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Anmeldung fehlgeschlagen.");
    } finally {
      setLade(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg p-4">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-[24px] border border-line bg-surface/70 shadow-pop backdrop-blur-2xl md:grid-cols-2">
        <div className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#202d3d] via-[#172333] to-[#0f1826] p-8 text-ink md:flex">
          <div
            className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgb(255_159_10/0.35),transparent)] blur-2xl"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute -bottom-24 -left-20 h-64 w-64 rounded-full bg-[radial-gradient(closest-side,rgb(100_210_255/0.25),transparent)] blur-2xl"
            aria-hidden
          />
          <div className="relative flex items-center gap-2 text-base font-semibold">
            <span className="glanz flex h-8 w-8 items-center justify-center rounded-[10px] bg-gradient-to-br from-[#ffb340] to-[#ff9f0a] text-[#100a02] shadow-[0_0_18px_-4px_rgb(255_159_10/0.8)]">
              <HardHat size={17} />
            </span>
            HandwerksPro
          </div>
          <div>
            <p className="text-2xl font-semibold leading-snug tracking-tight">
              Vom Termin zur bezahlten Rechnung — in einem Rutsch.
            </p>
            <ul className="mt-5 space-y-2 text-sm text-ink-soft">
              <li>• Kalender als Startbildschirm mit Ampelsystem</li>
              <li>• Rechnung schreiben, finalisieren, drucken</li>
              <li>• Buchhaltung gleicht Zahlungen automatisch ab</li>
            </ul>
          </div>
          <p className="text-xs text-muted">Selbst gehostet auf Ihrem NAS — Ihre Daten bleiben bei Ihnen.</p>
        </div>
        <form onSubmit={senden} className="flex flex-col gap-4 bg-surface p-8">
          <h1 className="text-xl font-semibold tracking-tight">Anmelden</h1>
          {fehler && (
            <p className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
              {fehler}
            </p>
          )}
          <Feld label="Name">
            <input
              className={eingabeKlasse}
              autoComplete="username"
              data-gross="aus"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required={!devOhnePasswort}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Feld>
          <Feld label="Passwort">
            <input
              className={eingabeKlasse}
              type="password"
              autoComplete="current-password"
              data-gross="aus"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required={!devOhnePasswort}
              value={passwort}
              onChange={(e) => setPasswort(e.target.value)}
            />
          </Feld>
          {devOhnePasswort && (
            <p className="text-xs text-muted">
              Entwicklungsmodus: Anmeldung ohne Passwort moeglich — leer lassen und auf
              „Anmelden" klicken.
            </p>
          )}
          <Button type="submit" lade={lade}>
            Anmelden
          </Button>
        </form>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Shell */

function Shell({
  benutzer,
  dichte,
  setDichte,
  onLogout,
}: {
  benutzer: Benutzer;
  dichte: Dichte;
  setDichte: (d: Dichte) => void;
  onLogout: () => void;
}) {
  const route = useRoute();
  const [menueOffen, setMenueOffen] = useState(false);
  const [sucheOffen, setSucheOffen] = useState(false);
  const [detailsOffen, setDetailsOffen] = useState(false);
  const [offlineAnzahl, setOfflineAnzahl] = useState(0);
  const [offlineLade, setOfflineLade] = useState(false);

  // Offline-Queue: bei Reconnect automatisch nachsenden, Anzahl anzeigen.
  useEffect(() => {
    const aktualisieren = () => setOfflineAnzahl(wartendeAnzahl());
    const beiOnline = async () => {
      setOfflineLade(true);
      await synchronisiere().catch(() => 0);
      setOfflineLade(false);
      aktualisieren();
    };
    aktualisieren();
    window.addEventListener("online", beiOnline);
    window.addEventListener("offline", aktualisieren);
    return () => {
      window.removeEventListener("online", beiOnline);
      window.removeEventListener("offline", aktualisieren);
    };
  }, []);
  // Seitenleiste einklappbar (nur Symbole) — Zustand bleibt ueber Reload erhalten.
  const [sidebarKlein, setSidebarKlein] = useState(() => {
    try {
      return localStorage.getItem("hwpro-sidebar-klein") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("hwpro-sidebar-klein", sidebarKlein ? "1" : "0");
    } catch {
      // localStorage nicht verfuegbar — Insets ignorieren.
    }
  }, [sidebarKlein]);

  // Demo-/Trainee-Modus (Nutzer-Wunsch 31.12.2026): Status laden, Banner zeigen,
  // State an die Views weiterreichen (Einstellungen kann damit umschalten).
  const [demoModus, setDemoModus] = useState(false);
  useEffect(() => {
    api<{ aktiv: boolean }>("/api/demo")
      .then((d) => setDemoModus(Boolean(d.aktiv)))
      .catch(() => {});
  }, []);

  const titel = TITEL[route.name] ?? "HandwerksPro";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSucheOffen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const admin = benutzer.rolle === "ADMIN";

  // Produktentscheidung: Das Handy braucht nur den Kalender — ohne Hash startet der Kalender.
  useEffect(() => {
    if (window.matchMedia?.("(max-width: 767px)")?.matches && !location.hash) {
      location.hash = "#termine";
    }
  }, []);

  return (
    // Auf Desktop ist die Shell fixiert (kopf und Seitenleiste bleiben
    // stehen, main scrollt intern); mobil scrollt die Seite wie bisher.
    <div className="flex min-h-screen md:h-screen md:overflow-hidden">
      {/* Sidebar (Desktop) — schmaler (w-52 statt w-60), groessere Modulschrift
          (14px), Technik-Pro-Logo entfernt, einklappbar auf Symbol-Only (w-16)
          ueber den Button oben rechts (Nutzer-Wunsch 29.12.2026). */}
      <aside
        className={cx(
          "kein-druck vibrant sticky top-0 hidden h-screen flex-none flex-col border-r border-line md:flex",
          sidebarKlein ? "w-16" : "w-52",
        )}
      >
        <div
          className={cx(
            "flex items-center gap-2 px-4 pb-2.5 pt-3 text-base font-semibold tracking-tight",
            sidebarKlein && "justify-center px-1",
          )}
        >
          {!sidebarKlein && <span className="min-w-0 flex-1 truncate">HandwerksPro</span>}
          <button
            type="button"
            onClick={() => setSidebarKlein((k) => !k)}
            aria-label={sidebarKlein ? "Seitenleiste ausklappen" : "Seitenleiste einklappen"}
            title={sidebarKlein ? "Seitenleiste ausklappen" : "Seitenleiste einklappen (nur Symbole)"}
            className={cx(
              "inline-flex h-7 w-7 flex-none items-center justify-center rounded-lg text-muted os-spring hover:bg-surface-soft hover:text-ink",
              !sidebarKlein && "ml-auto",
            )}
          >
            {sidebarKlein ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
        <nav className={cx("flex-1 overflow-y-auto px-3", sidebarKlein && "px-1.5")} aria-label="Hauptnavigation">
          {NAV.map((gruppe) => (
            <div key={gruppe.gruppe} className="mb-2 mt-4">
              {!sidebarKlein && (
                <p className="px-2 pb-0.5 text-2xs font-semibold uppercase tracking-wider text-muted">
                  {gruppe.gruppe}
                </p>
              )}
              {gruppe.eintraege.map((e) => (
                <a
                  key={e.name}
                  href={`#${e.name}`}
                  onClick={() => setMenueOffen(false)}
                  aria-current={route.name === e.name ? "page" : undefined}
                  aria-label={sidebarKlein ? e.titel : undefined}
                  title={sidebarKlein ? e.titel : undefined}
                  className={cx(
                    "mb-0.5 flex items-center rounded-full px-2.5 py-2 text-base font-medium os-spring",
                    sidebarKlein ? "justify-center" : "gap-2",
                    route.name === e.name
                      ? "bg-accent text-[#100a02] shadow-[0_4px_16px_-4px_rgb(255_159_10/0.8)]"
                      : "text-ink-soft hover:bg-surface-soft",
                  )}
                >
                  <e.icon size={19} />
                  {!sidebarKlein && <span className="truncate">{e.titel}</span>}
                </a>
              ))}
            </div>
          ))}
        </nav>
        {/* Werkzeug-Gruppe lebt in der Hauptnavigation unter Logistik
            (Nutzer-Wunsch 29.12.2026) — kein eigener Block mehr unten. */}
        <div className="border-t border-line p-2.5">
          <div className={cx("flex items-center gap-1.5 px-1", sidebarKlein && "justify-center px-0")}>
            <Avatar name={benutzer.name} />
            {!sidebarKlein && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{benutzer.name}</p>
                <p className="text-2xs text-muted">{rolleLabel(benutzer.rolle)}</p>
              </div>
            )}
          </div>
          {/* Alle vier Symbole als Icons ganz unten — auch im Symbol-Modus
              (eingeklappt) bleiben sie erreichbar, sonst verliert man
              Suche/Abmelden/Einstellungen. */}
          <div className={cx("mt-2 flex items-center gap-1 px-1", sidebarKlein ? "flex-col justify-center px-0" : "justify-evenly")}>
            <IconButton label="Suchen (Strg+K)" icon={Search} onClick={() => setSucheOffen(true)} />
            <IconButton label="Abmelden" icon={LogOut} onClick={onLogout} />
            <a
              href="#einstellungen"
              aria-label="Einstellungen"
              title="Einstellungen"
              className={cx(
                "inline-flex h-9 w-9 flex-none items-center justify-center rounded-full os-spring",
                route.name === "einstellungen"
                  ? "bg-accent-soft text-accent-ink shadow-[0_0_16px_-4px_rgb(255_159_10/0.7)]"
                  : "text-muted hover:bg-surface-soft hover:text-ink",
              )}
            >
              <Settings size={17} />
            </a>
            <IconButton label="Details" icon={Info} onClick={() => setDetailsOffen(true)} />
          </div>
        </div>
      </aside>

      {/* Hauptbereich */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="kein-druck vibrant sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line px-3 md:px-5">
          <button
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted hover:bg-surface-soft md:hidden"
            aria-label="Navigation öffnen"
            onClick={() => setMenueOffen(true)}
          >
            <Menu size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold tracking-tight">{titel}</h1>
          </div>
          {offlineAnzahl > 0 && (
            <button
              type="button"
              onClick={async () => {
                setOfflineLade(true);
                await synchronisiere().catch(() => 0);
                setOfflineLade(false);
                setOfflineAnzahl(wartendeAnzahl());
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber/40 bg-amber-soft px-2.5 py-1.5 text-xs font-semibold text-amber-ink"
              title="Offline-Änderungen werden gesendet"
            >
              <WifiOff size={14} aria-hidden />
              {offlineAnzahl} offline
              <RefreshCw size={14} className={offlineLade ? "animate-spin" : ""} aria-hidden />
            </button>
          )}
          <IconButton label="Suchen (Strg+K)" icon={Search} onClick={() => setSucheOffen(true)} />
          <div className="hidden items-center gap-2 md:flex">
            <Avatar name={benutzer.name} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight">{benutzer.name}</p>
              <p className="truncate text-2xs leading-tight text-muted">{rolleLabel(benutzer.rolle)}</p>
            </div>
          </div>
        </header>

        {/* Der Hauptbereich ist ein Flex-Container: Ansichten fuellen die
            Resthoehe deterministisch (Kalender). Auf Desktop scrollt main
            intern (Kopf/Seitenleiste bleiben fix), mobil bleibt es wie
            bisher auf Seitenebene. */}
        <main className="flex min-h-0 flex-1 flex-col px-3 pb-28 pt-4 md:px-5 md:pb-8 md:overflow-y-auto">
          {demoModus && (
            <div className="mb-3 flex items-center gap-2 rounded-xl border border-accent/40 bg-accent-soft px-3 py-2 text-sm text-accent-ink">
              <FlaskConical size={15} className="flex-none" />
              <span className="min-w-0">
                <b>Demo-Modus aktiv</b> — es wird nichts Echtes gespeichert. Anmeldung:{" "}
                <b>demo&nbsp;/&nbsp;demo</b>.
              </span>
            </div>
          )}
          {BESCHREIBUNG[route.name] && (
            <p className="mb-3 text-sm text-muted">{BESCHREIBUNG[route.name]}</p>
          )}
          <Ansichten
            route={route}
            benutzer={benutzer}
            admin={admin}
            demoModus={demoModus}
            onDemoWechsel={setDemoModus}
          />
        </main>

        {/* Mobile-Bottom-Navigation — das Handy fokussiert auf den Kalender */}
        <nav
          className="kein-druck fixed inset-x-0 bottom-0 z-30 flex h-[calc(4rem+env(safe-area-inset-bottom,0px))] items-stretch justify-around border-t border-white/10 bg-surface/75 px-2 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-2xl md:hidden"
          aria-label="Schnellnavigation"
        >
          <a
            href="#termine"
            aria-current={route.name === "termine" ? "page" : undefined}
            className={cx(
              "flex flex-col items-center justify-center gap-0.5 px-5 text-2xs font-medium os-spring",
              route.name === "termine"
                ? "text-accent drop-shadow-[0_0_7px_rgb(255_159_10/0.9)]"
                : "text-muted",
            )}
          >
            <CalendarDays size={21} />
            Kalender
          </a>
          <button
            onClick={() => setSucheOffen(true)}
            className="flex flex-col items-center justify-center gap-0.5 px-4 text-2xs font-medium text-muted os-spring"
            aria-label="Suchen"
          >
            <Search size={21} />
            Suche
          </button>
          <button
            onClick={() => setMenueOffen(true)}
            className="flex flex-col items-center justify-center gap-0.5 px-4 text-2xs font-medium text-muted os-spring"
            aria-label="Mehr"
          >
            <MoreHorizontal size={21} />
            Mehr
          </button>
        </nav>

        {/* Mobile-Drawer */}
        {menueOffen && (
          <div className="fade-ein fixed inset-0 z-40 md:hidden">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setMenueOffen(false)} aria-hidden />
            <div className="vibrant sheet-ein absolute inset-y-0 left-0 w-72 overflow-y-auto border-r border-white/10 p-4 shadow-pop">
              <div className="mb-2.5 flex items-center gap-2 text-base font-semibold">
                <span className="glanz flex h-7 w-7 items-center justify-center rounded-[9px] bg-gradient-to-br from-[#ffb340] to-[#ff9f0a] text-[#100a02] shadow-[0_0_18px_-4px_rgb(255_159_10/0.8)]">
                  <HardHat size={14} />
                </span>
                HandwerksPro
              </div>
              {NAV.map((gruppe) => (
                <div key={gruppe.gruppe} className="mb-2 mt-4">
                  <p className="px-2 pb-0.5 text-2xs font-semibold uppercase tracking-wider text-muted">
                    {gruppe.gruppe}
                  </p>
                  {gruppe.eintraege.map((e) => (
                    <a
                      key={e.name}
                      href={`#${e.name}`}
                      onClick={() => setMenueOffen(false)}
                      className={cx(
                        "mb-0.5 flex items-center gap-2 rounded-full px-2.5 py-2 text-base font-medium os-spring",
                        route.name === e.name
                          ? "bg-accent text-[#100a02] shadow-[0_4px_16px_-4px_rgb(255_159_10/0.8)]"
                          : "text-ink-soft hover:bg-surface-soft",
                      )}
                    >
                      <e.icon size={19} />
                      {e.titel}
                    </a>
                  ))}
                </div>
              ))}
              <div className="border-t border-line pt-2.5">
                <div className="flex items-center gap-2 px-2">
                  <p className="flex-1 text-xs text-muted">
                    {benutzer.name} · {rolleLabel(benutzer.rolle)}
                  </p>
                </div>
                {/* Alle vier Symbole als Icons, nebeneinander, ganz unten. */}
                <div className="mt-2 flex items-center justify-evenly gap-1 px-2">
                  <IconButton
                    label="Suchen (Strg+K)"
                    icon={Search}
                    onClick={() => {
                      setMenueOffen(false);
                      setSucheOffen(true);
                    }}
                  />
                  <IconButton label="Abmelden" icon={LogOut} onClick={onLogout} />
                  <a
                    href="#einstellungen"
                    onClick={() => setMenueOffen(false)}
                    aria-label="Einstellungen"
                    title="Einstellungen"
                    className={cx(
                      "inline-flex h-9 w-9 flex-none items-center justify-center rounded-full os-spring",
                      route.name === "einstellungen"
                        ? "bg-accent-soft text-accent-ink"
                        : "text-muted hover:bg-surface-soft hover:text-ink",
                    )}
                  >
                    <Settings size={17} />
                  </a>
                  <IconButton
                    label="Details"
                    icon={Info}
                    onClick={() => {
                      setMenueOffen(false);
                      setDetailsOffen(true);
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <Dialog offen={detailsOffen} onSchliessen={() => setDetailsOffen(false)} titel="Details" breite="sm:max-w-md">
        <div className="space-y-3 text-sm leading-relaxed text-ink-soft">
          <p>
            HandwerksPro ist das Büro-Werkzeug für das Handwerk: Termine und Kalender, Kundenzettel,
            Rechnungen als Brief — samt E-Rechnung, PDF für den Fensterumschlag, Mahnwesen und
            Buchhaltung. E-Mail und Qwen4 übernehmen den Rest.
          </p>
          <p>
            Autor: Qwen — die KI, die diese Software Zeile für Zeile gebaut hat. Keine Installation
            zum Warten, kein Server zum Pflegen: einfach laufen lassen.
          </p>
          <p className="italic text-muted">
            „Ich hole mir die exakten DIN-5008-Maße für das Anschriftfeld, damit placement nicht
            geraten wird:"
          </p>
        </div>
      </Dialog>

      <GlobaleSuche offen={sucheOffen} onSchliessen={() => setSucheOffen(false)} />
    </div>
  );
}

function Ansichten({
  route,
  benutzer,
  admin,
  demoModus,
  onDemoWechsel,
}: {
  route: ReturnType<typeof useRoute>;
  benutzer: Benutzer;
  admin: boolean;
  demoModus?: boolean;
  onDemoWechsel?: (aktiv: boolean) => void;
}) {
  const props = { benutzer, query: route.query, admin, demoModus, onDemoWechsel };
  switch (route.name) {
    case "dashboard":
      return <DashboardView {...props} />;
    case "termine":
      return <KalenderView {...props} />;
    case "kunden":
      return <KundenView {...props} />;
    case "kontakte":
      return <KontakteView {...props} />;
    case "notizen":
      return <NotizenView {...props} />;
    case "lager":
      return <LagerView {...props} />;
    case "baustellen":
      return <BaustellenView {...props} />;
    case "rechnungen":
      return <RechnungenView {...props} />;
    case "buchhaltung":
      return <BuchhaltungView {...props} />;
    case "kassenbuch":
      return <KassenbuchView {...props} />;
    case "kasse":
      return <KasseView {...props} />;
    case "mahnwesen":
      return <MahnwesenView {...props} />;
    case "ki":
      return <KiView {...props} />;
    case "email":
      return <EmailView {...props} />;
    case "einstellungen":
      return <EinstellungenView {...props} />;
    default:
      return <p className="text-sm text-muted">Unbekannte Ansicht: {route.name}</p>;
  }
}

/* ---------------------------------------------------------------- Globale Suche */

interface Treffer {
  gruppe: string;
  titel: string;
  untertitel: string;
  ziel: string;
}

function GlobaleSuche({ offen, onSchliessen }: { offen: boolean; onSchliessen: () => void }) {
  const [frage, setFrage] = useState("");
  const debounced = useDebounced(frage, 250);
  const [treffer, setTreffer] = useState<Treffer[]>([]);
  const feld = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (offen) window.setTimeout(() => feld.current?.focus(), 50);
  }, [offen]);

  useEffect(() => {
    const begriff = debounced.trim().toLowerCase();
    if (begriff.length < 2) {
      setTreffer([]);
      return;
    }
    let lebt = true;
    (async () => {
      try {
        const heute = new Date();
        const vonD = new Date(heute.getTime() - 90 * 86400000); const von = `${vonD.getFullYear()}-${String(vonD.getMonth() + 1).padStart(2, "0")}-${String(vonD.getDate()).padStart(2, "0")}`;
        const bisD = new Date(heute.getTime() + 365 * 86400000); const bis = `${bisD.getFullYear()}-${String(bisD.getMonth() + 1).padStart(2, "0")}-${String(bisD.getDate()).padStart(2, "0")}`;
        const [kunden, rechnungen, termine, artikeln] = await Promise.all([
          api<Array<Record<string, string | number>>>("/api/kunden"),
          api<Array<Record<string, unknown>>>("/api/rechnungen"),
          api<Array<Record<string, unknown>>>(`/api/termine?von=${von}&bis=${bis}`),
          api<Array<Record<string, unknown>>>(
            `/api/lager/artikel?suche=${encodeURIComponent(debounced.trim())}`,
          ),
        ]);
        if (!lebt) return;
        const ergebnisse: Treffer[] = [];
        for (const k of kunden) {
          const name = `${k.vorname ?? ""} ${k.nachname ?? ""}`.trim();
          if (name.toLowerCase().includes(begriff) || String(k.ort ?? "").toLowerCase().includes(begriff)) {
            ergebnisse.push({
              gruppe: "Kunden",
              titel: name,
              untertitel: `${k.strasse ?? ""} ${k.plz ?? ""} ${k.ort ?? ""}`,
              ziel: `#kunden?q=${encodeURIComponent(name)}`,
            });
          }
        }
        for (const r of rechnungen) {
          const nummer = String(r.nummer ?? `Entwurf #${r.id}`);
          const kunde = `${r.kunde_vorname ?? ""} ${r.kunde_nachname ?? ""}`;
          if (nummer.toLowerCase().includes(begriff) || kunde.toLowerCase().includes(begriff)) {
            ergebnisse.push({
              gruppe: "Rechnungen",
              titel: `${nummer} · ${kunde}`,
              untertitel: String(r.status ?? ""),
              ziel: `#mahnwesen?fokus=${r.id}`,
            });
          }
        }
        for (const t of termine) {
          const kunde = `${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`;
          if (String(t.titel ?? "").toLowerCase().includes(begriff) || kunde.toLowerCase().includes(begriff)) {
            ergebnisse.push({
              gruppe: "Termine",
              titel: String(t.titel ?? ""),
              untertitel: `${String(t.beginn ?? "").slice(0, 10)} · ${kunde}`,
              ziel: `#termine?tag=${String(t.beginn ?? "").slice(0, 10)}`,
            });
          }
        }
        for (const a of artikeln) {
          const bez = String(a.bezeichnung ?? "");
          const sku = String(a.sku ?? "");
          if (bez.toLowerCase().includes(begriff) || sku.toLowerCase().includes(begriff)) {
            ergebnisse.push({
              gruppe: "Lager",
              titel: `${bez} · ${sku}`,
              untertitel: `Bestand ${Number(a.bestand ?? 0)}`,
              ziel: `#lager?q=${encodeURIComponent(bez)}`,
            });
          }
        }
        setTreffer(ergebnisse.slice(0, 12));
      } catch {
        /* Suche darf still scheitern */
      }
    })();
    return () => {
      lebt = false;
    };
  }, [debounced]);

  return (
    <Dialog offen={offen} onSchliessen={onSchliessen} titel="Schnellsuche" breite="sm:max-w-xl">
      <input
        ref={feld}
        className={eingabeKlasse}
        placeholder="Kunden, Rechnungen, Termine, Artikel suchen …"
        value={frage}
        onChange={(e) => setFrage(e.target.value)}
      />
      <div className="mt-3 max-h-72 overflow-y-auto">
        {treffer.length === 0 && debounced.trim().length >= 2 && (
          <p className="py-4 text-center text-sm text-muted">Keine Treffer.</p>
        )}
        {treffer.map((t, i) => (
          <button
            key={i}
            onClick={() => {
              location.hash = t.ziel.slice(1);
              onSchliessen();
            }}
            className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-surface-soft"
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-ink">{t.titel}</span>
              <span className="block truncate text-xs text-muted">{t.untertitel}</span>
            </span>
            <span className="flex-none rounded-full bg-surface-soft px-2 py-0.5 text-2xs text-muted">
              {t.gruppe}
            </span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}