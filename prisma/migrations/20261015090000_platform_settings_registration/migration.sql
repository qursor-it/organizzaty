-- Registrazione aperta (C1): interruttori, tetto giornaliero e testi legali nelle impostazioni di piattaforma.
-- Additiva: gli interruttori nascono spenti, quindi nessun comportamento cambia finche' il pannello non li accende.
ALTER TABLE "PlatformSettings"
  ADD COLUMN "registrationOpen" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "registrationGoogleOpen" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "registrationDailyCap" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "termsUrl" TEXT,
  ADD COLUMN "termsVersion" TEXT,
  ADD COLUMN "privacyUrl" TEXT,
  ADD COLUMN "privacyVersion" TEXT;
