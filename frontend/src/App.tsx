/** HandwerksPro — App-Shell: Theme, Login, Navigation, globale Suche. */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BellRing,
  CalendarDays,
  FileText,
  HardHat,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Moon,
  MoreHorizontal,
  Search,
  Settings,
  Sparkles,
  Sun,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { api, setSitzungVerloren, type Benutzer } from "./api";
import { navigate, useRoute } from "./router";
import { rolleLabel } from "./labels";
import { datumLang } from "./format";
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
import RechnungenView from "./views/Rechnungen";
import BuchhaltungView from "./views/Buchhaltung";
import MahnwesenView from "./views/Mahnwesen";
import KiView from "./views/Ki";
import EmailView from "./views/Email";
import EinstellungenView from "./views/Einstellungen";

type Theme = "hell" | "dunkel";
type Dichte = "komfortabel" | "kompakt";

const NAV: Array<{ gruppe: string; eintraege: Array<{ name: string; titel: string; icon: LucideIcon }> }> = [
  { gruppe: "Übersicht", eintraege: [{ name: "dashboard", titel: "Dashboard", icon: LayoutDashboard }] },
  {
    gruppe: "Planung",
    eintraege: [
      { name: "termine", titel: "Kalender", icon: CalendarDays },
      { name: "email", titel: "E-Mail", icon: Mail },
    ],
  },
  { gruppe: "Stammdaten", eintraege: [{ name: "kunden", titel: "Kunden", icon: Users }] },
  {
    gruppe: "Finanzen",
    eintraege: [
      { name: "rechnungen", titel: "Rechnungen", icon: FileText },
      { name: "buchhaltung", titel: "Buchhaltung", icon: Wallet },
      { name: "mahnwesen", titel: "Mahnwesen", icon: BellRing },
    ],
  },
  {
    gruppe: "Werkzeug",
    eintraege: [
      { name: "ki", titel: "KI-Assistent", icon: Sparkles },
      { name: "einstellungen", titel: "Einstellungen", icon: Settings },
    ],
  },
];
const TITEL: Record<string, string> = Object.fromEntries(
  NAV.flatMap((g) => g.eintraege.map((e) => [e.name, e.titel])),
);

