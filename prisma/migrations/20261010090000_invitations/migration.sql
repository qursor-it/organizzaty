-- Inviti a entrare in un'azienda (fase B4).
CREATE TYPE "InvitationStatus" AS ENUM ('pending', 'accepted', 'revoked');

CREATE TABLE "Invitation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'member',
    "moduleAccess" JSONB NOT NULL DEFAULT '[]',
    "tokenHash" TEXT NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'pending',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "invitedById" TEXT NOT NULL,
    "emailSentAt" TIMESTAMP(3),
    "emailError" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "acceptedUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");

CREATE INDEX "Invitation_organizationId_status_idx" ON "Invitation"("organizationId", "status");

CREATE INDEX "Invitation_email_idx" ON "Invitation"("email");

ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row Level Security: stessa policy delle altre tabelle d'azienda, generata da
-- scripts/db/generate-rls-migration.ts (pnpm db:rls-migration).

ALTER TABLE "Invitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Invitation" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Invitation"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
