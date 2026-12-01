-- Consumo AI del mese per azienda (fase B3).
CREATE TABLE "AiUsage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "month" TEXT NOT NULL,
    "costUsdMicros" BIGINT NOT NULL DEFAULT 0,
    "estimatedUsdMicros" BIGINT NOT NULL DEFAULT 0,
    "ownKeyUsdMicros" BIGINT NOT NULL DEFAULT 0,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiUsage_organizationId_month_key" ON "AiUsage"("organizationId", "month");

ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row Level Security: stessa policy delle altre tabelle d'azienda, generata da
-- scripts/db/generate-rls-migration.ts (pnpm db:rls-migration).

ALTER TABLE "AiUsage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiUsage" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "AiUsage"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
