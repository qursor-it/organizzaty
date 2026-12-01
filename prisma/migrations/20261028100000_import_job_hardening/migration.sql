-- Importazione: segno del commit nella transazione di copia, chiavi caricate dal job, pulizia dei file da ritentare.
ALTER TABLE "ImportJob"
  ADD COLUMN "committedAt" TIMESTAMP(3),
  ADD COLUMN "uploadedKeys" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "cleanupPending" BOOLEAN NOT NULL DEFAULT false;
