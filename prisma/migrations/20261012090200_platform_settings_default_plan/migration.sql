-- Fascia delle nuove aziende in prova (fase B5). Niente chiave esterna: la chiave di una fascia e'
-- modificabile e il servizio verifica che esista.
ALTER TABLE "PlatformSettings" ADD COLUMN "defaultPlanKey" TEXT NOT NULL DEFAULT 'team';
