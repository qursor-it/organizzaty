-- Moduli spenti dall'azienda dalle impostazioni (scheda «Moduli»).
ALTER TABLE "OrganizationSettings" ADD COLUMN "disabledModules" TEXT[] DEFAULT ARRAY[]::TEXT[];
