-- Avvisi di cancellazione (C2): ultima soglia accodata (7, 3 o 1) e quando. Additiva, distinta da lastWarningDays.

ALTER TABLE "Subscription"
    ADD COLUMN "lastDeletionWarningDays" INTEGER,
    ADD COLUMN "deletionWarnedAt" TIMESTAMP(3);
