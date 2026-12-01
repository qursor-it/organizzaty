/*
  Warnings:

  - You are about to drop the column `quoteDefaultFooterNote` on the `AppSettings` table. All the data in the column will be lost.
  - You are about to drop the column `quoteDefaultTerms` on the `AppSettings` table. All the data in the column will be lost.
  - You are about to drop the column `quotePdfTemplate` on the `AppSettings` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[quoteVersionId]` on the table `QuotePdf` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[quoteId,version]` on the table `QuotePdf` will be added. If there are existing duplicate values, this will fail.

  NOTA: i `DROP INDEX "*_trgm"` che Prisma antepone a ogni nuova migration sono
  stati rimossi a mano (vedi "Nota operativa" in docs/DATABASE.md): i 14 indici
  GIN trigram vivono solo nel SQL di 20260911100000_client_search_trgm_indexes e
  Prisma li legge come drift.
*/

-- AlterTable: i tre campi preventivo mai letti da nessuno (termini, nota a piè
-- di pagina e template PDF di default) escono dalle impostazioni.
ALTER TABLE "AppSettings" DROP COLUMN "quoteDefaultFooterNote",
DROP COLUMN "quoteDefaultTerms",
DROP COLUMN "quotePdfTemplate";

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "logoAttachmentId" TEXT;

-- AlterTable: colonne del documento preventivo. `templateId` nasce con default
-- 'legacy-pdflib' così le righe già esistenti restano sul rendering storico...
ALTER TABLE "Quote" ADD COLUMN     "introHtml" TEXT,
ADD COLUMN     "sectionsConfig" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "subject" TEXT,
ADD COLUMN     "subtitle" TEXT,
ADD COLUMN     "templateId" TEXT NOT NULL DEFAULT 'legacy-pdflib',
ADD COLUMN     "timelineItems" JSONB NOT NULL DEFAULT '[]';

-- ...e solo dopo il default passa al template standard, che vale per i
-- preventivi creati da qui in avanti.
ALTER TABLE "Quote" ALTER COLUMN "templateId" SET DEFAULT 'qursor-standard-v1';

-- AlterTable
ALTER TABLE "QuoteLine" ADD COLUMN     "deliverable" TEXT,
ADD COLUMN     "descriptionHtml" TEXT,
ADD COLUMN     "effortDays" DECIMAL(6,2),
ADD COLUMN     "subtitle" TEXT;

-- AlterTable
ALTER TABLE "QuotePdf" ADD COLUMN     "quoteVersionId" TEXT;

-- CreateTable
CREATE TABLE "QuoteClause" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "bodyHtml" TEXT NOT NULL,
    "sourceTemplateId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuoteClause_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteClauseTemplate" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "bodyHtml" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "QuoteClauseTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteVersion" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "templateId" TEXT NOT NULL,
    "assetManifest" JSONB NOT NULL DEFAULT '{}',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuoteVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QuoteClause_quoteId_idx" ON "QuoteClause"("quoteId");

-- CreateIndex
CREATE INDEX "QuoteClauseTemplate_deletedAt_idx" ON "QuoteClauseTemplate"("deletedAt");

-- CreateIndex
CREATE INDEX "QuoteVersion_quoteId_idx" ON "QuoteVersion"("quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersion_quoteId_versionNumber_key" ON "QuoteVersion"("quoteId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "QuotePdf_quoteVersionId_key" ON "QuotePdf"("quoteVersionId");

-- Dedupe guardato prima dell'indice unico (quoteId, version): la versione del
-- PDF non è mai stata unica a livello DB, quindi in produzione possono esistere
-- coppie duplicate (due generazioni concorrenti che hanno letto lo stesso
-- latestPdfVersion). Si rinumerano SOLO i preventivi che hanno davvero un
-- duplicato, preservando l'ordine storico (version, createdAt, id): gli altri
-- non vengono toccati, così i numeri di versione già mostrati all'utente
-- restano quelli.
WITH "duplicati" AS (
    SELECT "quoteId"
    FROM "QuotePdf"
    GROUP BY "quoteId", "version"
    HAVING COUNT(*) > 1
), "rinumerati" AS (
    SELECT
        "id",
        ROW_NUMBER() OVER (
            PARTITION BY "quoteId"
            ORDER BY "version", "createdAt", "id"
        ) AS "nuovaVersione"
    FROM "QuotePdf"
    WHERE "quoteId" IN (SELECT "quoteId" FROM "duplicati")
)
UPDATE "QuotePdf" AS "p"
SET "version" = "r"."nuovaVersione"
FROM "rinumerati" AS "r"
WHERE "p"."id" = "r"."id"
  AND "p"."version" <> "r"."nuovaVersione";

-- CreateIndex
CREATE UNIQUE INDEX "QuotePdf_quoteId_version_key" ON "QuotePdf"("quoteId", "version");

-- AddForeignKey
ALTER TABLE "QuoteClause" ADD CONSTRAINT "QuoteClause_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotePdf" ADD CONSTRAINT "QuotePdf_quoteVersionId_fkey" FOREIGN KEY ("quoteVersionId") REFERENCES "QuoteVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
