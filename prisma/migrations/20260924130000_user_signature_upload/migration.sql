-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "signatureMimeType" TEXT,
ADD COLUMN     "signatureStorageKey" TEXT;

-- La firma era un URL scritto a mano che nessuno leggeva: da qui in poi il
-- campo è l'indirizzo della firma caricata, e un vecchio valore senza file
-- dietro non deve sembrarlo.
UPDATE "UserProfile" SET "signatureUrl" = NULL WHERE "signatureUrl" IS NOT NULL;
