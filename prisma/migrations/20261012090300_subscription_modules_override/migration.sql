-- Override dei moduli per azienda (fase B5): {} = vale la fascia, {*} = tutti, altrimenti l'elenco.
ALTER TABLE "Subscription" ADD COLUMN "modulesOverride" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Qursor non perde moduli se si restringe una fascia.
UPDATE "Subscription" SET "modulesOverride" = ARRAY['*']::TEXT[] WHERE "organizationId" = 'default-organization';
