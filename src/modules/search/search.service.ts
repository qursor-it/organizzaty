import { z } from "zod";
import { hasModuleAccess, requirePermission, type AuthUser } from "@/lib/permissions";
import { canReadClients } from "@/modules/clients/client.permissions";
import { canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { canReadLeads } from "@/modules/leads/lead.permissions";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { canReadQuotes } from "@/modules/quotes/quote.permissions";
import * as searchRepo from "./search.repository";
import type { SearchHit } from "./search.repository";

export interface SearchResults {
  clients: SearchHit[];
  leads: SearchHit[];
  projects: SearchHit[];
  quotes: SearchHit[];
  invoices: SearchHit[];
  communications: SearchHit[];
}

/**
 * Normalizza gli input della ricerca: `limit` è controllato dal client (query
 * string della route e argomento della palette) e senza un tetto finirebbe
 * come `take`/`LIMIT` grezzo su 6 query parallele — un exhaustion banale
 * (`limit=1_000_000`). Anche `q` è limitato in lunghezza prima delle 6 query
 * `contains`.
 */
const searchInputSchema = z.object({
  q: z.string().transform((s) => s.trim().slice(0, 200)),
  // Clamp (non reject) a [1,50]: un valore fuori scala viene riportato nel
  // range invece di far fallire la ricerca; solo un input non numerico ricade
  // sul default 5.
  limit: z.coerce
    .number()
    .catch(5)
    .transform((n) => Math.min(50, Math.max(1, Math.floor(n)))),
});

/**
 * Ricerca globale cross-entità. Ogni facet è incluso solo per chi ha lettura
 * sul rispettivo modulo (clients/leads/projects/quotes/invoices/communications):
 * la ricerca globale non deve esporre record che l'utente non potrebbe vedere
 * navigando il modulo direttamente. Esclude le entità soft-deleted.
 */
export async function searchAll(
  actor: AuthUser,
  query: string,
  limit = 5,
): Promise<SearchResults> {
  requirePermission(actor.isActive);
  const { q, limit: take } = searchInputSchema.parse({ q: query, limit });
  const empty: SearchResults = {
    clients: [],
    leads: [],
    projects: [],
    quotes: [],
    invoices: [],
    communications: [],
  };
  if (q.length < 2) return empty;

  // Ogni fonte è isolata con un .catch(() => []): la ricerca globale aggrega
  // 6 fonti indipendenti e una sola che fallisce (es. "searchVector" assente
  // su un DB non ancora migrato, vedi search.repository.ts::searchCommunications)
  // non deve far rispondere con un errore 500 l'intera ricerca — un facet
  // rotto degrada a "nessun risultato", non abbatte gli altri.
  const [clients, leads, projects, quotes, invoices, communications] =
    await Promise.all([
      canReadClients(actor)
        ? searchRepo.searchClients(q, take).catch(() => [])
        : Promise.resolve([]),
      canReadLeads(actor)
        ? searchRepo.searchLeads(q, take).catch(() => [])
        : Promise.resolve([]),
      canReadProjects(actor)
        ? searchRepo.searchProjects(q, take).catch(() => [])
        : Promise.resolve([]),
      canReadQuotes(actor)
        ? searchRepo.searchQuotes(q, take).catch(() => [])
        : Promise.resolve([]),
      canReadInvoices(actor)
        ? searchRepo.searchInvoices(q, take).catch(() => [])
        : Promise.resolve([]),
      hasModuleAccess(actor, "communications", "read")
        ? searchRepo.searchCommunications(q, take).catch(() => [])
        : Promise.resolve([]),
    ]);

  return { clients, leads, projects, quotes, invoices, communications };
}
