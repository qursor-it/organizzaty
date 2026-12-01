import {
  MODULE_KEYS,
  type ModuleAccessLevelKey,
  type ModuleKey,
} from "@/lib/access-control/modules";
import { normalizeEmail } from "@/lib/email";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";

/**
 * Service account delle integrazioni (connettore Claude): lo crea
 * `scripts/seed-service-account.ts` **o** `createServiceAccount` in
 * user.service.ts (all'attivazione del connettore e al primo token), e lo usa la
 * sezione impostazioni per intestargli i token del connettore.
 *
 * L'identità sta qui e non nei file che la usano perché è la stessa cosa
 * vista da più lati: chi la scrive, la UI che la cerca. Se divergessero, la
 * pagina direbbe "service account assente" con l'account seduto in tabella.
 */
export const SERVICE_ACCOUNT_EMAIL =
  // Il default non e' quello di Qursor: lo e' solo perche' il suo hosting imposta HUB_SERVICE_ACCOUNT_EMAIL=claude@qursor.it.
  process.env.HUB_SERVICE_ACCOUNT_EMAIL?.trim() || "claude@organizzaty.local";

/**
 * Email del service account di UN'azienda. `User.email` è unica in tutto il
 * database, e il service account è un utente per azienda (una membership sola:
 * `User.isActive` e il profilo non si condividono tra clienti diversi).
 *
 * L'azienda di default (Qursor) conserva l'email di sempre: l'account esistente
 * e i token intestati a lui non cambiano di una riga. Le altre usano la stessa
 * casella con l'azienda come sotto-indirizzo (`claude+<azienda>@dominio`), che è
 * un'email valida e non si può confondere con una persona.
 */
export function serviceAccountEmailFor(organizationId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(organizationId)) {
    throw new Error("Azienda non valida per il service account");
  }
  // Sempre nella forma canonica: il database rifiuta le email con le maiuscole.
  if (organizationId === DEFAULT_ORGANIZATION_ID) return normalizeEmail(SERVICE_ACCOUNT_EMAIL);
  const at = SERVICE_ACCOUNT_EMAIL.lastIndexOf("@");
  return normalizeEmail(`${SERVICE_ACCOUNT_EMAIL.slice(0, at)}+${organizationId}@${SERVICE_ACCOUNT_EMAIL.slice(at + 1)}`);
}

export const SERVICE_ACCOUNT_NAME = "Claude (connettore)";

/**
 * Livelli del service account: `manage` su TUTTI i moduli, economici
 * compresi. Per scelta dell'utente (10/2026) il connettore deve poter fare
 * tutto ciò che offre la superficie MCP — preventivi, fatture, lead, clienti,
 * calendario — non solo task e note. Cosa resta fuori lo decide la superficie,
 * non i permessi: niente tool `destructive` via MCP (mcp.tools.ts) e nessun
 * tool tocca utenti o ruoli. Il limite di un URL trapelato resta la
 * separazione dei canali (token `mcp`, mai valido su /api/v1) più scadenza e
 * revoca (vedi docs/SECURITY.md).
 *
 * Fonte di verità unica per lo script di seed e per la creazione da
 * Impostazioni: se divergessero, i due percorsi produrrebbero account con
 * permessi diversi a seconda di come sono stati creati.
 */
export const SERVICE_ACCOUNT_GRANTS: Partial<Record<ModuleKey, ModuleAccessLevelKey>> =
  Object.fromEntries(MODULE_KEYS.map((module) => [module, "manage"]));
