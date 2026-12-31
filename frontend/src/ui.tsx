/** Design-Primitive: Buttons, Karten, Pills, Dialoge, Toasts, Eingaben, Empty-States. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Mail, Printer, X, type LucideIcon } from "lucide-react";
import { statusLabel, statusTon, type Ton } from "./labels";

export const cx = (...teile: Array<string | false | null | undefined>) =>
  teile.filter(Boolean).join(" ");

/* ---------------------------------------------------------------- Buttons */

const VARIANTE: Record<string, string> = {
  primaer:
    "glanz rounded-full bg-gradient-to-b from-[#ffb340] to-[#ff8a00] text-[#100a02] font-semibold shadow-[0_6px_20px_-6px_rgb(255_159_10/0.65),inset_0_1px_0_rgb(255_255_255/0.45)] hover:brightness-110",
  sekundaer:
    "glanz rounded-full bg-surface-soft text-ink border border-white/10 hover:bg-[#3b4d66]",
  geister: "rounded-full text-accent-ink hover:bg-surface-soft",
  gefahr:
    "glanz rounded-full bg-[#be123c] text-white font-semibold shadow-[0_6px_20px_-6px_rgb(190_18_60/0.6),inset_0_1px_0_rgb(255_255_255/0.35)] hover:brightness-110",
  bernstein:
    "glanz rounded-full bg-gradient-to-b from-[#ffd60a] to-[#ffb800] text-[#100a02] font-semibold shadow-[0_6px_20px_-6px_rgb(255_214_10/0.55),inset_0_1px_0_rgb(255_255_255/0.4)] hover:brightness-110",
};

export function Button({
  variante = "primaer",
  klein,
  icon: Icon,
  lade,
  children,
  className,
  ...rest
}: {
  variante?: keyof typeof VARIANTE;
  klein?: boolean;
  icon?: LucideIcon;
  lade?: boolean;
  children?: ReactNode;
  className?: string;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || lade}
      className={cx(
        "inline-flex items-center justify-center gap-2 font-medium os-spring",
        klein ? "h-9 px-3.5 text-sm" : "h-10 px-5 text-sm",
        VARIANTE[variante],
        rest.disabled || lade ? "opacity-50 cursor-default" : "cursor-pointer",
        className,
      )}
    >
      {lade ? <Punkte /> : Icon ? <Icon size={klein ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  icon: Icon,
  aktiv,
  ...rest
}: {
  label: string;
  icon: LucideIcon;
  aktiv?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex h-9 w-9 items-center justify-center rounded-full os-spring",
        aktiv
          ? "bg-accent-soft text-accent-ink shadow-[0_0_16px_-4px_rgb(255_159_10/0.7)]"
          : "text-muted hover:bg-surface-soft hover:text-ink",
      )}
    >
      <Icon size={17} />
    </button>
  );
}

function Punkte() {
  return (
    <span className="flex gap-1" aria-hidden>
      <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
      <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse [animation-delay:120ms]" />
      <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse [animation-delay:240ms]" />
    </span>
  );
}

/* ---------------------------------------------------------------- Karten */

export function Karte({
  titel,
  aktionen,
  children,
  className,
}: {
  titel?: ReactNode;
  aktionen?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("rounded-2xl bg-surface border border-line shadow-card", className)}>
      {(titel || aktionen) && (
        <header className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
          <h2 className="text-base font-semibold tracking-tight text-ink">{titel}</h2>
          {aktionen && <div className="flex items-center gap-2">{aktionen}</div>}
        </header>
      )}
      <div className={cx(titel || aktionen ? "px-4 pb-4 pt-4" : "p-4")}>{children}</div>
    </section>
  );
}

/* ---------------------------------------------------------------- Pills & Ampel */

const TON: Record<Ton, string> = {
  success: "bg-success-soft text-success",
  warn: "bg-amber-soft text-amber",
  danger: "bg-danger-soft text-danger",
  info: "bg-accent-soft text-accent-ink",
  neutral: "bg-surface-soft text-muted",
};

export function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        TON[statusTon(status)],
      )}
    >
      {statusLabel(status)}
    </span>
  );
}

export function AmpelDot({ farbe, text }: { farbe: string; text?: boolean }) {
  const f = String(farbe ?? "").toLowerCase();
  const farbeKlasse = f === "gruen" ? "bg-success" : f === "gelb" ? "bg-amber" : "bg-danger";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cx("h-2.5 w-2.5 rounded-full flex-none", farbeKlasse)} aria-hidden />
      {text && <span className="text-xs text-muted">{statusLabel(f)}</span>}
    </span>
  );
}

/* ---------------------------------------------------------------- Eingaben */

