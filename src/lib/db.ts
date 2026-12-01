import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { databaseUrlsOrEmpty, describeAppRole } from "@/lib/db/rls-session";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { scopeArgs } from "@/lib/db/organization-scope";
import { SupportReadOnlyError } from "@/lib/errors";
import { WRITE_EXEMPT_MODELS } from "@/modules/subscriptions/subscription.exempt";
import {
  currentOrganizationId,
  currentOrganizationIdOrNull,
  isInTransactionScope,
  isReadOnlyContext,
  runInTransactionScope,
} from "@/lib/organization-context";

/**
 * Singleton del Prisma Client.
 *
 * In sviluppo Next.js ricarica i moduli a caldo: senza singleton si creerebbero
 * decine di connessioni. Riusiamo l'istanza dal globalThis.
 *
 * Prisma 7 usa i driver adapter: la connessione passa dall'adapter `pg`.
 * Due client, sui due ruoli Postgres della RLS (rls-session.ts, con ripiego su
 * `DATABASE_URL` se i ruoli non sono configurati; la CLI usa prisma.config.ts):
 * `appBase` sul ruolo app (soggetto alle policy), `platformDb` sul ruolo
 * piattaforma (`BYPASSRLS`).
 */
const globalForPrisma = globalThis as unknown as {
  platformDb: PrismaClient | undefined;
  appBase: PrismaClient | undefined;
  dbRoleLogged: boolean | undefined;
};

/**
 * Limiti del pool `pg`. Senza, a pool pieno una richiesta aspettava una
 * connessione all'infinito (`connectionTimeoutMillis` 0) e una query o un lock
 * appesi non scadevano mai: ogni render restava in coda finché nginx non
 * rispondeva 504.
 */
const POOL_CONFIG = {
  /** Attesa massima di una connessione libera, anche in coda a pool pieno. */
  connectionTimeoutMillis: 10_000,
  statement_timeout: 30_000,
  lock_timeout: 10_000,
  /**
   * Chiude le sessioni rimaste in una transazione aperta: vedi `maxWait` sotto,
   * è la rete di sicurezza se una connessione torna comunque nel pool dopo un
   * BEGIN.
   */
  idle_in_transaction_session_timeout: 60_000,
};

/**
 * `maxWait` sopra `connectionTimeoutMillis`: se il pool è saturo deve scadere
 * prima l'attesa del pool, con un errore pulito. Con il default di Prisma (2s)
 * scadeva prima `maxWait`, e Prisma 7.8 + adapter-pg rimetteva nel pool la
 * connessione arrivata in ritardo con il BEGIN già eseguito e senza ROLLBACK:
 * le query successive su quella connessione finivano in una transazione mai
 * chiusa, tenendo i lock.
 */
const TRANSACTION_OPTIONS = { maxWait: 12_000, timeout: 5_000 };

/**
 * Dimensione dei pool. Pool app 20, piattaforma 10, per ogni processo che
 * importa questo file (app Next e sidecar collab): 60 connessioni, sotto il
 * `max_connections` di 100 di Postgres con margine per migrate, backup e psql.
 * Dal pool piattaforma passano `findActiveMember` in `getCurrentUser` (una
 * query per richiesta), `apiToken.findUnique` e l'update di `lastUsedAt` in
 * `api-token.ts` (due per chiamata API), un lookup per ogni rotta pubblica, uno
 * per ogni ticket collab e il login: query da circa 1 ms, in media 1-3 per
 * richiesta. Con raffiche di 20-30 richieste insieme 5 connessioni mettevano in
 * coda, 10 no. Da rimisurare con `pg_stat_activity`.
 */
const APP_POOL_MAX = 20;
const PLATFORM_POOL_MAX = 10;

// L'import non deve mai lanciare (unit test e build senza database): senza URL i
// client si creano comunque e l'errore arriva alla prima connessione.
const urls = databaseUrlsOrEmpty();

