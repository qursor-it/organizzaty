-- Impostazioni di piattaforma (fase B3): una sola riga, id "platform".
CREATE TABLE "PlatformSettings" (
    "id" TEXT NOT NULL,
    "trialDays" INTEGER NOT NULL DEFAULT 14,
    "lockedDeleteDays" INTEGER NOT NULL DEFAULT 60,
    "usdToEurRate" DECIMAL(8,5) NOT NULL DEFAULT 0.92,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSettings_pkey" PRIMARY KEY ("id")
);

-- Valori provvisori: prova di 14 giorni, 60 giorni di blocco prima della cancellazione, 0,92 euro per dollaro.
INSERT INTO "PlatformSettings" ("id", "trialDays", "lockedDeleteDays", "usdToEurRate", "updatedAt")
VALUES ('platform', 14, 60, 0.92000, CURRENT_TIMESTAMP);
