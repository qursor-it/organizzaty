-- Registro di piattaforma (fase B5). Di sola piattaforma, senza RLS. E' append-only per privilegi
-- (hub_platform ha solo SELECT e INSERT, vedi scripts/db/provision-roles.mjs), senza trigger.
CREATE TABLE "PlatformAuditLog" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT,
    "actorEmail" TEXT,
    "action" TEXT NOT NULL,
    "organizationId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlatformAuditLog_organizationId_createdAt_idx" ON "PlatformAuditLog"("organizationId", "createdAt");

CREATE INDEX "PlatformAuditLog_actorUserId_createdAt_idx" ON "PlatformAuditLog"("actorUserId", "createdAt");

CREATE INDEX "PlatformAuditLog_action_idx" ON "PlatformAuditLog"("action");

-- Copia le azioni di piattaforma gia' scritte nel registro dell'azienda di default (poche o nessuna),
-- senza cancellare le originali. L'id deriva da quello originale: rilanciata, non duplica.
INSERT INTO "PlatformAuditLog" ("id", "createdAt", "actorUserId", "actorEmail", "action", "organizationId", "entityType", "entityId", "reason", "before", "after", "ipAddress", "userAgent")
SELECT 'migr_' || a."id", a."createdAt", a."userId", u."email", a."action", NULL, a."entityType", a."entityId",
       'copiata dal registro dell''azienda default-organization', a."before", a."after", a."ipAddress", a."userAgent"
FROM "AuditLog" a
LEFT JOIN "User" u ON u."id" = a."userId"
WHERE a."organizationId" = 'default-organization'
  AND a."action" IN ('plan.limits_changed', 'platform_settings.changed')
ON CONFLICT ("id") DO NOTHING;
