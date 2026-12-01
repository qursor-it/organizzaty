import type { ModuleAccessLevel } from "@/generated/prisma/client";
import type { ModuleKey } from "./modules";

/**
 * Livelli di default per (ruolo, modulo), usati per il backfill iniziale
 * degli utenti esistenti e come fallback quando un utente non ha ancora una
 * riga esplicita per un modulo (es. modulo aggiunto dopo il suo onboarding).
 *
 * Derivata 1:1 dal comportamento dei `*.permissions.ts` prima
 * dell'introduzione dell'autorizzazione granulare — vedi docs/DATABASE.md,
 * sezione UserModuleAccess.
 */
export const DEFAULT_MODULE_ACCESS = {
  clients: { admin: "manage", member: "read" },
  leads: { admin: "manage", member: "read" },
  // Candidati e valutazioni dei colloqui: dati personali di terzi, i member
  // si abilitano per-utente (es. chi partecipa ai colloqui).
  candidates: { admin: "manage", member: "none" },
  projects: { admin: "manage", member: "read" },
  quotes: { admin: "manage", member: "read" },
  tags: { admin: "manage", member: "read" },
  attachments: { admin: "manage", member: "read" },
  settings: { admin: "manage", member: "read" },

  money: { admin: "manage", member: "none" },
  invoices: { admin: "manage", member: "none" },
  payments: { admin: "manage", member: "none" },
  expenses: { admin: "manage", member: "none" },
  fixed_costs: { admin: "manage", member: "none" },
  recurring_incomes: { admin: "manage", member: "none" },
  forecast: { admin: "manage", member: "none" },

  audit: { admin: "read", member: "none" },

  // "manage" non è mai assegnabile su questo modulo (vedi
  // src/modules/users/user.permissions.ts): il default per admin è "write".
  users: { admin: "write", member: "none" },

  tasks: { admin: "manage", member: "write" },
  workspaces: { admin: "manage", member: "write" },
  notes: { admin: "manage", member: "write" },
  note_folders: { admin: "manage", member: "write" },
  // Cartelle dei caricamenti diretti: stessa dottrina delle cartelle note —
  // area condivisa, ogni utente attivo organizza le proprie cartelle.
  file_folders: { admin: "manage", member: "write" },
  // Condivisioni esterne: un link pubblico esce dal perimetro aziendale, quindi
  // crearlo/revocarlo è "manage"; i member vedono le condivisioni esistenti e i
  // file ricevuti (read), come per gli altri moduli documentali.
  file_shares: { admin: "manage", member: "read" },
  calendar: { admin: "manage", member: "write" },
  call_proposals: { admin: "manage", member: "write" },
  comments: { admin: "manage", member: "write" },
  communications: { admin: "manage", member: "write" },
  // Finanza personale: ognuno gestisce SOLO i propri dati (privacy vera a
  // livello di riga nel modulo) — "write" per tutti, nessun senso un "manage".
  personal_finance: { admin: "write", member: "write" },

  // Connettore MCP: superficie di scrittura esterna, i member partono esclusi
  // e si abilitano per-utente dalla pagina Utenti. L'owner bypassa come sempre.
  mcp: { admin: "write", member: "none" },

  // Account email per-utente: ogni utente gestisce i propri account (write);
  // member parte con write perché la feature è self-service.
  email_accounts: { admin: "write", member: "write" },
} satisfies Record<ModuleKey, Record<"admin" | "member", ModuleAccessLevel>>;
