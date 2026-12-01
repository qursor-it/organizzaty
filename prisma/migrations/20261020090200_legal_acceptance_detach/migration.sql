-- Accettazioni dei testi legali (C2): la prova sopravvive all'utente, quindi si toglie la chiave
-- esterna verso "User" (prima CASCADE). Le righe esistenti restano com'erano, nessun backfill.
-- Avvertenza: DROP CONSTRAINT prende un lock esclusivo breve anche su "User" (tabella riferita).

ALTER TABLE "LegalAcceptance" DROP CONSTRAINT "LegalAcceptance_userId_fkey";

ALTER TABLE "LegalAcceptance"
    ADD COLUMN "emailHmac" TEXT,
    ADD COLUMN "emailHmacKeyVersion" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "detachedAt" TIMESTAMP(3),
    ADD COLUMN "retainUntil" TIMESTAMP(3);

CREATE INDEX "LegalAcceptance_retainUntil_idx" ON "LegalAcceptance"("retainUntil");