function createPrismaClient(connectionString: string, max: number): PrismaClient {
  const adapter = new PrismaPg({ connectionString, max, ...POOL_CONFIG });
  return new PrismaClient({
    adapter,
    transactionOptions: TRANSACTION_OPTIONS,
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

/**
 * Client senza filtro d'azienda. Solo per l'autenticazione (chi è l'utente,
 * di quale azienda è un token) e per risolvere l'azienda di un token
 * pubblico: lo limita una regola ESLint (eslint.config, "platformDb").
 */
export const platformDb = globalForPrisma.platformDb ?? createPrismaClient(urls.platform, PLATFORM_POOL_MAX);

/**
 * Client di base sul ruolo app: ci si appoggia l'estensione, e il suo `set_config` gira qui.
 * Esportato solo per i test (rls-paths.integration.test.ts): il codice dell'app usa `prisma`.
 * Una regola ESLint (eslint.config.mjs) ne vieta l'import fuori da db.ts e dai test.
 */
export const appBase = globalForPrisma.appBase ?? createPrismaClient(urls.app, APP_POOL_MAX);

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.platformDb = platformDb;
  globalForPrisma.appBase = appBase;
}

/** Scollega entrambi i pool (script e test: senza, il processo resta appeso). */
export async function disconnectDb(): Promise<void> {
  await Promise.all([appBase.$disconnect(), platformDb.$disconnect()]);
}

/**
 * Log d'avvio, una volta per processo: quale ruolo usa l'app e se la RLS vale.
 * Si chiama dall'avvio (instrumentation-node, sidecar collab), non
 * dall'import di questo file. Non blocca e non lancia.
 */
export async function logDatabaseRole(): Promise<void> {
  if (globalForPrisma.dbRoleLogged) return;
  globalForPrisma.dbRoleLogged = true;
  const line = await describeAppRole(
    () =>
      appBase.$queryRaw<{ current_user: string; bypass: boolean | null; super: boolean | null }[]>`
        SELECT current_user,
          (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass,
          (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS super`,
  );
  console.log(line);
}

/** Le operazioni che scrivono: la guardia di blocco le controlla (docs/superpowers/plans/2026-10-07-multi-azienda-b3.md). */
const WRITE_OPERATIONS: ReadonlySet<string> = new Set([
  "create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany",
]);

/**
 * La guardia vive in subscription.guard.ts, che passa dal repository e quindi da `platformDb`
 * di questo file: un import statico farebbe un ciclo. Si carica pigramente la prima volta che
 * serve (a quel punto db.ts e' gia' valutato) e si tiene la funzione. Niente iniezione
 * all'avvio: sarebbe una guardia spenta in silenzio ovunque l'avvio non passi (script, sidecar,
 * test).
 */
let writableGuard: ((organizationId: string) => Promise<void>) | undefined;
async function assertWritable(organizationId: string): Promise<void> {
  writableGuard ??= (await import("@/modules/subscriptions/subscription.guard")).assertOrganizationWritable;
  await writableGuard(organizationId);
}

/**
 * Sessione di supporto, livello (b): prima di ogni altro controllo (anche della guardia di blocco)
 * una scrittura si rifiuta con un errore chiaro. Il livello (a) sta sotto, in Postgres.
 */
let supportWriteGuard = true;
/** Solo per i test: spegne il livello (b) per provare che il livello (a) regge da solo. */
export function setSupportWriteGuardForTests(enabled: boolean): void {
  supportWriteGuard = enabled;
}
async function assertNotSupportReadOnly(): Promise<void> {
  if (supportWriteGuard && (await isReadOnlyContext())) throw new SupportReadOnlyError();
}

function setOrganization(client: PrismaClient | Prisma.TransactionClient, organizationId: string) {
  return client.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
}

/**
 * `transaction_read_only` locale alla transazione. Con `set_config` in una `SELECT` e non con `SET LOCAL`
 * via `$executeRaw`, perche' l'estensione rifiuta ogni `$executeRaw` di una sessione di supporto.
 * Si usa solo con la sola lettura accesa.
 */
function setReadOnly(client: PrismaClient | Prisma.TransactionClient) {
  return client.$queryRaw`SELECT set_config('transaction_read_only', ${"on"}, true)`;
}

/**
 * Il client di tutta l'app: ogni query su un modello dell'azienda vede solo
 * l'azienda di chi lavora (organization-context.ts). Con un contesto, ogni
 * operazione (qualunque modello, SQL grezzo compreso) gira in una transazione a
 * lotto con `app.organization_id` impostato prima: lo leggono le policy RLS e il
 * default delle colonne. Dentro `transaction()` il contesto è già sulla
 * connessione: aprire qui un'altra transazione la porterebbe su un'altra
 * connessione (Prisma, issue 20678).
 *
 * Senza azienda: sui modelli d'azienda e sul SQL grezzo lancia
 * MissingOrganizationError; sui modelli esenti (User, UserProfile,
 * Organization) la query parte nuda (flussi di NextAuth) e le parti d'azienda
 * annidate tornano vuote (senza errore: per questo il login non passa da qui).
 *
 * Percorsi che usano `platformDb`, e perché (elenco completo in docs/SECURITY.md,
 * "Isolamento tra aziende"): identità (`getCurrentUser`, `findActiveMember`,
 * `organizationOfUser`), token API (`api-token.ts`, `request-organization.ts`),
 * login (`platform/login-identity.ts`), token pubblici e brand anonimo
 * (`platform/public-tokens.ts`, `platform/public-brand.ts`), ticket del collab
 * (`services/collab/auth.ts`).
 */
// Tipo dichiarato come il client base: l'estensione intercetta soltanto le query (contesto
// azienda, guardia di scrittura, sola lettura del supporto) e l'API resta identica a quella del
// client base. Tipizzarlo come base, e chiamare $extends senza i suoi generics, evita il calcolo
// del tipo del client esteso per ogni modello, che portava tsc oltre i 2 GB.
type QueryHookArgs = {
  model: string;
  operation: string;
  args: Record<string, unknown>;
  query: (args: Record<string, unknown>) => PromiseLike<unknown>;
};
type RawHookArgs = Pick<QueryHookArgs, "args" | "query">;
const extendQueries = (appBase.$extends as unknown as (extension: unknown) => unknown).bind(appBase) as (extension: unknown) => PrismaClient;

export const prisma: PrismaClient = extendQueries({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }: QueryHookArgs) {
        if (WRITE_OPERATIONS.has(operation)) await assertNotSupportReadOnly();
        if (ORGANIZATION_MODELS.has(model)) {
          const organizationId = await currentOrganizationId();
          // Dentro `transaction()` e `batch()` il controllo e' gia' stato fatto, una volta all'inizio.
          if (WRITE_OPERATIONS.has(operation) && !WRITE_EXEMPT_MODELS.has(model) && !isInTransactionScope()) {
            await assertWritable(organizationId);
          }
          const scoped = scopeArgs(operation, args as Record<string, unknown>, organizationId) as typeof args;
          return inSessionOf(organizationId, query, scoped);
        }
        // Modelli esenti: con un contesto la sessione si imposta lo stesso (relazioni
        // d'azienda annidate); senza, la query parte nuda.
        return inSessionOf(await currentOrganizationIdOrNull(), query, args);
      },
    },
    // SQL grezzo: senza azienda non parte (lancia MissingOrganizationError).
    // Attenzione: `$queryRaw` non passa dalla guardia di scrittura. Oggi serve solo a leggere: le
    // scritture vanno fatte col client del modello o con `$executeRaw` (senza RETURNING, che rende
    // solo il numero di righe), mai con `$queryRaw`.
    $queryRaw: async ({ args, query }: RawHookArgs) => inSessionOf(await currentOrganizationId(), query, args),
    $executeRaw: async ({ args, query }: RawHookArgs) => {
      await assertNotSupportReadOnly();
      return inSessionOf(await writableOrganizationId(), query, args);
    },
    $queryRawUnsafe: async ({ args, query }: RawHookArgs) => inSessionOf(await currentOrganizationId(), query, args),
    $executeRawUnsafe: async ({ args, query }: RawHookArgs) => {
      await assertNotSupportReadOnly();
      return inSessionOf(await writableOrganizationId(), query, args);
    },
  },
});

