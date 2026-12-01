import { z } from "zod";

/**
 * Chiavi dei moduli applicativi soggetti ad autorizzazione granulare.
 *
 * Stringa libera (non enum Postgres): un nuovo modulo si aggiunge appendendo
 * una riga qui, senza migration — stessa convenzione già usata per
 * AuditLog.action e Comment.entityType.
 *
 * Non modellati come modulo: api_tokens (self-service, scoping già a livello
 * di riga via actor.id), dashboard/search/timeline/notifications (viste
 * aggregate che ereditano l'autorizzazione dai moduli sorgente).
 */
export const MODULE_KEYS = [
  "clients",
  "leads",
  // Colloqui (BOARD-45): candidati, colloqui e valutazioni. Dati personali di
  // terzi e giudizi sulle persone: i member partono esclusi.
  "candidates",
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
  "audit",
  "settings",
  "users",
  "tasks",
  "workspaces",
  "notes",
  "note_folders",
  "file_folders",
  // Condivisioni file verso l'esterno (link /s/<token> + password): governa la
  // console interna (creare/revocare share, inbox dei file ricevuti). Le pagine
  // pubbliche non passano di qui: l'esterno non è un utente.
  "file_shares",
  "calendar",
  "call_proposals",
  "comments",
  "communications",
  "personal_finance",
  // Accesso al connettore MCP (/api/mcp: Claude Code, claude.ai). Governa
  // l'USO della superficie, non i dati (doppio cancello:
  // i service rifanno i permessi dei moduli sorgente su ogni tool call).
  // read = tool di sola lettura; write = anche import e scritture.
  "mcp",
  "email_accounts",
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export const moduleKeySchema = z.enum(MODULE_KEYS);

/**
 * Livelli di accesso per modulo, come stringhe letterali (non l'enum Prisma
 * `ModuleAccessLevel`, che è un valore importato da `@/generated/prisma/client`
 * e quindi non sicuro per un componente client — vedi core.ts). Strutturalmente
 * identico all'enum Prisma: i valori sono intercambiabili a livello di tipo.
 */
export const MODULE_ACCESS_LEVELS = ["none", "read", "write", "manage"] as const;
export type ModuleAccessLevelKey = (typeof MODULE_ACCESS_LEVELS)[number];

export const LEVEL_RANK: Record<ModuleAccessLevelKey, number> = {
  none: 0,
  read: 1,
  write: 2,
  manage: 3,
};

/** true se `actual` soddisfa almeno il livello minimo `min`. Sicuro lato client. */
export function meetsLevel(actual: ModuleAccessLevelKey, min: ModuleAccessLevelKey): boolean {
  return LEVEL_RANK[actual] >= LEVEL_RANK[min];
}

/**
 * Moduli aggiuntivi: i gruppi che l'azienda può spegnere dalle impostazioni
 * (scheda «Moduli»). Sono le funzioni verticali che non tutte le aziende usano;
 * si spengono per gruppo perché i moduli di un gruppo vanno insieme.
 *
 * Tutto il resto è core e resta sempre acceso (CORE_MODULE_LABELS): clienti,
 * progetti, task, calendario, note, file, preventivi, fatture e soldi sono la
 * base su cui si appoggiano le altre pagine, impostazioni e utenti servono a
 * non chiudere fuori l'owner. Il connettore Claude non sta qui: ha già il suo
 * interruttore (`mcpEnabled`, sezione Connettore delle impostazioni).
 */
export const TOGGLEABLE_MODULE_GROUPS = [
  { key: "leads", label: "Lead", modules: ["leads"] },
  { key: "candidates", label: "Colloqui", modules: ["candidates"] },
  { key: "communications", label: "Comunicazioni ed email", modules: ["communications", "email_accounts"] },
  { key: "call_proposals", label: "Proposte di call", modules: ["call_proposals"] },
  { key: "file_shares", label: "Condivisioni file", modules: ["file_shares"] },
  { key: "personal_finance", label: "Finanza personale", modules: ["personal_finance"] },
] as const satisfies readonly { key: string; label: string; modules: readonly ModuleKey[] }[];

export type ModuleGroupKey = (typeof TOGGLEABLE_MODULE_GROUPS)[number]["key"];

/** Moduli core, sempre accesi: solo da mostrare nella scheda «Moduli». */
export const CORE_MODULE_LABELS = [
  "Clienti",
  "Progetti",
  "Task e kanban",
  "Calendario",
  "Note e knowledge",
  "File",
  "Preventivi",
  "Fatture e incassi",
  "Soldi, spese e previsioni",
] as const;

/** Il modulo è aggiuntivo (spegnibile)? */
export function isToggleableModule(module: string): boolean {
  return TOGGLEABLE_MODULE_GROUPS.some((g) => (g.modules as readonly string[]).includes(module));
}

/** Gruppi spenti a partire dai moduli spenti: un gruppo è spento se lo è il suo primo modulo. */
export function disabledGroupKeys(disabledModules: readonly string[]): ModuleGroupKey[] {
  return TOGGLEABLE_MODULE_GROUPS.filter((g) => disabledModules.includes(g.modules[0])).map((g) => g.key);
}

/** Moduli da spegnere per i gruppi dati. */
export function modulesOfGroups(groups: readonly ModuleGroupKey[]): ModuleKey[] {
  return TOGGLEABLE_MODULE_GROUPS.filter((g) => groups.includes(g.key)).flatMap((g) => [...g.modules]);
}
