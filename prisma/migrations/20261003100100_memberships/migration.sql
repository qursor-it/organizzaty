-- A1, passo 2: il ruolo passa dall'utente alla membership, e con lui i
-- permessi per modulo. Piano: docs/superpowers/plans/2026-10-02-multi-azienda-a1.md

CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "userId" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'member',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Membership_organizationId_userId_key" ON "Membership"("organizationId", "userId");
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ogni utente, anche disattivato o cancellato: assegnazioni, commenti e
-- audit lo citano ancora.
INSERT INTO "Membership" ("id", "userId", "role", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, "id", "role", "createdAt", CURRENT_TIMESTAMP FROM "User";

ALTER TABLE "UserModuleAccess" ADD COLUMN "membershipId" TEXT;
UPDATE "UserModuleAccess" a SET "membershipId" = m."id" FROM "Membership" m WHERE m."userId" = a."userId";
ALTER TABLE "UserModuleAccess" ALTER COLUMN "membershipId" SET NOT NULL;
ALTER TABLE "UserModuleAccess" DROP CONSTRAINT "UserModuleAccess_userId_fkey";
DROP INDEX "UserModuleAccess_userId_module_key";
ALTER TABLE "UserModuleAccess" DROP COLUMN "userId";
CREATE UNIQUE INDEX "UserModuleAccess_membershipId_module_key" ON "UserModuleAccess"("membershipId", "module");
ALTER TABLE "UserModuleAccess" ADD CONSTRAINT "UserModuleAccess_membershipId_fkey"
  FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP INDEX "User_role_idx";
ALTER TABLE "User" DROP COLUMN "role";