export const eingabeKlasse =
  "w-full min-h-11 rounded-xl border border-line bg-surface-soft px-3 py-2 text-sm text-ink placeholder:text-muted transition-[border-color,box-shadow] duration-150 focus:border-accent focus:outline-none focus:ring-2 focus:ring-[color:var(--ring)]";

/** Feld mit Beschriftung: das Label steht immer als Chip auf der Oberkante
 *  des Feldes (styles.css `.feld-label`) — kein Gehoben-/Fokus-Zustand, kein
 *  Überdecken von Text. Das eigentliche Eingabeelement bekommt ein
 *  aria-label, damit Screenreader es ohne sichtbare Label-Logik finden. */
export function Feld({
  label,
  hinweis,
  children,
  className,
}: {
  label: ReactNode;
  hinweis?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const huelle = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = huelle.current;
    if (!el) return;
    const feld = el.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "input, textarea, select",
    );
    if (feld && !feld.getAttribute("aria-label") && typeof label === "string") {
      feld.setAttribute("aria-label", label);
    }
  }, [children, label]);

  return (
    <div ref={huelle} className={cx("feld flex flex-col", className)}>
      <span className="feld-label" aria-hidden="true">
        {label}
      </span>
      {children}
      {hinweis && <span className="mt-1 text-2xs font-normal text-muted">{hinweis}</span>}
    </div>
  );
}

export function Segmented({
  optionen,
  wert,
  onWaehle,
  ariaLabel,
}: {
  optionen: Array<{ wert: string; titel: ReactNode }>;
  wert: string;
  onWaehle: (wert: string) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex rounded-xl border border-line bg-surface-soft/80 p-0.5 backdrop-blur"
    >
      {optionen.map((o) => (
        <button
          key={o.wert}
          type="button"
          aria-pressed={wert === o.wert}
          onClick={() => onWaehle(o.wert)}
          className={cx(
            "rounded-[10px] px-3 h-9 text-sm font-medium os-spring cursor-pointer",
            wert === o.wert
              ? "bg-accent text-[#100a02] shadow-[0_2px_10px_-2px_rgb(255_159_10/0.7)]"
              : "text-muted hover:text-ink",
          )}
        >
          {o.titel}
        </button>
      ))}
    </div>
  );
}

/** Kippschalter (An/Aus) — barrierefrei (role="switch"), optisch wie der Rest
 *  der Bedienelemente (Accent-Farbe when an, gedimmt wenn disabled). */
export function Schalter({
  aktiv,
  onChange,
  label,
  disabled,
}: {
  aktiv: boolean;
  onChange: (aktiv: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={aktiv}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!aktiv)}
      className={cx(
        "relative inline-flex h-6 w-11 flex-none items-center rounded-full os-spring",
        aktiv
          ? "bg-accent shadow-[0_2px_10px_-2px_rgb(255_159_10/0.7)]"
          : "border border-white/10 bg-surface-soft",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <span
        aria-hidden
        className={cx(
          "inline-block h-4 w-4 rounded-full bg-white shadow os-spring",
          aktiv ? "translate-x-6" : "translate-x-1",
        )}
      />
    </button>
  );
}

/* ---------------------------------------------------------------- Dialog & Bestätigung */

export function Dialog({
  offen,
  onSchliessen,
  titel,
  children,
  breite = "sm:max-w-lg",
}: {
  offen: boolean;
  onSchliessen: () => void;
  titel: ReactNode;
  children: ReactNode;
  breite?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titelId = useRef(`dialog-${Math.random().toString(36).slice(2, 9)}`).current;
  useEffect(() => {
    if (!offen) return;
    const vorher = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const fokusierbar = panel?.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    (fokusierbar ?? panel)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSchliessen();
      if (e.key === "Tab" && panel) {
        const liste = [...panel.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        )].filter((el) => !el.hasAttribute("disabled"));
        if (liste.length === 0) return;
        const erstes = liste[0];
        const letztes = liste[liste.length - 1];
        if (e.shiftKey && document.activeElement === erstes) {
          e.preventDefault();
          letztes.focus();
        } else if (!e.shiftKey && document.activeElement === letztes) {
          e.preventDefault();
          erstes.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      vorher?.focus?.();
    };
  }, [offen, onSchliessen]);
  if (!offen) return null;
  return (
    <div className="fade-ein fixed inset-0 z-50 flex items-end sm:items-center justify-center kein-druck" role="dialog" aria-modal="true" aria-labelledby={titelId}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onSchliessen} aria-hidden />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cx(
          "sheet-ein vibrant relative w-full max-h-[calc(88vh-env(safe-area-inset-bottom,0px))] overflow-auto rounded-t-3xl sm:rounded-3xl bg-surface/85 border border-line shadow-pop p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]",
          breite,
        )}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden />
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id={titelId} className="text-base font-semibold tracking-tight">{titel}</h2>
          <IconButton label="Schließen" icon={X} onClick={onSchliessen} />
        </div>
        {children}
      </div>
    </div>
  );
}

