-- Notifica Discord dei lead arrivati dai form dei siti (POST /api/v1/leads/intake).
ALTER TABLE "OrganizationSettings" ADD COLUMN "discordNotifyLeadReceived" BOOLEAN NOT NULL DEFAULT false;
