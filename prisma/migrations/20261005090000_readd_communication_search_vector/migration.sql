-- Ricrea la ricerca full-text su "Communication": colonna generata
-- "searchVector" e indice GIN "Communication_searchVector_idx".
--
-- Cosa è successo: la colonna non è nello schema Prisma (Prisma non sa
-- rappresentare una colonna GENERATED ALWAYS), quindi la vede come deriva.
-- 20260721144413_task_start_date_note_task_index, generata da `prisma migrate
-- dev`, conteneva DROP INDEX "Communication_searchVector_idx" e DROP COLUMN
-- "searchVector" e nessuno li ha tolti a mano. Da allora, in ogni database
-- costruito dalle migration (produzione compresa), le due query SQL grezze che
-- usano la colonna (searchCommunications in search.repository.ts e la ricerca
-- full-text in communication.repository.ts) falliscono con l'errore Postgres
-- 42703 (colonna inesistente).
--
-- La definizione è identica a quella di 20260715160000_readd_communication_search
-- (testo con i tag HTML rimossi, perché "body" è rich-text). IF NOT EXISTS
-- rende la migration sicura anche dove qualcuno ha ricreato la colonna a mano.
-- Niente CONCURRENTLY: il runner desktop applica ogni file in una sola
-- transazione.
--
-- Per non ripetere l'errore: vedi l'avvertimento su "Communication.searchVector"
-- in prisma/schema.prisma e in docs/DATABASE.md ("Nota operativa").
ALTER TABLE "Communication"
  ADD COLUMN IF NOT EXISTS "searchVector" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('italian',
      coalesce("subject", '') || ' ' ||
      coalesce(regexp_replace("body", '<[^>]*>', ' ', 'g'), ''))
  ) STORED;

CREATE INDEX IF NOT EXISTS "Communication_searchVector_idx"
  ON "Communication" USING GIN ("searchVector");
