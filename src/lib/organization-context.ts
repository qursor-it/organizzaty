import { AsyncLocalStorage } from "node:async_hooks";

/**
 * L'azienda di chi sta lavorando (docs/roadmap/v2/PIANI_E_MULTI_AZIENDA.md, 7.2).
 *
 * Due fonti, in quest'ordine:
 * 1. il contesto esplicito, aperto con `withOrganization` da job, rotte
 *    pubbliche (l'azienda della riga del token), script e transazioni;
 * 2. la richiesta Next: utente della sessione o token API (vedi
 *    src/lib/auth/request-organization.ts).
 *
 * Lo storage sta su `globalThis`: Next carica lo stesso modulo in più livelli
 * (RSC, SSR, azioni) e due istanze diverse non si vedrebbero.
 */
interface OrganizationStore {
  organizationId: string;
  /** Dentro `transaction()` di db.ts: `app.organization_id` è già impostato sulla connessione. */
  inTransaction: boolean;
  /** Transazione aperta da una richiesta di supporto: ogni scrittura si rifiuta (sessione di supporto, task 15). */
  readOnly?: boolean;
}

const globalForContext = globalThis as unknown as {
  hubOrganizationStorage?: AsyncLocalStorage<OrganizationStore>;
};
const storage = (globalForContext.hubOrganizationStorage ??= new AsyncLocalStorage<OrganizationStore>());

/**
 * Eccezione esplicita alla guardia di blocco (docs/superpowers/plans/2026-10-07-multi-azienda-b3.md,
 * "Gli stati e la guardia"): dentro `withWriteExemption("exports", ...)` le scritture di servizio
 * dell'esportazione passano anche con l'azienda `locked` o `suspended`, e con `deleting` solo prima della Partenza (`startedAt` nullo, letto dal guard).
 * `"system"` e' per le creazioni di default che una lettura fa da se' (la riga delle impostazioni
 * dell'azienda): passa anche con l'azienda `deleting`, e si apre solo attorno a quella creazione,
 * mai attorno a un flusso. `"import"` e' per le scritture dell'importazione (C3) mentre l'azienda e' in sola
 * lettura per tutti gli altri: non apre nulla su un'azienda locked, suspended o deleting. Un secondo storage su `globalThis`, per la stessa ragione del primo.
 */
export type WriteExemption = "exports" | "system" | "import";
const globalForExemption = globalThis as unknown as {
  hubWriteExemptionStorage?: AsyncLocalStorage<WriteExemption>;
};
const exemptionStorage = (globalForExemption.hubWriteExemptionStorage ??= new AsyncLocalStorage<WriteExemption>());

export function withWriteExemption<T>(module: WriteExemption, fn: () => Promise<T>): Promise<T> {
  return exemptionStorage.run(module, async () => fn());
}

export function currentWriteExemption(): WriteExemption | null {
  return exemptionStorage.getStore() ?? null;
}

export class MissingOrganizationError extends Error {
  constructor() {
    super("Nessuna azienda nel contesto: la query sui dati di un'azienda non può partire");
    this.name = "MissingOrganizationError";
  }
}

/** Esegue `fn` (e tutto ciò che avvia, timer compresi) dentro l'azienda data. */
export function withOrganization<T>(organizationId: string, fn: () => Promise<T> | T): Promise<T> {
  return storage.run({ organizationId, inTransaction: false }, async () => fn());
}

/** Solo per `transaction()` di db.ts. */
export function runInTransactionScope<T>(organizationId: string, fn: () => Promise<T>, readOnly = false): Promise<T> {
  return storage.run({ organizationId, inTransaction: true, readOnly }, fn);
}

export function isInTransactionScope(): boolean {
  return storage.getStore()?.inTransaction ?? false;
}

const globalForSupportExemption = globalThis as unknown as {
  hubSupportAuditExemption?: AsyncLocalStorage<true>;
};
const supportAuditExemption = (globalForSupportExemption.hubSupportAuditExemption ??= new AsyncLocalStorage<true>());

/**
 * L'unica eccezione alla sola lettura della sessione di supporto: le due righe di registro del
 * cliente, ingresso e uscita (support.session.service.ts). Si apre solo attorno a quella scrittura.
 */
// eslint-disable-next-line no-restricted-syntax -- la definizione: gli usi sono recintati da ESLint (docs/SECURITY.md)
export function withSupportAuditExemption<T>(fn: () => Promise<T>): Promise<T> {
  return supportAuditExemption.run(true, async () => fn());
}

/**
 * La richiesta in corso e' una sessione di supporto in sola lettura? Vale anche dentro un contesto
 * esplicito (`withOrganization`): un job o una lettura che apre un contesto non esce dalla sola
 * lettura. Fuori dalle richieste (job, script, sidecar) non c'e' cookie e la risposta e' no. Dentro
 * `transaction()` e `batch()` vale quello che la richiesta era quando si sono aperte.
 */
export async function isReadOnlyContext(): Promise<boolean> {
  if (supportAuditExemption.getStore()) return false;
  const store = storage.getStore();
  if (store?.inTransaction) return store.readOnly === true;
  const { requestAccessMode } = await import("@/lib/auth/request-organization");
  return (await requestAccessMode()) === "support";
}

/** L'azienda del contesto o della richiesta; null se non c'è né l'uno né l'altra. */
export async function currentOrganizationIdOrNull(): Promise<string | null> {
  const store = storage.getStore();
  if (store) return store.organizationId;
  // Import dinamico: script e sidecar non devono caricare next/headers e next-auth.
  const { requestOrganizationId } = await import("@/lib/auth/request-organization");
  return requestOrganizationId();
}

/** L'azienda di chi sta lavorando; senza contesto né richiesta, MissingOrganizationError. */
export async function currentOrganizationId(): Promise<string> {
  const organizationId = await currentOrganizationIdOrNull();
  if (!organizationId) throw new MissingOrganizationError();
  return organizationId;
}