/** L'azienda per un SQL grezzo che scrive: stessa guardia delle scritture dei modelli. */
async function writableOrganizationId(): Promise<string> {
  const organizationId = await currentOrganizationId();
  if (!isInTransactionScope()) await assertWritable(organizationId);
  return organizationId;
}

/**
 * Esegue `query` con `app.organization_id` impostato sulla stessa connessione:
 * `set_config(..., true)` e la query in un'unica transazione a lotto. Dentro
 * `transaction()` o `batch()` il contesto è già sulla connessione e si salta.
 * Senza azienda la query parte nuda (solo i modelli esenti arrivano qui così).
 */
async function inSessionOf<A, R>(
  organizationId: string | null,
  query: (args: A) => PromiseLike<R>,
  args: A,
): Promise<R> {
  if (!organizationId || isInTransactionScope()) return query(args);
  // Sessione di supporto, livello (a): la transazione parte in sola lettura, Postgres rifiuta ogni scrittura (25006).
  const readOnly = await isReadOnlyContext();
  const prologue = readOnly
    ? [setOrganization(appBase, organizationId), setReadOnly(appBase)]
    : [setOrganization(appBase, organizationId)];
  const results = await appBase.$transaction([
    ...prologue,
    query(args) as unknown as Prisma.PrismaPromise<R>,
  ] as Prisma.PrismaPromise<unknown>[]);
  return results[prologue.length] as R;
}

export type AppPrismaClient = typeof prisma;
/** Il client che `transaction()` passa alla sua funzione. */
export type TxClient = Omit<AppPrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;
/**
 * Client iniettabile nei repository: quello dell'app o quello di una
 * transazione aperta da `transaction()`, così un flusso multi-entità
 * (es. pagamento, movimento, saldo fattura) ha rollback atomico.
 */
