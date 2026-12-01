-- Ripristina la ricerca full-text su "Communication", rimossa per errore in
-- 20260702143724_add_project_manager (drop non intenzionale della colonna
-- generata introdotta in 20260620140000_communications) e mai più
-- ripristinata: search.repository.ts e communication.repository.ts
-- referenziano ancora "searchVector" con $queryRaw, quindi su un DB senza
-- questa colonna quelle query falliscono a runtime.
--
-- Differenza rispetto alla versione originale: "body" ora può contenere HTML
-- (editor collaborativo rich-text, vedi RichField/CollabEditor), quindi qui
-- indicizziamo il testo con i tag HTML rimossi (regexp_replace(body,
-- '<[^>]*>', ' ', 'g')) invece del campo grezzo — altrimenti il tsvector
-- indicizzerebbe anche nomi di tag/attributi invece del solo testo leggibile.
ALTER TABLE "Communication"
  ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('italian',
      coalesce("subject", '') || ' ' ||
      coalesce(regexp_replace("body", '<[^>]*>', ' ', 'g'), ''))
  ) STORED;

CREATE INDEX "Communication_searchVector_idx"
  ON "Communication" USING GIN ("searchVector");
