-- Consenso del cliente all'accesso del supporto (B5b): lo crea un owner, vale 72 ore, si revoca subito.
-- Da solo non da' nessun accesso (la sessione di supporto e' un'altra tabella di codice, task 15).
CREATE TABLE "SupportAccessGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "lastEntryAt" TIMESTAMP(3),

    CONSTRAINT "SupportAccessGrant_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SupportAccessGrant_organizationId_expiresAt_idx" ON "SupportAccessGrant"("organizationId", "expiresAt");

ALTER TABLE "SupportAccessGrant" ADD CONSTRAINT "SupportAccessGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row Level Security: stessa policy delle altre tabelle d'azienda, generata da
-- scripts/db/generate-rls-migration.ts (pnpm db:rls-migration).

ALTER TABLE "SupportAccessGrant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupportAccessGrant" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "SupportAccessGrant"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
