-- Importatore cloud (fase C3): lavori di importazione e interruttore di piattaforma.
CREATE TYPE "ImportJobStatus" AS ENUM ('uploading', 'queued', 'running', 'done', 'failed', 'aborted', 'expired');

CREATE TABLE "ImportJob" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "requestedById" TEXT NOT NULL,
    "status" "ImportJobStatus" NOT NULL DEFAULT 'uploading',
    "phase" TEXT,
    "archiveKey" TEXT,
    "archiveSize" BIGINT,
    "uploadId" TEXT,
    "partSize" INTEGER,
    "sourceEdition" TEXT,
    "sourceMigration" TEXT,
    "tableCounts" JSONB,
    "fileCount" INTEGER,
    "storageBytes" BIGINT,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ImportJob_organizationId_createdAt_idx" ON "ImportJob"("organizationId", "createdAt");

CREATE INDEX "ImportJob_status_expiresAt_idx" ON "ImportJob"("status", "expiresAt");

-- Una sola importazione attiva per azienda.
CREATE UNIQUE INDEX "ImportJob_active_per_organization" ON "ImportJob"("organizationId") WHERE "status" IN ('uploading', 'queued', 'running');

ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PlatformSettings" ADD COLUMN "importEnabled" BOOLEAN NOT NULL DEFAULT false;

-- Row Level Security: stessa policy delle altre tabelle d'azienda.

ALTER TABLE "ImportJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ImportJob" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "ImportJob"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
