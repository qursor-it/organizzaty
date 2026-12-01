-- Invito emesso dalla piattaforma (fase B5), per esempio all'owner di una nuova azienda.
ALTER TABLE "Invitation" ADD COLUMN "issuedByPlatform" BOOLEAN NOT NULL DEFAULT false;
