import type pg from "pg";
import { connect } from "@/modules/exports/export.scratch";

/**
 * Transazione di copia dell'importazione (C3, task 7): un client `pg` dedicato
 * (Prisma non sa fare `COPY FROM STDIN`), una sola transazione per utenti e righe.
 *
 * Connessione su `DATABASE_URL_PLATFORM`, o su `DATABASE_URL` se non c'e' (RLS spenta,
 * stesso ripiego dell'app). Si parte come piattaforma: gli utenti si inseriscono qui
 * (`hub_app` non puo' scrivere `User`). Poi `asApp()` fa `SET LOCAL ROLE` sul ruolo app
 * e imposta l'azienda: da quel punto la RLS controlla ogni riga d'azienda.
 *
 * REGOLA: dopo `asApp()` non si torna a scritture da piattaforma. Il `SET LOCAL ROLE`
 * non si annulla da dentro (la guardia sotto fa lanciare `platformWrite()`).
 */
export type ImportTx = {
  client: pg.Client;
  /** Passa al ruolo app (solo in modalita' RLS) e imposta l'azienda. Idempotente. */
  asApp(): Promise<void>;
  /** Da chiamare prima di ogni scrittura da piattaforma: lancia se `asApp()` e' gia' passato. */
  platformWrite(): void;
};

export type ImportTxOptions = { statementTimeoutMs?: number; lockTimeoutMs?: number };

const DEFAULT_STATEMENT_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_LOCK_TIMEOUT_MS = 30_000;

/** Nome del ruolo app dall'utente di `DATABASE_URL_APP`; null = RLS spenta. */
export function appRoleName(env: Record<string, string | undefined> = process.env): string | null {
  const url = env.DATABASE_URL_APP?.trim();
  if (!url) return null;
  return decodeURIComponent(new URL(url).username) || null;
}

export async function withImportTransaction<T>(
  organizationId: string,
  fn: (tx: ImportTx) => Promise<T>,
  opts: ImportTxOptions = {},
): Promise<T> {
  const url = process.env.DATABASE_URL_PLATFORM?.trim() || process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL mancante: serve DATABASE_URL_PLATFORM oppure DATABASE_URL");
  const role = appRoleName();
  // Fail closed: col ruolo di piattaforma (BYPASSRLS) ma senza ruolo app non c'e' modo di passare alla RLS.
  if (process.env.DATABASE_URL_PLATFORM?.trim() && !role) {
    throw new Error("DATABASE_URL_PLATFORM impostata senza DATABASE_URL_APP: la copia girerebbe senza RLS");
  }
  const client = await connect(url);
  let appMode = false;
  try {
    await client.query("BEGIN");
    // SET LOCAL non accetta parametri: set_config(..., true) vale per la sola transazione.
    await client.query("SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true)", [
      String(opts.statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS),
      String(opts.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS),
    ]);
    const tx: ImportTx = {
      client,
      async asApp() {
        if (appMode) return;
        if (role) await client.query(`SET LOCAL ROLE ${client.escapeIdentifier(role)}`);
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        appMode = true;
      },
      platformWrite() {
        if (appMode) throw new Error("Scrittura da piattaforma dopo asApp(): non ammessa nella transazione di copia");
      },
    };
    const result = await fn(tx);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}
