-- Esportazione dell'azienda (fase B2): lavori di esportazione.
CREATE TYPE "ExportJobStatus" AS ENUM ('queued', 'running', 'ready', 'failed', 'expired');

CREATE TABLE "ExportJob" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "requestedById" TEXT NOT NULL,
    "status" "ExportJobStatus" NOT NULL DEFAULT 'queued',
    "phase" TEXT,
    "archiveKey" TEXT,
    "archiveSize" BIGINT,
    "tableCounts" JSONB,
    "fileCount" INTEGER,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "exclusions" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,
    "expiresAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ExportJob_organizationId_createdAt_idx" ON "ExportJob"("organizationId", "createdAt");

CREATE INDEX "ExportJob_status_expiresAt_idx" ON "ExportJob"("status", "expiresAt");

-- Una sola esportazione attiva per azienda.
CREATE UNIQUE INDEX "ExportJob_active_per_organization" ON "ExportJob"("organizationId") WHERE "status" IN ('queued', 'running');

ALTER TABLE "ExportJob" ADD CONSTRAINT "ExportJob_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row Level Security: stessa policy delle altre tabelle d'azienda, generata da
-- scripts/db/generate-rls-migration.ts (pnpm db:rls-migration).

ALTER TABLE "ExportJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExportJob" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "ExportJob"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
