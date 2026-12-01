-- Cancellazione di un'azienda (C2). Tabella di sola piattaforma, senza chiave esterna verso
-- "Organization": la riga resta dopo la cancellazione come registro. Nessuna RLS; hub_app non ha
-- privilegi (PLATFORM_ONLY_TABLES in scripts/db/provision-roles.mjs, da rilanciare dopo la migration).

CREATE TABLE "OrganizationDeletion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "requestedById" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "previousStatus" "SubscriptionStatus" NOT NULL,
    "state" TEXT NOT NULL,
    "phase" TEXT,
    "startedAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "progress" JSONB NOT NULL DEFAULT '{}',
    "cancelledAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationDeletion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OrganizationDeletion_organizationId_key" ON "OrganizationDeletion"("organizationId");

CREATE INDEX "OrganizationDeletion_state_scheduledFor_idx" ON "OrganizationDeletion"("state", "scheduledFor");
