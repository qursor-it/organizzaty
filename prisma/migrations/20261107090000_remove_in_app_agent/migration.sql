-- Rimozione dell'agente AI in-app (chat con OpenRouter), sostituito dal connettore MCP.
-- Cancella per scelta dell'utente lo storico delle conversazioni e dei consumi AI:
-- la feature non esiste piu', i dati non hanno piu' un uso. Le policy RLS e gli
-- indici delle due tabelle cadono con loro.
DROP TABLE "AgentConversation";
DROP TABLE "AiUsage";

ALTER TABLE "OrganizationSettings" DROP COLUMN "aiEnabled",
DROP COLUMN "aiModel",
DROP COLUMN "openRouterApiKeyEncrypted",
DROP COLUMN "aiNoticeAcceptedAt";

ALTER TABLE "Plan" DROP COLUMN "aiBudgetCents";
ALTER TABLE "Subscription" DROP COLUMN "aiBudgetCentsOverride";
ALTER TABLE "PlatformSettings" DROP COLUMN "usdToEurRate";

-- La chiave di modulo "agent" non esiste piu' (MODULE_KEYS): via dai permessi
-- per utente e dagli elenchi di moduli di fasce e abbonamenti.
DELETE FROM "UserModuleAccess" WHERE "module" = 'agent';
UPDATE "Plan" SET "modules" = array_remove("modules", 'agent');
UPDATE "Subscription" SET "modulesOverride" = array_remove("modulesOverride", 'agent');
