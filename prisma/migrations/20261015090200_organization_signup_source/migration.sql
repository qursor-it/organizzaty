-- Registrazione aperta (C1): come e' nata l'azienda. Backfill: il default 'platform' (pannello, seed, Qursor).
ALTER TABLE "Organization" ADD COLUMN "signupSource" TEXT NOT NULL DEFAULT 'platform';