export function BestaetigungsDialog({
  offen,
  titel,
  text,
  bestaetigenLabel = "Bestätigen",
  gefahr,
  lade,
  onBestaetige,
  onAbbrechen,
}: {
  offen: boolean;
  titel: string;
  text: ReactNode;
  bestaetigenLabel?: string;
  gefahr?: boolean;
  lade?: boolean;
  onBestaetige: () => void;
  onAbbrechen: () => void;
}) {
  return (
    <Dialog offen={offen} onSchliessen={onAbbrechen} titel={titel} breite="sm:max-w-md">
      <p className="text-sm text-ink-soft">{text}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variante="sekundaer" onClick={onAbbrechen}>
          Abbrechen
        </Button>
        <Button variante={gefahr ? "gefahr" : "primaer"} lade={lade} onClick={onBestaetige}>
          {bestaetigenLabel}
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * Auswahl beim Drucken einer Rechnung oder Mahnung: als PDF per E-Mail senden
 * oder als Papier an den Drucker uebergeben.
 */
export function DruckauswahlDialog({
  offen,
  onSchliessen,
  titel,
  text,
  lade,
  onPdfEmail,
  onPapier,
}: {
  offen: boolean;
  onSchliessen: () => void;
  titel: string;
  text: ReactNode;
  lade?: boolean;
  onPdfEmail: () => void;
  onPapier: () => void;
}) {
  return (
    <Dialog offen={offen} onSchliessen={onSchliessen} titel={titel} breite="sm:max-w-md">
      <p className="text-sm text-ink-soft">{text}</p>
      <div className="mt-5 flex flex-col gap-2">
        <Button icon={Mail} lade={lade} onClick={onPdfEmail}>
          Als PDF per E-Mail senden
        </Button>
        <Button variante="sekundaer" icon={Printer} lade={lade} onClick={onPapier}>
          Als Papier an den Drucker
        </Button>
      </div>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Toasts */

const ToastContext = createContext<(text: string, fehler?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Array<{ id: number; text: string; fehler: boolean }>>([]);
  const zaehler = useRef(0);
  const zeige = useCallback((text: string, fehler = false) => {
    const id = ++zaehler.current;
    setToasts((t) => [...t, { id, text, fehler }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <ToastContext.Provider value={zeige}>
      {children}
      <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] right-4 z-[70] flex w-[min(92vw,380px)] flex-col gap-2 kein-druck md:bottom-4" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              "glanz sheet-ein rounded-2xl border px-4 py-3 text-sm shadow-pop backdrop-blur-xl",
              t.fehler
                ? "border-danger/40 bg-danger-soft/90 text-danger"
                : "border-white/10 bg-surface/90 text-ink",
            )}
          >
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ---------------------------------------------------------------- Leerzustände & Ladeanzeigen */

export function Leerzustand({
  icon: Icon,
  titel,
  text,
  aktion,
}: {
  icon: LucideIcon;
  titel: string;
  text: string;
  aktion?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line bg-surface-soft px-6 py-10 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface border border-line text-muted">
        <Icon size={20} />
      </span>
      <p className="text-sm font-semibold text-ink">{titel}</p>
      <p className="max-w-sm text-sm text-muted">{text}</p>
      {aktion && <div className="mt-2">{aktion}</div>}
    </div>
  );
}

export function Skeleton({ anzahl = 3, hoehe = "h-16" }: { anzahl?: number; hoehe?: string }) {
  return (
    <div className="flex flex-col gap-3" aria-hidden>
      {Array.from({ length: anzahl }).map((_, i) => (
        <div key={i} className={cx("rounded-2xl bg-surface-soft animate-pulse", hoehe)} />
      ))}
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const teile = String(name ?? "").trim().split(/\s+/);
  const kuerzel = (teile[0]?.[0] ?? "") + (teile[1]?.[0] ?? "");
  return (
    <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-gradient-to-br from-accent to-amber text-sm font-semibold text-[#100a02]">
      {kuerzel.toUpperCase()}
    </span>
  );
}

/* ---------------------------------------------------------------- Hooks */

export function useDebounced<T>(wert: T, ms = 250): T {
  const [abgewartet, setAbgewartet] = useState(wert);
  useEffect(() => {
    const t = window.setTimeout(() => setAbgewartet(wert), ms);
    return () => window.clearTimeout(t);
  }, [wert, ms]);
  return abgewartet;
}