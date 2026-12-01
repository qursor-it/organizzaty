-- Cancellazione e conservazione (C2): impostazioni di piattaforma. Additiva; interruttori spenti.

ALTER TABLE "PlatformSettings"
    ADD COLUMN "deletionGraceDays" INTEGER NOT NULL DEFAULT 30,
    ADD COLUMN "deletionRunEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "autoDeleteLocked" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "autoDeleteLockedSince" TIMESTAMP(3),
    ADD COLUMN "legalAcceptanceRetentionMonths" INTEGER NOT NULL DEFAULT 120;