export type DbClient = AppPrismaClient | TxClient;
export type PlatformDbClient = PrismaClient | Prisma.TransactionClient;

/**
 * Il client di transazione che `transaction()` passa alla sua funzione: ogni
 * chiamata a un modello gira nello scope "in transazione", così l'estensione
 * non apre una transazione propria (porterebbe la query su un'altra
 * connessione, issue Prisma 20678). Lo scope NON copre l'intera funzione:
 * una query fatta nel callback col client globale (`prisma`) gira su un'altra
 * connessione, dove `app.organization_id` non è mai stato impostato, e deve
 * avere il suo set_config come fuori da una transazione. Per questo si marca
 * ogni singola chiamata che passa da `tx`, con l'await dentro lo scope perché
 * l'hook dell'estensione parte lì. Anche il SQL grezzo (`$queryRaw`, ...) gira
 * nello scope, perché l'hook salti la transazione propria; gli altri membri `$...`
 * passano invariati, ma legati al client vero.
 */
const RAW_MEMBERS = new Set(["$queryRaw", "$executeRaw", "$queryRawUnsafe", "$executeRawUnsafe"]);

function withTransactionScope(tx: TxClient, organizationId: string, readOnly: boolean): TxClient {
  const scopedDelegate = (delegate: object) =>
    new Proxy(delegate, {
      get(target, method, receiver) {
        const value = Reflect.get(target, method, receiver);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) =>
          runInTransactionScope(organizationId, async () => await (value as (...a: unknown[]) => unknown).apply(target, args), readOnly);
      },
    });
  return new Proxy(tx, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      // `$queryRaw`, `$executeRaw`: girano sul client vero (`this` = target). Chiamati col
      // proxy come `this` leggerebbero `_extensions` dal proxy, che lo avvolgerebbe.
      if (typeof prop === "string" && prop.startsWith("$")) {
        if (typeof value !== "function") return value;
        const bound = (value as (...a: unknown[]) => unknown).bind(target);
        if (!RAW_MEMBERS.has(prop)) return bound;
        return (...args: unknown[]) => runInTransactionScope(organizationId, async () => await bound(...args), readOnly);
      }
      if (typeof prop !== "string" || value === null || typeof value !== "object") return value;
      return scopedDelegate(value);
    },
  });
}

/**
 * Transazione interattiva con l'azienda impostata per prima. Al posto di
 * `prisma.$transaction(fn)`, che una regola ESLint vieta fuori da qui.
 */
export async function transaction<T>(
  fn: (tx: TxClient) => Promise<T>,
  options?: { timeout?: number; maxWait?: number },
): Promise<T> {
  const organizationId = await currentOrganizationId();
  const readOnly = await isReadOnlyContext();
  // Un controllo solo, prima di qualunque scrittura: niente a meta' se l'azienda e' bloccata.
  // Non in una sessione di supporto: li' la transazione e' in sola lettura e si legge anche un'azienda bloccata.
  if (!readOnly) await assertWritable(organizationId);
  return prisma.$transaction(async (tx) => {
    // Il tx e' esteso: anche questo $executeRaw passa dall'hook, che nello scope salta la transazione propria.
    await runInTransactionScope(organizationId, async () =>
      setOrganization(tx as unknown as Prisma.TransactionClient, organizationId),
    );
    if (readOnly) {
      await runInTransactionScope(organizationId, async () => setReadOnly(tx as unknown as Prisma.TransactionClient), true);
    }
    // Cast: assegnare `tx` a TxClient fa calcolare a tsc milioni di istanze di tipo.
    return fn(withTransactionScope(tx as unknown as TxClient, organizationId, readOnly));
  }, options);
}

/**
 * Transazione a lotto con l'azienda impostata per prima. Al posto di
 * `prisma.$transaction([...])`.
 */
export async function batch<T extends readonly unknown[]>(
  operations: [...{ [K in keyof T]: Prisma.PrismaPromise<T[K]> }],
): Promise<T> {
  const organizationId = await currentOrganizationId();
  const readOnly = await isReadOnlyContext();
  if (!readOnly) await assertWritable(organizationId);
  const prologue = readOnly
    ? [setOrganization(appBase, organizationId), setReadOnly(appBase)]
    : [setOrganization(appBase, organizationId)];
  const results = await runInTransactionScope(
    organizationId,
    () =>
      prisma.$transaction([...prologue, ...operations] as Prisma.PrismaPromise<unknown>[]),
    readOnly,
  );
  return results.slice(prologue.length) as unknown as T;
}
