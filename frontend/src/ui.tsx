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
import { X, type LucideIcon } from "lucide-react";
import { statusLabel, statusTon, type Ton } from "./labels";

export const cx = (...teile: Array<string | false | null | undefined>) =>
  teile.filter(Boolean).join(" ");

/* ---------------------------------------------------------------- Buttons */

const VARIANTE: Record<string, string> = {
  primaer: "bg-accent text-white hover:brightness-110 active:brightness-95 shadow-sm",
  sekundaer: "bg-surface-soft text-ink border border-line hover:bg-bg-soft",
  geister: "bg-transparent text-ink-soft hover:bg-surface-soft",
  gefahr: "bg-danger text-white hover:brightness-110",
  bernstein: "bg-amber text-white hover:brightness-110",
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
        "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition",
        klein ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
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
        "inline-flex h-9 w-9 items-center justify-center rounded-xl transition",
        aktiv ? "bg-accent-soft text-accent-ink" : "text-muted hover:bg-surface-soft hover:text-ink",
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
          <h2 className="text-[15px] font-semibold tracking-tight text-ink">{titel}</h2>
          {aktionen && <div className="flex items-center gap-2">{aktionen}</div>}
        </header>
      )}
      <div className={cx(titel || aktionen ? "px-4 pb-4 pt-3" : "p-4")}>{children}</div>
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
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap",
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
      {text && <span className="text-[12px] text-muted">{statusLabel(f)}</span>}
    </span>
  );
}

/* ---------------------------------------------------------------- Eingaben */

export const eingabeKlasse =
  "w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted transition focus:border-accent focus:outline-none focus:ring-2 focus:ring-[color:var(--ring)]";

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
  return (
    <label className={cx("flex flex-col gap-1.5 text-[12px] font-medium text-muted", className)}>
      {label}
      {children}
      {hinweis && <span className="text-[11px] font-normal text-muted">{hinweis}</span>}
    </label>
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
    <div role="group" aria-label={ariaLabel} className="inline-flex rounded-xl border border-line bg-bg-soft p-1">
      {optionen.map((o) => (
        <button
          key={o.wert}
          type="button"
          aria-pressed={wert === o.wert}
          onClick={() => onWaehle(o.wert)}
          className={cx(
            "rounded-lg px-3 h-8 text-[13px] font-medium transition cursor-pointer",
            wert === o.wert ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink",
          )}
        >
          {o.titel}
        </button>
      ))}
    </div>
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
  useEffect(() => {
    if (!offen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSchliessen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [offen, onSchliessen]);
  if (!offen) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center kein-druck" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/45" onClick={onSchliessen} aria-hidden />
      <div
        className={cx(
          "relative w-full max-h-[88vh] overflow-auto rounded-t-2xl sm:rounded-2xl bg-surface border border-line shadow-pop p-5",
          breite,
        )}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-[16px] font-semibold tracking-tight">{titel}</h2>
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
      <div className="fixed bottom-4 right-4 z-[70] flex w-[min(92vw,380px)] flex-col gap-2 kein-druck" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              "rounded-xl border px-4 py-3 text-sm shadow-pop",
              t.fehler ? "border-danger/40 bg-danger-soft text-danger" : "border-line bg-surface text-ink",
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
      <p className="max-w-sm text-[13px] text-muted">{text}</p>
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
    <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-gradient-to-br from-accent to-amber text-[13px] font-semibold text-white">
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