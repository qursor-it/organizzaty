-- Chiave OpenRouter propria dell'azienda (cifrata) e data di accettazione dell'avviso sull'AI.
ALTER TABLE "OrganizationSettings" ADD COLUMN "openRouterApiKeyEncrypted" TEXT,
ADD COLUMN "aiNoticeAcceptedAt" TIMESTAMP(3);
