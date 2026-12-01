import { MODULE_KEYS, type ModuleKey } from "@/lib/access-control/modules";

/**
 * I moduli che la sessione di supporto puo' leggere: quelli di lavoro (scelta 5 del piano B5).
 * Tutti gli altri, finanza personale, caselle email, comunicazioni, impostazioni, utenti, registro,
 * agente AI, connettore MCP e condivisioni dei file compresi, restano a `none`. Una lista positiva:
 * un modulo nuovo e' escluso finche' qualcuno non decide di aprirlo.
 */
export const SUPPORT_READABLE_MODULES: readonly ModuleKey[] = [
  "clients",
  "leads",
  "projects",
  "quotes",
  "tags",
  "money",
  "invoices",
  "payments",
  "expenses",
  "fixed_costs",
  "recurring_incomes",
  "forecast",
  "attachments",
  "tasks",
  "workspaces",
  "notes",
  "note_folders",
  "file_folders",
  "calendar",
  "call_proposals",
  "comments",
];

/**
 * I moduli che la sessione di supporto NON legge, nominati uno a uno. L'unione con
 * `SUPPORT_READABLE_MODULES` deve essere esattamente `MODULE_KEYS` (support.modules.test.ts): un modulo
 * nuovo rompe il test finche' non lo si mette in uno dei due elenchi, cioe' finche' qualcuno non decide.
 */
export const SUPPORT_UNREADABLE_MODULES: readonly ModuleKey[] = [
  // Candidati e giudizi sulle persone: dati personali di terzi.
  "candidates",
  "audit",
  "settings",
  "users",
  "file_shares",
  "communications",
  "personal_finance",
  "mcp",
  "email_accounts",
];

/** Il livello di ogni modulo per l'attore di supporto: `read` sui moduli di lavoro, `none` altrove. */
export function supportModuleAccess(): Record<ModuleKey, "read" | "none"> {
  const readable = new Set<ModuleKey>(SUPPORT_READABLE_MODULES);
  return Object.fromEntries(MODULE_KEYS.map((key) => [key, readable.has(key) ? "read" : "none"])) as Record<
    ModuleKey,
    "read" | "none"
  >;
}
