import { platformDb } from "@/lib/db";

/**
 * Rate limiter a finestra fissa su una tabella Postgres `UNLOGGED`
 * (`RateLimitBucket`, migration 20261009090300), cosi' il limite vale anche
 * tra piu' istanze dell'app. Una tabella `UNLOGGED` non finisce nel WAL ed e'
 * veloce, ma si svuota dopo un crash di Postgres: va bene, un contatore perso
 * rimette solo a zero le finestre in corso.
 *
 * Perche' `platformDb` e SQL grezzo: il rate limit gira spesso SENZA contesto
 * d'azienda (login, rotte pubbliche) e non deve fermarsi davanti a un'azienda
 * bloccata. `platformDb` e' un client nudo (nessuna estensione, nessuna guardia
 * di blocco) sul ruolo `hub_platform`; la tabella non ha `organizationId` e non
 * ha policy RLS. Per l'MCP la chiave porta l'azienda nel nome (`mcp:<org>:<attore>`).
 *
 * Quando il database non risponde si ripiega su una `Map` in memoria: un
 * guasto del database non deve fermare il login.
 *
 * ATTENZIONE: `rateLimit` e `rateLimitReset` sono ASINCRONE. Una chiamata senza
 * `await` darebbe una `Promise`, sempre truthy: il limite verrebbe ignorato senza
 * errori. `rate-limit.async-callers.test.ts` legge i sorgenti e lo impedisce.
 */

export interface RateLimitResult {
  ok: boolean;
  /** Millisecondi mancanti al reset della finestra (0 se ok). */
  retryAfterMs: number;
}

interface Entry {
  count: number;
  resetAt: number;
}

/** Dopo un errore del database si usa la memoria per questo tempo, senza riprovare a ogni richiesta. */
const DB_RETRY_AFTER_MS = 10_000;
/** Una chiamata su N pota in modo opportunistico i bucket scaduti (la pulizia vera e' del cron). */
const PRUNE_EVERY = 200;

const store = new Map<string, Entry>();
let dbDownUntil = 0;
let calls = 0;

function inMemoryMode(): boolean {
  // RATE_LIMIT_STORE=memory forza la memoria (la config degli unit test lo imposta: niente database).
  return process.env.RATE_LIMIT_STORE === "memory" || Date.now() < dbDownUntil;
}

function memoryRateLimit(key: string, limit: number, windowMs: number, now: number): RateLimitResult {
  let entry = store.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    store.set(key, entry);
    pruneMemory(now);
  }
  entry.count += 1;
  return entry.count <= limit
    ? { ok: true, retryAfterMs: 0 }
    : { ok: false, retryAfterMs: entry.resetAt - now };
}

function pruneMemory(now: number): void {
  if (store.size < 1000) return;
  for (const [k, v] of store) {
    if (v.resetAt <= now) store.delete(k);
  }
}

/**
 * Conta un tentativo per `key`. Ritorna `ok: false` se superato `limit` nella
 * finestra `windowMs`. Un solo `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`
 * incrementa e legge in modo atomico; un tentativo oltre il limite incrementa
 * comunque il conteggio (innocuo, e tiene l'operazione atomica).
 * `resetAt` e' in millisecondi epoch (BIGINT): niente fusi orari di mezzo.
 */
export async function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): Promise<RateLimitResult> {
  if (inMemoryMode()) return memoryRateLimit(key, limit, windowMs, now);
  try {
    const rows = await platformDb.$queryRaw<{ count: number; resetAt: bigint | number }[]>`
      INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
      VALUES (${key}, 1, ${now + windowMs}::bigint)
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimitBucket"."resetAt" <= ${now}::bigint THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
        "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= ${now}::bigint THEN ${now + windowMs}::bigint ELSE "RateLimitBucket"."resetAt" END
      RETURNING "count", "resetAt"`;
    const row = rows[0];
    if (!row) throw new Error("RateLimitBucket: nessuna riga restituita");
    if (++calls % PRUNE_EVERY === 0) void pruneRateLimitBuckets(now).catch(() => undefined);
    const ok = Number(row.count) <= limit;
    return { ok, retryAfterMs: ok ? 0 : Math.max(0, Number(row.resetAt) - now) };
  } catch (error) {
    dbDownUntil = Date.now() + DB_RETRY_AFTER_MS;
    console.error("rate limit: database non raggiungibile, uso la memoria", error);
    return memoryRateLimit(key, limit, windowMs, now);
  }
}

/** Azzera il contatore di una chiave (es. dopo un login riuscito), per tutte le istanze. */
export async function rateLimitReset(key: string): Promise<void> {
  store.delete(key);
  if (process.env.RATE_LIMIT_STORE === "memory") return;
  try {
    await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" = ${key}`;
  } catch (error) {
    console.error("rate limit: reset non riuscito", error);
  }
}

/** Cancella i bucket scaduti e ritorna quanti sono. La chiama il cron (rotta interna) e, ogni tanto, `rateLimit`. */
export async function pruneRateLimitBuckets(now: number = Date.now()): Promise<number> {
  for (const [k, v] of store) {
    if (v.resetAt <= now) store.delete(k);
  }
  if (process.env.RATE_LIMIT_STORE === "memory") return 0;
  return platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "resetAt" <= ${now}::bigint`;
}

/** Stesso nome del brief del piano. */
export const pruneRateLimit = pruneRateLimitBuckets;

/** Solo per i test: azzera memoria, interruttore del database e contatore delle potature. */
export function resetRateLimitStateForTests(): void {
  store.clear();
  dbDownUntil = 0;
  calls = 0;
}
