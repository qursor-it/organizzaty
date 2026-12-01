-- Account anonimizzato (C2): quando, e da quale azienda e' uscito. Additiva, nessun backfill.

ALTER TABLE "User"
    ADD COLUMN "erasedAt" TIMESTAMP(3),
    ADD COLUMN "erasedFromOrganizationId" TEXT;
