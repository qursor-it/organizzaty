-- organizationId su CollabDoc, l'ultima tabella di contenuto senza azienda (fase B1).
-- Nullable: il codice precedente scrive senza contesto, il NOT NULL arriva con C2.
-- Il default prende l'azienda dalla sessione (hub_current_organization_id()).

ALTER TABLE "CollabDoc" ADD COLUMN "organizationId" TEXT DEFAULT hub_current_organization_id();

CREATE INDEX "CollabDoc_organizationId_idx" ON "CollabDoc"("organizationId");

ALTER TABLE "CollabDoc" ADD CONSTRAINT "CollabDoc_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill esatto: il docName e' "<entita>:<id>" (note, canvas) oppure
-- "<entita>:<id>:<campo>" (registry.ts, buildDocName), quindi si confronta per
-- uguaglianza, mai con LIKE: un id prefisso di un altro non puo' agganciare la
-- riga sbagliata. Le righe non risolte restano NULL (orfane).

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Note" t
WHERE d."organizationId" IS NULL AND d.name = 'note:' || t.id;

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Note" t
WHERE d."organizationId" IS NULL AND d.name = 'canvas:' || t.id;

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Task" t
WHERE d."organizationId" IS NULL AND d.name = 'task:' || t.id || ':description';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Project" t
WHERE d."organizationId" IS NULL AND d.name = 'project:' || t.id || ':description';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Client" t
WHERE d."organizationId" IS NULL AND d.name = 'client:' || t.id || ':notes';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Lead" t
WHERE d."organizationId" IS NULL AND d.name = 'lead:' || t.id || ':notes';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Quote" t
WHERE d."organizationId" IS NULL AND d.name = 'quote:' || t.id || ':notes';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Quote" t
WHERE d."organizationId" IS NULL AND d.name = 'quote:' || t.id || ':terms';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Invoice" t
WHERE d."organizationId" IS NULL AND d.name = 'invoice:' || t.id || ':notes';

UPDATE "CollabDoc" d SET "organizationId" = t."organizationId"
FROM "Communication" t
WHERE d."organizationId" IS NULL AND d.name = 'communication:' || t.id || ':body';

-- Policy di isolamento (output di pnpm db:rls-migration per CollabDoc).

ALTER TABLE "CollabDoc" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CollabDoc" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "CollabDoc"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
