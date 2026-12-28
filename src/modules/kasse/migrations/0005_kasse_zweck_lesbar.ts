/**
 * Kasse — Datendamigration: Journal-Zwecke lesbar machen.
 *
 * Fruehere Kassen-Vorgaenge schrieben in `zahlung.zweck` nur die UUID
 * ("Kassenverkauf <uuid>", "Storno zu <uuid>"). Diese Datenmigration
 * schreibt solche Texte auf bereits abgeschlossene Vorgaenge um auf
 * "Kassenverkauf #<id>: <Artikel ×Menge>", "Storno zu Verkauf #<id>: …"
 * bzw. "Teilrueckerstattung zu Verkauf #<id>: …".
 *
 * GoBD-konform: es ist eine reine Text-Ergaenzung (keine Betraege, keine
 * Loeschung); Eintraege mit "# " im Zweck (neues Format) und Vorgaenge ohne
 * Positionen bleiben unangetastet. Ein SQL-Text, der auf SQLite und
 * PostgreSQL laeuft (UPDATE … FROM, CASE, skalare Subqueries).
 */
export const name = "0005_kasse_zweck_lesbar";

export const sql = `
UPDATE zahlung
   SET zweck =
       (CASE
          WHEN zweck LIKE 'Kassenverkauf %' THEN 'Kassenverkauf #'
          WHEN zweck LIKE 'Teilrueckerstattung zu %' THEN 'Teilrueckerstattung zu Verkauf #'
          ELSE 'Storno zu Verkauf #'
        END)
       || v.id || ': '
       || COALESCE((SELECT p.bezeichnung || ' ×' ||
                           (CASE WHEN p.menge = CAST(p.menge AS INTEGER)
                                 THEN CAST(CAST(p.menge AS INTEGER) AS TEXT)
                                 ELSE CAST(p.menge AS TEXT) END)
                      FROM kasse_position p
                     WHERE p.vorgang_id = v.id
                     ORDER BY p.id
                     LIMIT 1), '')
       || CASE WHEN (SELECT COUNT(*) FROM kasse_position p WHERE p.vorgang_id = v.id) > 1
               THEN ' +' || ((SELECT COUNT(*) FROM kasse_position p WHERE p.vorgang_id = v.id) - 1) || ' weitere'
               ELSE ''
        END
  FROM kasse_vorgang v
 WHERE v.uuid = CASE
          WHEN zweck LIKE 'Kassenverkauf %' THEN substr(zweck, 15)
          WHEN zweck LIKE 'Teilrueckerstattung zu %' THEN substr(zweck, 21)
          ELSE substr(zweck, 11)
        END
   AND (zweck LIKE 'Kassenverkauf %' OR zweck LIKE 'Storno zu %' OR zweck LIKE 'Teilrueckerstattung zu %')
   AND zweck NOT LIKE '%#%'
   AND (SELECT COUNT(*) FROM kasse_position p WHERE p.vorgang_id = v.id) > 0;
`;