-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill: per i task esistenti usa l'ultimo aggiornamento come approssimazione
-- dell'ultimo cambio stato (meglio di "adesso" per le card ferme da tempo).
UPDATE "Task" SET "statusChangedAt" = "updatedAt";
