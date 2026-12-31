/** E-Mail — Board nach Klassifikation, Detail-Ansicht, Antwort-Entwurf, Sendungen. */
import { useEffect, useState } from "react";
import {
  Ban,
  ChevronDown,
  ChevronUp,
  Eraser,
  Inbox,
  Mail,
  Megaphone,
  Pencil,
  ReceiptText,
  RefreshCw,
  Send,
  Trash2,
  Users,
} from "lucide-react";
import { api } from "../api";
import { datum } from "../format";
import { Button, Dialog, BestaetigungsDialog, Skeleton, StatusPill, cx, eingabeKlasse, useToast, Feld } from "../ui";
import type { AnsichtProps } from "./types";

interface MailZeile {
  id: number;
  von: string;
  betreff: string;
  empfangen_am: string;
  klassifikation: string;
  routung: string;
  gesperrt: number;
  erledigt: number;
}

interface Sendung {
  id: number;
  an: string;
  betreff: string;
  body: string;
  status: string;
  versuche: number;
  erstellt_am: string;
  gesendet_am: string | null;
}

/** Alle vier Kategorien als aufklappbare Blocks im Sendungen-Design
 *  (Nutzer-Wunsch 29.12.2026): gleiches Aussehen und gleiches Verhalten —
 *  Header mit Icon, Name, Zaehler und Chevron; Liste scrollt intern;
 *  Zeilen mit Pills und Aktions-Knoepfen wie bei den Sendungen. */
const KATEGORIEN: Array<{ wert: string; titel: string; icon: typeof Inbox }> = [
  { wert: "KUNDE", titel: "Kundenanfragen", icon: Users },
  { wert: "BUCHHALTUNG", titel: "Buchhaltung", icon: ReceiptText },
  { wert: "WERBUNG", titel: "Werbung", icon: Megaphone },
  { wert: "SONSTIGES", titel: "Sonstiges", icon: Inbox },
];

