/** E-Mail — Board nach Klassifikation, Detail-Ansicht, Antwort-Entwurf, Sendungen. */
import { useEffect, useState } from "react";
import { Ban, ChevronDown, ChevronUp, Eraser, Inbox, Mail, Pencil, RefreshCw, Send, Trash2 } from "lucide-react";
import { api } from "../api";
import { datum } from "../format";
import { Button, Dialog, IconButton, Skeleton, StatusPill, cx, eingabeKlasse, useToast, Feld } from "../ui";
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

const SPALTEN: Array<{ wert: string; titel: string }> = [
  { wert: "KUNDE", titel: "Kundenanfragen" },
  { wert: "BUCHHALTUNG", titel: "Buchhaltung" },
  { wert: "WERBUNG", titel: "Werbung" },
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

  const sonstiges = mails.filter((m) => m.klassifikation.toUpperCase() === "SONSTIGES");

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

  /** Purge: komplette Werbung loeschen (Knopf neben dem Wort "Werbung"). */
  const purgeWerbung = async () => {
    if (!window.confirm("Wirklich die komplette Werbung loeschen?")) return;
    try {
      const r = await api<{ geloescht: number }>("/api/email?kategorie=WERBUNG", "DELETE");
      toast(`Werbung geleert: ${r.geloescht} Mails geloescht.`);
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

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-[12.5px] text-muted">
          Eingehende Mails werden gefiltert: Absender aus dem Kundenstamm landen bei den Kundenanfragen, Promo-Woerter bei der Werbung, Betreff „Rechnung/Buchhaltung/Avis" oder die Buchhaltungs-Whitelist bei der Buchhaltung — alles andere sammelt sich unten in Sonstiges.
        </span>
        <Button variante="sekundaer" icon={RefreshCw} lade={syncLaeuft} onClick={synchronisieren}>
          Synchronisieren
        </Button>
      </div>

      {laden ? (
        <Skeleton anzahl={2} hoehe="h-40" />
      ) : (
        <>
          {/* Obere Haelfte: die drei Filter-Kategorien als grosse Kacheln
              (Nutzer-Wunsch 29.12.2026). */}
          <div className="grid gap-3 md:h-[45vh] md:grid-cols-3">
            {SPALTEN.map((spalte) => {
              const liste = mails.filter((m) => m.klassifikation.toUpperCase() === spalte.wert);
              return (
                <section
                  key={spalte.wert}
                  className="flex min-h-40 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card"
                >
                  <h2 className="flex items-center gap-2 px-4 pt-4 text-[14px] font-semibold tracking-tight">
                    <Inbox size={14} className="text-muted" /> {spalte.titel}
                    <span className="rounded-full bg-surface-soft px-2 py-0.5 text-[11px] text-muted">{liste.length}</span>
                    {/* Purge-Knopf direkt neben dem Kategorie-Wort: loescht
                        die komplette Werbung (Nutzer-Wunsch 29.12.2026). */}
                    {spalte.wert === "WERBUNG" && liste.length > 0 && (
                      <Button klein variante="sekundaer" icon={Eraser} onClick={purgeWerbung}>
                        Purge
                      </Button>
                    )}
                  </h2>
                  <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
                    {liste.length === 0 ? (
                      <p className="px-1 py-3 text-[12.5px] text-muted">Leer.</p>
                    ) : (
                      liste.map((m) => (
                        <div
                          key={m.id}
                          className={cx(
                            "flex items-center gap-1 rounded-xl border border-line bg-surface-soft px-3 py-2",
                            m.gesperrt === 1 && "opacity-60",
                          )}
                        >
                          <button onClick={() => setDetailId(m.id)} className="min-w-0 flex-1 text-left">
                            <span className="block truncate text-[12.5px] font-semibold">{m.betreff || "(ohne Betreff)"}</span>
                            <span className="block truncate text-[11.5px] text-muted">
                              {m.von} · {datum(m.empfangen_am)}
                            </span>
                          </button>
                          {m.erledigt === 1 && (
                            <span className="flex-none rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                              Erledigt
                            </span>
                          )}
                          {m.gesperrt === 1 ? (
                            <span className="flex-none rounded-full bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                              Gesperrt
                            </span>
                          ) : (
                            spalte.wert === "WERBUNG" && (
                              <>
                                <IconButton label="Mail loeschen" icon={Trash2} onClick={() => deleteMail(m.id)} />
                                <IconButton label="Als Spam sperren" icon={Ban} onClick={() => spamMail(m.id)} />
                              </>
                            )
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Untere Flaeche: alles, was durch keine der Filter sortiert wurde.
              Groesser (Nutzer-Wunsch 29.12.2026) und eigene Scrollflaeche. */}
          <section className="flex min-h-[32vh] flex-col rounded-2xl border border-line bg-surface shadow-card">
            <h2 className="flex items-center gap-2 px-4 pt-4 text-[15px] font-semibold tracking-tight">
              <Inbox size={14} className="text-muted" /> Sonstiges
              <span className="rounded-full bg-surface-soft px-2 py-0.5 text-[11px] text-muted">{sonstiges.length}</span>
            </h2>
            <div className="mx-4 mb-4 max-h-[42vh] flex-1 overflow-y-auto rounded-xl border border-line bg-surface-soft/40 p-3">
              <div className="flex flex-wrap gap-2">
              {sonstiges.length === 0 ? (
                <p className="text-[13px] text-muted">Nichts Unsortiertes — jede Mail ist durch einen Filter gegangen.</p>
              ) : (
                sonstiges.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setDetailId(m.id)}
                    className="max-w-full rounded-xl border border-line bg-surface-soft px-3 py-2 text-left hover:bg-bg-soft"
                  >
                    <span className="block truncate text-[12.5px] font-semibold">{m.betreff || "(ohne Betreff)"}</span>
                    <span className="block truncate text-[11.5px] text-muted">
                      {m.von} · {datum(m.empfangen_am)}
                    </span>
                  </button>
                ))
              )}
              </div>
            </div>
          </section>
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