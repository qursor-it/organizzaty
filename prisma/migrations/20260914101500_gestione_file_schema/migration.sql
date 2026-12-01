-- AlterTable: entityType/entityId diventano nullable (entrambi null = caricamento
-- diretto, non legato a un'entità) + cartella dei caricamenti diretti (folderId)
-- e cliente denormalizzato (clientId) per le viste/somme per cliente.
ALTER TABLE "Attachment" ADD COLUMN     "clientId" TEXT,
ADD COLUMN     "folderId" TEXT,
ALTER COLUMN "entityType" DROP NOT NULL,
ALTER COLUMN "entityId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "FileFolder" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" TEXT,
    "createdById" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "allowedViewerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FileFolder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FileFolder_parentId_idx" ON "FileFolder"("parentId");

-- CreateIndex
CREATE INDEX "FileFolder_createdById_idx" ON "FileFolder"("createdById");

-- CreateIndex
CREATE INDEX "FileFolder_deletedAt_idx" ON "FileFolder"("deletedAt");

-- CreateIndex
CREATE INDEX "Attachment_folderId_idx" ON "Attachment"("folderId");

-- CreateIndex
CREATE INDEX "Attachment_clientId_idx" ON "Attachment"("clientId");

-- CreateIndex
CREATE INDEX "Attachment_deletedAt_idx" ON "Attachment"("deletedAt");

-- Backfill di "Attachment"."clientId" per i record esistenti, con la stessa
-- risoluzione per entityType usata all'upload (attachment.repository
-- resolveClientId). I record la cui entità non è più risolvibile (entità
-- cancellata, lead mai convertito) restano a NULL: verranno raggruppati per
-- tipo invece che per cliente.

-- client: l'entità stessa è il cliente.
UPDATE "Attachment" a
SET "clientId" = a."entityId"
WHERE a."entityType" = 'client';

-- project → "Project"."clientId".
UPDATE "Attachment" a
SET "clientId" = p."clientId"
FROM "Project" p
WHERE a."entityType" = 'project' AND p."id" = a."entityId";

-- quote → "Quote"."clientId".
UPDATE "Attachment" a
SET "clientId" = q."clientId"
FROM "Quote" q
WHERE a."entityType" = 'quote' AND q."id" = a."entityId";

-- invoice → "Invoice"."clientId".
UPDATE "Attachment" a
SET "clientId" = i."clientId"
FROM "Invoice" i
WHERE a."entityType" = 'invoice' AND i."id" = a."entityId";

-- note → "Note"."clientId" (nullable: le note non sono per forza di un cliente).
UPDATE "Attachment" a
SET "clientId" = n."clientId"
FROM "Note" n
WHERE a."entityType" = 'note' AND n."id" = a."entityId";

-- task → "Task"."clientId", altrimenti il cliente del progetto collegato.
UPDATE "Attachment" a
SET "clientId" = COALESCE(t."clientId", p."clientId")
FROM "Task" t
LEFT JOIN "Project" p ON p."id" = t."projectId"
WHERE a."entityType" = 'task' AND t."id" = a."entityId";

-- lead → "Lead"."convertedClientId" (NULL se il lead non è stato convertito).
UPDATE "Attachment" a
SET "clientId" = l."convertedClientId"
FROM "Lead" l
WHERE a."entityType" = 'lead' AND l."id" = a."entityId";
