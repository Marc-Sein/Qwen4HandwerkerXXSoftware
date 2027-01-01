/** Rechnungen — das Schreibprogramm: das Blatt in Vollansicht, wie in einem Textverarbeitungsprogramm.
 *  Seit 23.12.2026 dasselbe Blatt fuer Angebote (umschaltbar) — "fast identisch,
 *  arbeitstechnisch zusammen gehoert" (Entscheidung des Nutzers). */
import { RechnungsEditor } from "./rechnungen/Editor";
import { AngebotListe } from "./rechnungen/AngebotListe";
import { useEffect, useState } from "react";
import { api } from "../api";
import { navigate } from "../router";
import { Button, Segmented, Skeleton } from "../ui";
import type { AnsichtProps, Kunde } from "./types";

export type BlattArt = "RECHNUNG" | "ANGEBOT";

export default function Rechnungen({ query }: AnsichtProps) {
  const [kunden, setKunden] = useState<Kunde[]>([]);
  const [laden, setLaden] = useState(true);
  const [art, setArt] = useState<BlattArt>(query.get("art") === "ANGEBOT" ? "ANGEBOT" : "RECHNUNG");
  const [editId, setEditId] = useState<number | null>(query.get("edit") ? Number(query.get("edit")) : null);

  useEffect(() => {
    const vorausId = query.get("kunde");
    Promise.all([
      api<Kunde[]>("/api/kunden").catch(() => [] as Kunde[]),
      vorausId ? api<Kunde>(`/api/kunden/${vorausId}`).catch(() => null) : Promise.resolve(null),
    ])
      .then(([liste, extra]) => {
        const kunden = Array.isArray(liste) ? liste : [];
        // Der Vorausgewählte kann außerhalb der ersten 200 liegen (LIMIT +
        // Sortierung) — ihn zusätzlich einzeln laden, damit Empfänger und
        // Adressblock zuverlässig gefüllt werden.
        if (extra && !kunden.some((k) => k.id === extra.id)) {
          kunden.unshift(extra);
        }
        setKunden(kunden);
      })
      .finally(() => setLaden(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const istAngebot = art === "ANGEBOT";
  const titel =
    editId === null
      ? istAngebot
        ? "Angebot schreiben"
        : "Rechnung schreiben"
      : istAngebot
        ? "Angebot überarbeiten"
        : "Rechnung überarbeiten";

  const waehleArt = (wahl: string) => {
    const artNeu: BlattArt = wahl === "ANGEBOT" ? "ANGEBOT" : "RECHNUNG";
    setArt(artNeu);
    setEditId(null);
    navigate("rechnungen", artNeu === "ANGEBOT" ? { art: "ANGEBOT" } : undefined);
  };

  const oeffneAngebot = (id: number) => {
    setArt("ANGEBOT");
    setEditId(id);
    navigate("rechnungen", { art: "ANGEBOT", edit: String(id) });
  };

  const oeffneRechnung = (id: number) => {
    setArt("RECHNUNG");
    setEditId(id);
    navigate("rechnungen", { edit: String(id) });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-base font-semibold tracking-tight">{titel}</p>
        <Segmented
          wert={art}
          ariaLabel="Rechnung oder Angebot"
          optionen={[
            { wert: "RECHNUNG", titel: "Rechnung" },
            { wert: "ANGEBOT", titel: "Angebot" },
          ]}
          onWaehle={(w) => waehleArt(w)}
        />
        <span className="flex-1" />
        {editId !== null && (
          <Button
            variante="sekundaer"
            onClick={() => {
              setEditId(null);
              navigate("rechnungen", istAngebot ? { art: "ANGEBOT" } : undefined);
            }}
          >
            {istAngebot ? "Neues Angebot" : "Neue Rechnung"}
          </Button>
        )}
      </div>

      {laden ? (
        <Skeleton anzahl={2} hoehe="h-24" />
      ) : (
        <>
          <RechnungsEditor
            kunden={kunden}
            query={query}
            bearbeitungId={editId}
            art={art}
            onGespeichert={setEditId}
            onOeffneRechnung={oeffneRechnung}
          />
          {istAngebot && editId === null && <AngebotListe onOeffnen={oeffneAngebot} />}
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Rechnungs-Editor */