export default function EmailView(_props: AnsichtProps) {
  const toast = useToast();
  const [mails, setMails] = useState<MailZeile[]>([]);
  const [sendungen, setSendungen] = useState<Sendung[]>([]);
  const [laden, setLaden] = useState(true);
  const [syncLaeuft, setSyncLaeuft] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [editSendung, setEditSendung] = useState<Sendung | null>(null);
  const [sendeId, setSendeId] = useState<number | null>(null);
  const [purgeAnfrage, setPurgeAnfrage] = useState<{ wert: string; titel: string } | null>(null);
  // Sendungen-Block ist aufklappbar (Nutzer-Wunsch 29.12.2026): zugeklappt
  // spart Platz, aufgeklappt zeigt Entwuerfe/Sendungen mit Versand.
  const [sendungenOffen, setSendungenOffen] = useState(false);

  const neuLaden = () => {
    setLaden(true);
    Promise.all([api<MailZeile[]>("/api/email"), api<Sendung[]>("/api/email/sendungen")])
      .then(([m, s]) => {
        setMails(m);
        setSendungen(s);
      })
      .catch((e) => toast(e instanceof Error ? e.message : "E-Mail-Board konnte nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, []);

  useEffect(() => {
    if (detailId === null) return;
    api<Record<string, unknown>>(`/api/email/${detailId}`)
      .then(setDetail)
      .catch(() => setDetail(null));
  }, [detailId]);

  // Aufklapp-Zustand pro Kategorie (alles zugeklappt wie bei Sendungen).
  const [offenKategorien, setOffenKategorien] = useState<Record<string, boolean>>({});

  const synchronisieren = async () => {
    setSyncLaeuft(true);
    try {
      const r = await api<Record<string, unknown>>("/api/email/synchronisieren", "POST");
      toast(`Synchronisiert: ${JSON.stringify(r)}`);
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Sync fehlgeschlagen.", true);
    } finally {
      setSyncLaeuft(false);
    }
  };

  /** Eine Mail loeschen (Loeschknopf in der Werbung-Kategorie). */
  const deleteMail = async (id: number) => {
    try {
      await api<{ ok: boolean }>(`/api/email/${id}`, "DELETE");
      toast("Mail geloescht.");
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Loeschen fehlgeschlagen.", true);
    }
  };

  /** Spam-Knopf: Mail sperren (bleibt sichtbar, bekommt "Gesperrt"-Label). */
  const spamMail = async (id: number) => {
    try {
      await api<{ ok: boolean }>(`/api/email/${id}/spam`, "POST", {});
      toast("Mail gesperrt.");
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Sperren fehlgeschlagen.", true);
    }
  };

  /** Purge: komplette Kategorie loeschen — Knopf in JEDEM Block
   *  (einheitlich, Nutzer-Wunsch 29.12.2026). */
  const purgeKategorie = async (wert: string, titel: string) => {
    // App-Modal statt window.confirm (Browser kann es unterdrücken).
    setPurgeAnfrage({ wert, titel });
  };
  const purgeBestatigen = async () => {
    const anfrage = purgeAnfrage;
    setPurgeAnfrage(null);
    if (!anfrage) return;
    try {
      const r = await api<{ geloescht: number }>(`/api/email?kategorie=${anfrage.wert}`, "DELETE");
      toast(`${anfrage.titel} geleert: ${r.geloescht} Mails geloescht.`);
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Purge fehlgeschlagen.", true);
    }
  };

  /** Antwort-Knopf im Mail-Dialog: Entwurf anlegen und direkt zum
   *  Pruefen/Versand oeffnen (Nutzer-Wunsch 29.12.2026). */
  const antwortenMail = async (id: number) => {
    try {
      const r = await api<{ id: number }>(`/api/email/${id}/antwort-entwurf`, "POST");
      const s = await api<Sendung[]>("/api/email/sendungen");
      setSendungen(s);
      const gefunden = s.find((x) => x.id === r.id);
      setDetailId(null);
      setDetail(null);
      if (gefunden) setEditSendung(gefunden);
      toast("Antwort-Entwurf angelegt — bitte pruefen und senden.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Antwort-Entwurf fehlgeschlagen.", true);
    }
  };

  /** Entwurf ueber den SMTP-Absender versenden (bestehender Backend-Endpoint). */
  const sendeSendung = async (id: number) => {
    setSendeId(id);
    try {
      await api<{ ok: boolean }>(`/api/email/sendungen/${id}/senden`, "POST");
      toast("Sendung gesendet.");
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Versand fehlgeschlagen.", true);
    } finally {
      setSendeId(null);
    }
  };

  /** Sendung loeschen (Einheit: volle Funktionen in jedem Block). */
  const deleteSendung = async (id: number) => {
    try {
      await api<{ ok: boolean }>(`/api/email/sendungen/${id}`, "DELETE");
      toast("Sendung geloescht.");
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Loeschen fehlgeschlagen.", true);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Kopf im gleichen Kartendesign wie alle Blocks darunter (Konsistenz,
          Nutzer-Wunsch 29.12.2026): Hinweis + Synchronisieren in einer Karte. */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <div className="flex items-center gap-3 px-4 py-3.5">
          <Inbox size={14} className="flex-none text-muted" />
          <span className="min-w-0 flex-1 text-[12.5px] text-muted">
            Eingehende Mails werden gefiltert: Kundenstamm-Absender zu den Kundenanfragen, Promo-Woerter zur Werbung, Betreff Rechnung/Buchhaltung/Avis oder Whitelist-Absender zur Buchhaltung, alles andere zu Sonstiges.
          </span>
          <Button variante="sekundaer" icon={RefreshCw} lade={syncLaeuft} onClick={synchronisieren}>
            Synchronisieren
          </Button>
        </div>
      </section>

      {laden ? (
        <Skeleton anzahl={2} hoehe="h-40" />
      ) : (
        <>
          {/* Alle vier Kategorien als aufklappbare Blocks im Sendungen-
              Design (Nutzer-Wunsch 29.12.2026): gleiches Aussehen und
              gleiches Verhalten fuer Kundenanfragen, Buchhaltung,
              Werbung und Sonstiges. */}
          {KATEGORIEN.map((kat) => {
            const liste = mails.filter((m) => m.klassifikation.toUpperCase() === kat.wert);
            const offen = offenKategorien[kat.wert] ?? false;
            return (
              <section key={kat.wert} className="rounded-2xl border border-line bg-surface shadow-card">
                <div className="flex items-center">
                  <button
                    type="button"
                    onClick={() => setOffenKategorien((o) => ({ ...o, [kat.wert]: !o[kat.wert] }))}
                    aria-expanded={offen}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl px-4 py-3.5 text-left text-[15px] font-semibold tracking-tight os-spring hover:bg-surface-soft"
                  >
                    <kat.icon size={14} className="text-muted" /> {kat.titel}
                    <span className="rounded-full bg-surface-soft px-2 py-0.5 text-[11px] text-muted">{liste.length}</span>
                    {offen ? (
                      <ChevronUp size={16} className="ml-auto text-muted" />
                    ) : (
                      <ChevronDown size={16} className="ml-auto text-muted" />
                    )}
                  </button>
                  {/* Purge in JEDEM Block (einheitlich, Nutzer-Wunsch
                      29.12.2026): leert die komplette Kategorie. */}
                  {liste.length > 0 && (
                    <div className="flex-none pr-3">
                      <Button klein variante="sekundaer" icon={Eraser} onClick={() => purgeKategorie(kat.wert, kat.titel)}>
                        Purge
                      </Button>
                    </div>
                  )}
                </div>
                {offen && (
                  <div className="max-h-64 overflow-y-auto px-4 pb-3">
                    {liste.length === 0 ? (
                      <p className="py-2 text-[13px] text-muted">
                        {kat.wert === "SONSTIGES"
                          ? "Nichts Unsortiertes — jede Mail ist durch einen Filter gegangen."
                          : "Leer."}
                      </p>
                    ) : (
                      <ul className="divide-y divide-line">
                        {liste.map((m) => (
                          <li
                            key={m.id}
                            className={cx("flex items-center gap-3 py-2 text-[12.5px]", m.gesperrt === 1 && "opacity-60")}
                          >
                            <button onClick={() => setDetailId(m.id)} className="min-w-0 flex-1 truncate text-left">
                              <span className="font-medium">{m.betreff || "(ohne Betreff)"}</span>
                              <span className="text-muted"> · von {m.von} · {datum(m.empfangen_am)}</span>
                            </button>
                            {m.erledigt === 1 && (
                              <span className="flex-none rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                                Erledigt
                              </span>
                            )}
                            {m.gesperrt === 1 && (
                              <span className="flex-none rounded-full bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                                Gesperrt
                              </span>
                            )}
                            <Button klein icon={Mail} onClick={() => antwortenMail(m.id)}>
                              Antworten
                            </Button>
                            {/* Alle Funktionen in JEDEM Feld (einheitlich):
                                Loeschen und Spam fuer jede Kategorie, nicht
                                nur fuer die Werbung. */}
                            {m.gesperrt !== 1 && (
                              <>
                                <Button klein variante="sekundaer" icon={Trash2} onClick={() => deleteMail(m.id)}>
                                  Loeschen
                                </Button>
                                <Button klein variante="sekundaer" icon={Ban} onClick={() => spamMail(m.id)}>
                                  Spam
                                </Button>
                              </>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}

      {/* Sendungen: aufklappbarer Block (Nutzer-Wunsch 29.12.2026), Liste
          scrollt intern, damit nichts die Seite nach unten zieht. */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <button
          type="button"
          onClick={() => setSendungenOffen((o) => !o)}
          aria-expanded={sendungenOffen}
          className="flex w-full items-center gap-2 px-4 py-3.5 text-left text-[15px] font-semibold tracking-tight os-spring hover:bg-surface-soft rounded-2xl"
        >
          <Send size={14} className="text-accent" /> Sendungen
          <span className="rounded-full bg-surface-soft px-2 py-0.5 text-[11px] text-muted">{sendungen.length}</span>
          {sendungenOffen ? (
            <ChevronUp size={16} className="ml-auto text-muted" />
          ) : (
            <ChevronDown size={16} className="ml-auto text-muted" />
          )}
        </button>
        {sendungenOffen && (
        <div className="max-h-64 overflow-y-auto p-4 pt-1">
          {sendungen.length === 0 ? (
            <p className="text-[13px] text-muted">Keine Sendungen.</p>
          ) : (
            <ul className="divide-y divide-line">
              {sendungen.map((s) => (
                <li key={s.id} className="flex items-center gap-3 py-2 text-[12.5px]">
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{s.betreff}</span>
                    <span className="text-muted"> · an {s.an}</span>
                  </span>
                  <StatusPill status={s.status} />
                  <span className="text-muted">Versuche {s.versuche}</span>
                  {s.status !== "GESENDET" && (
                    <>
                      <Button klein variante="sekundaer" icon={Pencil} onClick={() => setEditSendung(s)}>
                        Bearbeiten
                      </Button>
                      <Button klein icon={Send} lade={sendeId === s.id} onClick={() => sendeSendung(s.id)}>
                        Senden
                      </Button>
                      <Button klein variante="sekundaer" icon={Trash2} onClick={() => deleteSendung(s.id)}>
                        Loeschen
                      </Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        )}
      </section>

      <MailDetail
        id={detailId}
        detail={detail}
        onSchliessen={() => {
          setDetailId(null);
          setDetail(null);
        }}
        onAntworten={antwortenMail}
      />

      {editSendung && (
        <SendungEditDialog
          sendung={editSendung}
          onSchliessen={() => setEditSendung(null)}
          onGespeichert={neuLaden}
        />
      )}

      <BestaetigungsDialog
        offen={!!purgeAnfrage}
        titel="Kategorie leeren?"
        text={purgeAnfrage ? `„${purgeAnfrage.titel}" wirklich komplett löschen?` : ""}
        bestaetigenLabel="Komplett löschen"
        gefahr
        onBestaetige={purgeBestatigen}
        onAbbrechen={() => setPurgeAnfrage(null)}
      />
    </div>
  );
}

/** Editier-Dialog fuer einen Entwurf (vor dem Versand): Empfaenger, Betreff, Text. */
function SendungEditDialog({
  sendung,
  onSchliessen,
  onGespeichert,
}: {
  sendung: Sendung;
  onSchliessen: () => void;
  onGespeichert: () => void;
}) {
  const toast = useToast();
  const [an, setAn] = useState(sendung.an);
  const [betreff, setBetreff] = useState(sendung.betreff);
  const [text, setText] = useState(sendung.body);
  const [speichert, setSpeichert] = useState(false);

  const speichern = async () => {
    if (!an.trim() || !betreff.trim()) {
      toast("Empfaenger und Betreff sind erforderlich.", true);
      return;
    }
    setSpeichert(true);
    try {
      await api(`/api/email/sendungen/${sendung.id}`, "PUT", {
        an: an.trim(),
        betreff: betreff.trim(),
        body: text,
      });
      toast("Entwurf gespeichert.");
      onSchliessen();
      onGespeichert();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setSpeichert(false);
    }
  };

  return (
    <Dialog offen onSchliessen={onSchliessen} titel="Entwurf bearbeiten" breite="sm:max-w-xl">
      <div className="flex flex-col gap-3">
        <Feld label="Empfänger">
          <input className={eingabeKlasse} value={an} onChange={(e) => setAn(e.target.value)} />
        </Feld>
        <Feld label="Betreff">
          <input className={eingabeKlasse} value={betreff} onChange={(e) => setBetreff(e.target.value)} />
        </Feld>
        <Feld label="Text">
          <textarea className={cx(eingabeKlasse, "min-h-32")} rows={8} value={text} onChange={(e) => setText(e.target.value)} />
        </Feld>
        <div className="flex justify-end gap-2">
          <Button variante="sekundaer" onClick={onSchliessen}>Abbrechen</Button>
          <Button lade={speichert} onClick={speichern}>Speichern</Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Mail-Detail-Dialog: gross und menschlich lesbar (Nutzer-Wunsch
 *  29.12.2026) — Kopf-Block, voller Text, grosser Antworten-Knopf. */
function MailDetail({
  id,
  detail,
  onSchliessen,
  onAntworten,
}: {
  id: number | null;
  detail: Record<string, unknown> | null;
  onSchliessen: () => void;
  onAntworten: (id: number) => void;
}) {
  if (id === null) return null;
  return (
    <Dialog offen onSchliessen={onSchliessen} titel="Mail" breite="sm:max-w-3xl">
      {!detail ? (
        <Skeleton anzahl={3} hoehe="h-16" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-line bg-surface-soft p-4">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate text-[16px] font-semibold tracking-tight">
                {String(detail.betreff) || "(ohne Betreff)"}
              </p>
              {Number(detail.erledigt) === 1 && (
                <span className="flex-none rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                  Erledigt
                </span>
              )}
            </div>
            <p className="mt-1.5 text-[12.5px] text-muted">Von: {String(detail.von)}</p>
            <p className="text-[12.5px] text-muted">Empfangen: {datum(String(detail.empfangen_am))}</p>
          </div>
          <pre className="max-h-[45vh] min-h-40 overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-surface p-4 text-[13.5px] leading-relaxed">
            {String(detail.body_text ?? "(kein Text)")}
          </pre>
          <div className="flex items-center gap-3">
            <Button icon={Mail} onClick={() => onAntworten(id)}>
              Antworten
            </Button>
            <span className="text-[11.5px] text-muted">
              Legt einen editierbaren Antwort-Entwurf an und oeffnet ihn zum Pruefen und Senden.
            </span>
          </div>
        </div>
      )}
    </Dialog>
  );
}