function themeInit(): Theme {
  try {
    const g = localStorage.getItem("hp-theme");
    if (g === "dark" || g === "light") return g === "dark" ? "dunkel" : "hell";
  } catch {
    /* Storage blockiert */
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dunkel" : "hell";
}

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
  const [theme, setTheme] = useState<Theme>(themeInit);
  const [dichte, setDichte] = useState<Dichte>(dichteInit);

  useEffect(() => {
    document.documentElement.dataset.theme = theme === "dunkel" ? "dark" : "light";
    try {
      localStorage.setItem("hp-theme", theme === "dunkel" ? "dark" : "light");
    } catch {
      /* egal */
    }
  }, [theme]);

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
          theme={theme}
          setTheme={setTheme}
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
  const [name, setName] = useState("");
  const [passwort, setPasswort] = useState("");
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
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-line shadow-pop md:grid-cols-2">
        <div className="hidden flex-col justify-between bg-gradient-to-br from-accent to-[#083a6b] p-8 text-white md:flex">
          <div className="flex items-center gap-2 text-[15px] font-semibold">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15">
              <HardHat size={17} />
            </span>
            HandwerksPro
          </div>
          <div>
            <p className="text-2xl font-semibold leading-snug tracking-tight">
              Vom Termin zur bezahlten Rechnung — in einem Rutsch.
            </p>
            <ul className="mt-5 space-y-2 text-sm text-white/85">
              <li>• Kalender als Startbildschirm mit Ampelsystem</li>
              <li>• Rechnung schreiben, finalisieren, drucken</li>
              <li>• Buchhaltung gleicht Zahlungen automatisch ab</li>
            </ul>
          </div>
          <p className="text-xs text-white/60">Selbst gehostet auf Ihrem NAS — Ihre Daten bleiben bei Ihnen.</p>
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
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Feld>
          <Feld label="Passwort">
            <input
              className={eingabeKlasse}
              type="password"
              autoComplete="current-password"
              required
              value={passwort}
              onChange={(e) => setPasswort(e.target.value)}
            />
          </Feld>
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
  theme,
  setTheme,
  dichte,
  setDichte,
  onLogout,
}: {
  benutzer: Benutzer;
  theme: Theme;
  setTheme: (t: Theme) => void;
  dichte: Dichte;
  setDichte: (d: Dichte) => void;
  onLogout: () => void;
}) {
  const route = useRoute();
  const [menueOffen, setMenueOffen] = useState(false);
  const [sucheOffen, setSucheOffen] = useState(false);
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
  const heute = new Date();

  // Produktentscheidung: Das Handy braucht nur den Kalender — ohne Hash startet der Kalender.
  useEffect(() => {
    if (window.matchMedia?.("(max-width: 767px)")?.matches && !location.hash) {
      location.hash = "#termine";
    }
  }, []);

  return (
    <div className="flex min-h-screen">
      {/* Sidebar (Desktop) */}
      <aside className="kein-druck sticky top-0 hidden h-screen w-60 flex-none flex-col border-r border-line bg-surface md:flex">
        <div className="flex items-center gap-2 px-4 pb-4 pt-5 text-[15px] font-semibold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-amber text-white">
            <HardHat size={16} />
          </span>
          HandwerksPro
        </div>
        <nav className="flex-1 overflow-y-auto px-3" aria-label="Hauptnavigation">
          {NAV.map((gruppe) => (
            <div key={gruppe.gruppe} className="mb-4">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                {gruppe.gruppe}
              </p>
              {gruppe.eintraege.map((e) => (
                <a
                  key={e.name}
                  href={`#${e.name}`}
                  onClick={() => setMenueOffen(false)}
                  aria-current={route.name === e.name ? "page" : undefined}
                  className={cx(
                    "mb-0.5 flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium transition",
                    route.name === e.name
                      ? "bg-accent text-white shadow-sm"
                      : "text-ink-soft hover:bg-surface-soft",
                  )}
                >
                  <e.icon size={16} />
                  {e.titel}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="border-t border-line p-3">
          <div className="flex items-center gap-2.5 px-1">
            <Avatar name={benutzer.name} />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold">{benutzer.name}</p>
              <p className="text-[11px] text-muted">{rolleLabel(benutzer.rolle)}</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Hauptbereich */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="kein-druck sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur md:px-5">
          <button
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted hover:bg-surface-soft md:hidden"
            aria-label="Navigation öffnen"
            onClick={() => setMenueOffen(true)}
          >
            <Menu size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[16px] font-semibold tracking-tight">{titel}</h1>
            <p className="hidden text-[11.5px] text-muted sm:block">{datumLang(heute)}</p>
          </div>
          <IconButton label="Suchen (Strg+K)" icon={Search} onClick={() => setSucheOffen(true)} />
          <IconButton
            label={theme === "dunkel" ? "Hell-Modus" : "Dunkel-Modus"}
            icon={theme === "dunkel" ? Sun : Moon}
            onClick={() => setTheme(theme === "dunkel" ? "hell" : "dunkel")}
          />
          <IconButton label="Abmelden" icon={LogOut} onClick={onLogout} />
        </header>

        <main className="flex-1 px-3 pb-24 pt-4 md:px-5 md:pb-8">
          <Ansichten route={route} benutzer={benutzer} admin={admin} />
        </main>

        {/* Mobile-Bottom-Navigation — das Handy fokussiert auf den Kalender */}
        <nav
          className="kein-druck fixed inset-x-0 bottom-0 z-30 flex h-16 items-center gap-2 border-t border-line bg-surface/95 px-3 backdrop-blur md:hidden"
          aria-label="Schnellnavigation"
        >
          <a
            href="#termine"
            aria-current={route.name === "termine" ? "page" : undefined}
            className={cx(
              "flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl text-[13px] font-semibold transition",
              route.name === "termine"
                ? "bg-accent text-white shadow-sm"
                : "bg-surface-soft text-ink",
            )}
          >
            <CalendarDays size={17} />
            Kalender
          </a>
          <button
            onClick={() => setSucheOffen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-soft text-ink"
            aria-label="Suchen"
          >
            <Search size={17} />
          </button>
          <button
            onClick={() => setMenueOffen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-soft text-ink"
            aria-label="Mehr"
          >
            <MoreHorizontal size={17} />
          </button>
        </nav>

        {/* Mobile-Drawer */}
        {menueOffen && (
          <div className="fixed inset-0 z-40 md:hidden">
            <div className="absolute inset-0 bg-black/45" onClick={() => setMenueOffen(false)} aria-hidden />
            <div className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-surface p-4 shadow-pop">
              <div className="mb-4 flex items-center gap-2 text-[15px] font-semibold">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-amber text-white">
                  <HardHat size={16} />
                </span>
                HandwerksPro
              </div>
              {NAV.map((gruppe) => (
                <div key={gruppe.gruppe} className="mb-4">
                  <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {gruppe.gruppe}
                  </p>
                  {gruppe.eintraege.map((e) => (
                    <a
                      key={e.name}
                      href={`#${e.name}`}
                      onClick={() => setMenueOffen(false)}
                      className={cx(
                        "mb-0.5 flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium",
                        route.name === e.name ? "bg-accent text-white" : "text-ink-soft hover:bg-surface-soft",
                      )}
                    >
                      <e.icon size={16} />
                      {e.titel}
                    </a>
                  ))}
                </div>
              ))}
              <div className="border-t border-line pt-3">
                <p className="px-2 text-[12px] text-muted">
                  {benutzer.name} · {rolleLabel(benutzer.rolle)}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      <GlobaleSuche offen={sucheOffen} onSchliessen={() => setSucheOffen(false)} />
    </div>
  );
}

function Ansichten({
  route,
  benutzer,
  admin,
}: {
  route: ReturnType<typeof useRoute>;
  benutzer: Benutzer;
  admin: boolean;
}) {
  const props = { benutzer, query: route.query, admin };
  switch (route.name) {
    case "dashboard":
      return <DashboardView {...props} />;
    case "termine":
      return <KalenderView {...props} />;
    case "kunden":
      return <KundenView {...props} />;
    case "rechnungen":
      return <RechnungenView {...props} />;
    case "buchhaltung":
      return <BuchhaltungView {...props} />;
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
        const von = new Date(heute.getTime() - 90 * 86400000).toISOString().slice(0, 10);
        const bis = new Date(heute.getTime() + 365 * 86400000).toISOString().slice(0, 10);
        const [kunden, rechnungen, termine] = await Promise.all([
          api<Array<Record<string, string | number>>>("/api/kunden"),
          api<Array<Record<string, unknown>>>("/api/rechnungen"),
          api<Array<Record<string, unknown>>>(`/api/termine?von=${von}&bis=${bis}`),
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
              ziel: `#rechnungen?fokus=${r.id}`,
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
        placeholder="Kunden, Rechnungen, Termine suchen …"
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
              <span className="block truncate text-[12px] text-muted">{t.untertitel}</span>
            </span>
            <span className="flex-none rounded-full bg-surface-soft px-2 py-0.5 text-[11px] text-muted">
              {t.gruppe}
            </span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}