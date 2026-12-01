-- Interruttore dell'accesso del supporto per azienda (B5b), scritto solo dalla piattaforma.
-- Additivo: spento per tutte le aziende, comprese quelle esistenti. Subscription e' scrivibile
-- solo da hub_platform (hub_app ha il solo SELECT), quindi l'owner non puo' accenderlo.
ALTER TABLE "Subscription" ADD COLUMN "supportAccessEnabled" BOOLEAN NOT NULL DEFAULT false;
