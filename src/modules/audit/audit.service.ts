import { addDaysToKey, dayKeyInTz, wallTimeToUtc } from "@/lib/datetime";
import type { ModuleKey } from "@/lib/access-control/modules";
import { hasModuleAccess, requirePermission, type AuthUser } from "@/lib/permissions";
import * as auditRepo from "./audit.repository";
import { insertAuditLog, type AuditDbClient } from "./audit.repository";
import { canReadAudit } from "./audit.permissions";
import { listAuditQuerySchema } from "./audit.schema";
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_LABELS,
  auditEntityTypeValues,
  type AuditInput,
  type AuditRepoQuery,
  type AuditStats,
  type PaginatedAuditLogs,
} from "./audit.types";

/**
 * Entità dell'audit i cui payload `before/after` contengono importi/dati
 * economici, con il modulo che ne governa la lettura. Un lettore dell'audit
 * (`audit:read`, assegnabile anche a un member) non deve vedere le entry di un
 * modulo economico su cui non ha lettura: senza questo filtro leggerebbe
 * importi di movimenti/fatture/pagamenti/preventivi che `money/invoices/
 * payments/quotes: none` gli nega ovunque altrove. Owner e admin hanno lettura
 * su questi moduli, quindi per loro nulla cambia.
 */
const AUDIT_ECONOMIC_ENTITY_MODULE: Record<string, ModuleKey> = {
  MoneyAccount: "money",
  MoneyMovement: "money",
  Invoice: "invoices",
  Payment: "payments",
  Quote: "quotes",
};

/**
 * Servizio di scrittura dell'audit log.
 *
 * Due modalità:
 *  - `recordAudit(input, tx)`  — stretta: propaga gli errori. Usala dentro la
 *    stessa transazione dell'operazione principale, così o si scrive tutto o
 *    niente (consigliata per le operazioni economiche).
 *  - `writeAuditLog(input)`    — best-effort: registra l'audit ma non fa mai
 *    fallire l'operazione principale se l'audit non va a buon fine.
 */

/**
 * Chi e da dove, nella forma che `writeAuditLog` si aspetta.
 *
 * "Chi" da solo non basta: lo stesso utente può scrivere dal browser, da un
 * Bearer sulle API o dal connettore, e le tre cose hanno conseguenze diverse
 * quando si ricostruisce cos'è successo. Sta qui e non nei chiamanti perché
 * ogni modulo che vuole tracciare deve poterlo fare con una riga sola.
 */
export function auditActor(actor: AuthUser): Pick<AuditInput, "userId" | "channel"> {
  return { userId: actor.id, channel: actor.via ?? null };
}

export async function recordAudit(
  input: AuditInput,
  client: AuditDbClient,
): Promise<void> {
  await insertAuditLog(input, client);
}

export async function writeAuditLog(
  input: AuditInput,
  client?: AuditDbClient,
): Promise<void> {
  try {
    await insertAuditLog(input, client);
  } catch (error) {
    console.error("[audit] scrittura audit log fallita:", error);
  }
}

/**
 * L'entità ha già una entry di questa azione? Per le regole di dominio che
 * guardano la storia (es. un preventivo mai inviato): nessun permesso di
 * lettura, il chiamante è un service che ha già i suoi gate.
 */
export async function hasAuditEntry(entityId: string, action: string): Promise<boolean> {
  return auditRepo.existsForEntity(entityId, action);
}

/**
 * Anche i nomi storici vanno esclusi: le entry scritte dal sidecar
 * collaborativo su un preventivo usavano `quote` invece di `Quote`, e senza
 * espansione un member senza il modulo preventivi continuerebbe a vederle.
 */
function excludedEntityTypesFor(actor: AuthUser): string[] {
  return Object.entries(AUDIT_ECONOMIC_ENTITY_MODULE)
    .filter(([, module]) => !hasModuleAccess(actor, module, "read"))
    .flatMap(([entityType]) => auditEntityTypeValues(entityType));
}

/**
 * Sotto i 2 caratteri l'espansione per etichetta è inutile: "a" comparirebbe
 * in quasi tutte le etichette e la ricerca restituirebbe l'intero registro,
 * facendo sembrare il filtro rotto. Resta attiva la ricerca letterale.
 */
const MIN_LABEL_SEARCH = 2;

/** Chiavi la cui etichetta italiana contiene il termine cercato. */
function keysMatchingLabel(term: string, labels: Record<string, string>): string[] {
  const needle = term.toLowerCase();
  if (needle.length < MIN_LABEL_SEARCH) return [];
  return Object.entries(labels)
    .filter(([, label]) => label.toLowerCase().includes(needle))
    .map(([key]) => key);
}

/**
 * Traduce il testo libero in chiavi tecniche: chi cerca "fattura" o "Mario"
 * non conosce `invoice.status_changed`. Il repository poi mette in OR le
 * chiavi trovate con la ricerca letterale su id entità/azione/autore.
 */
export function buildAuditRepoQuery(
  query: ReturnType<typeof listAuditQuerySchema.parse>,
): AuditRepoQuery {
  const search = query.search?.trim();
  // Filtrare "Preventivo" deve trovare anche le entry scritte come `quote`.
  const entityTypes = query.entityType
    ? auditEntityTypeValues(query.entityType)
    : undefined;
  if (!search) return { ...query, entityTypes };
  return {
    ...query,
    entityTypes,
    searchActions: keysMatchingLabel(search, AUDIT_ACTION_LABELS),
    searchEntityTypes: keysMatchingLabel(search, AUDIT_ENTITY_LABELS),
  };
}

/** Lettura dell'audit log; le entry economiche sono filtrate per modulo di provenienza. */
export async function listAuditLogs(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedAuditLogs> {
  requirePermission(canReadAudit(actor), "Solo owner/admin");
  return auditRepo.list(
    buildAuditRepoQuery(listAuditQuerySchema.parse(query ?? {})),
    excludedEntityTypesFor(actor),
  );
}

/**
 * Numeri di sintesi sugli stessi filtri dell'elenco. Le soglie "oggi" e
 * "ultimi 7 giorni" sono confini di giornata a Roma, non finestre mobili di
 * 24/168 ore: alle 9 del mattino "oggi" deve dire quanto è successo stamattina.
 */
export async function getAuditStats(
  actor: AuthUser,
  query: unknown,
  now: Date = new Date(),
): Promise<AuditStats> {
  requirePermission(canReadAudit(actor), "Solo owner/admin");
  const oggi = dayKeyInTz(now);
  return auditRepo.stats(
    buildAuditRepoQuery(listAuditQuerySchema.parse(query ?? {})),
    excludedEntityTypesFor(actor),
    {
      today: wallTimeToUtc(`${oggi}T00:00:00.000`),
      week: wallTimeToUtc(`${addDaysToKey(oggi, -6)}T00:00:00.000`),
    },
  );
}

export type { AuditInput } from "./audit.types";
export { AUDIT_ACTIONS } from "./audit.types";
