-- Piani e abbonamenti (fase B3): fasce, abbonamento per azienda, valori di prova.
CREATE TYPE "SubscriptionStatus" AS ENUM ('trial', 'active', 'suspended', 'deleting');

CREATE TYPE "SubscriptionSource" AS ENUM ('manual', 'provider');

CREATE TABLE "Plan" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "storageLimitBytes" BIGINT,
    "aiBudgetCents" INTEGER,
    "userLimit" INTEGER,
    "modules" TEXT[],
    "allModules" BOOLEAN NOT NULL DEFAULT true,
    "priceCents" INTEGER,
    "provisional" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Plan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'trial',
    "source" "SubscriptionSource" NOT NULL DEFAULT 'manual',
    "externalId" TEXT,
    "trialEndsAt" TIMESTAMP(3),
    "currentPeriodEndsAt" TIMESTAMP(3),
    "storageLimitBytesOverride" BIGINT,
    "aiBudgetCentsOverride" INTEGER,
    "userLimitOverride" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Plan_key_key" ON "Plan"("key");

CREATE UNIQUE INDEX "Subscription_organizationId_key" ON "Subscription"("organizationId");

CREATE INDEX "Subscription_planId_idx" ON "Subscription"("planId");

ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Valori di PROVA: segnaposto, non un listino (provisional = true). Si cambiano dal
-- pannello di B5, mai nel codice. 5, 10 e 50 GB; 1, 2 e 10 euro di budget AI al mese.
INSERT INTO "Plan" ("id", "key", "name", "sortOrder", "storageLimitBytes", "aiBudgetCents", "userLimit", "modules", "allModules", "priceCents", "provisional", "updatedAt")
VALUES
  ('plan_start', 'start', 'Start (provvisoria)', 1, 5368709120, 100, 3, ARRAY[]::TEXT[], true, NULL, true, CURRENT_TIMESTAMP),
  ('plan_team', 'team', 'Team (provvisoria)', 2, 10737418240, 200, 10, ARRAY[]::TEXT[], true, NULL, true, CURRENT_TIMESTAMP),
  ('plan_business', 'business', 'Business (provvisoria)', 3, 53687091200, 1000, NULL, ARRAY[]::TEXT[], true, NULL, true, CURRENT_TIMESTAMP);

-- Ogni azienda esistente ha un abbonamento attivo, senza date (non scade mai), fascia
-- team. L'azienda del gestore (default-organization, e l'unica del desktop) non ha
-- limiti: override -1 su tutti e tre.
INSERT INTO "Subscription" ("id", "organizationId", "planId", "status", "source", "storageLimitBytesOverride", "aiBudgetCentsOverride", "userLimitOverride", "updatedAt")
SELECT 'sub_' || md5(o."id"), o."id", 'plan_team', 'active', 'manual',
       CASE WHEN o."id" = 'default-organization' THEN -1 END,
       CASE WHEN o."id" = 'default-organization' THEN -1 END,
       CASE WHEN o."id" = 'default-organization' THEN -1 END,
       CURRENT_TIMESTAMP
FROM "Organization" o
WHERE NOT EXISTS (SELECT 1 FROM "Subscription" s WHERE s."organizationId" = o."id");

-- Row Level Security: stessa policy delle altre tabelle d'azienda. Subscription si
-- legge solo la propria; la scrittura e' tolta a hub_app da scripts/db/provision-roles.mjs.
ALTER TABLE "Subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Subscription" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Subscription"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
