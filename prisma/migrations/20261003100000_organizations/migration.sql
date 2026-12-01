-- A1, passo 1: le aziende. Da qui ogni database (cloud e desktop) ha
-- un'azienda con id fisso "default-organization", e le impostazioni sono la
-- sua riga. Piano: docs/superpowers/plans/2026-10-02-multi-azienda-a1.md

-- L'azienda del contesto, default di ogni colonna organizationId. Ponte di
-- A1: senza contesto vale l'azienda di default, perché il codice ancora non
-- lo imposta. A2 toglie il ripiego: una scrittura senza contesto fallirà.
CREATE FUNCTION hub_current_organization_id() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT coalesce(nullif(current_setting('app.organization_id', true), ''), 'default-organization') $$;

CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- Anche su un database vuoto (desktop al primo avvio, test): /benvenuto e
-- seed-admin.mjs trovano l'azienda già pronta.
INSERT INTO "Organization" ("id", "name", "updatedAt")
SELECT 'default-organization',
       coalesce((SELECT "brandName" FROM "AppSettings" WHERE "id" = 'singleton'), 'La mia azienda'),
       CURRENT_TIMESTAMP;

ALTER TABLE "AppSettings" RENAME TO "OrganizationSettings";
ALTER TABLE "OrganizationSettings" DROP CONSTRAINT "AppSettings_pkey";
ALTER TABLE "OrganizationSettings" DROP COLUMN "id";
-- Default stabile: Postgres lo calcola una volta e la riga singleton, se
-- c'è, diventa dell'azienda di default senza riscrivere la tabella.
ALTER TABLE "OrganizationSettings" ADD COLUMN "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id();
ALTER TABLE "OrganizationSettings" ADD CONSTRAINT "OrganizationSettings_pkey" PRIMARY KEY ("organizationId");
ALTER TABLE "OrganizationSettings" ADD CONSTRAINT "OrganizationSettings_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "OrganizationSettings" ("organizationId", "updatedAt")
VALUES ('default-organization', CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
