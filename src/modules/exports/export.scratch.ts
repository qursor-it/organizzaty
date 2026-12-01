import { pipeline } from "node:stream/promises";
import pg from "pg";
import { from as copyFrom, to as copyTo } from "pg-copy-streams";
import { parsePgUrl, pgConnectionArgs, runPgTool } from "@/lib/pg-tools";
import type { TablePlan } from "./export.tables";
import { USER_REFERENCE_COLUMNS } from "./export.user-refs";

/**
 * Database temporaneo dell'esportazione: si crea con `hub_export` (CREATEDB),
 * vi si copia lo schema del cloud e le righe della sola azienda, e si butta
 * via. Nessuna riga di un'altra azienda deve entrare qui.
 */
export type ScratchDatabase = { name: string; url: string; drop(): Promise<void> };

export const q = (name: string) => pg.escapeIdentifier(name);

/** Il nome dell'URL con un altro database, stesse credenziali. */
export function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${encodeURIComponent(database)}`;
  return u.toString();
}

/** Connessione `pg` con l'URL dato; `schema=public` di Prisma non e' un parametro di libpq. */
export async function connect(url: string): Promise<pg.Client> {
  const c = parsePgUrl(url);
  const client = new pg.Client({
    host: c.host,
    port: Number(c.port),
    user: c.user,
    password: c.password,
    database: c.database,
  });
  await client.connect();
  return client;
}

export function scratchName(jobId: string): string {
  const clean = jobId.replace(/[^A-Za-z0-9]/g, "");
  if (!clean) throw new Error("jobId senza caratteri utilizzabili per il nome del database temporaneo");
  return `hub_export_${clean}`.slice(0, 63);
}

/**
 * `CREATEDB` con `hub_export` (fuori da transazione), schema da `pg_dump
 * --schema-only --no-owner --no-acl` dello stesso database, `NO FORCE ROW
 * LEVEL SECURITY` su ogni tabella (il caricamento non ha contesto d'azienda) e
 * `_prisma_migrations` copiata intera. Se un passo fallisce il database
 * appena creato viene tolto.
 */
export async function createScratchDatabase(opts: { exportUrl: string; jobId: string }): Promise<ScratchDatabase> {
  const name = scratchName(opts.jobId);
  const url = withDatabase(opts.exportUrl, name);

  const drop = async () => {
    const admin = await connect(opts.exportUrl);
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${q(name)} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  };

  const admin = await connect(opts.exportUrl);
  try {
    const { rows } = await admin.query<{ datcollate: string; datctype: string }>(
      `SELECT datcollate, datctype FROM pg_database WHERE datname = current_database()`,
    );
    const { datcollate, datctype } = rows[0];
    await admin.query(
      `CREATE DATABASE ${q(name)} TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE ${pg.escapeLiteral(datcollate)} LC_CTYPE ${pg.escapeLiteral(datctype)}`,
    );
  } finally {
    await admin.end();
  }

  try {
    const src = pgConnectionArgs(opts.exportUrl);
    const { stdout: schema } = await runPgTool("pg_dump", [...src.args, "--schema-only", "--no-owner", "--no-acl"], {
      env: src.env,
    });
    const dst = pgConnectionArgs(url);
    await runPgTool("psql", [...dst.args, "-q", "-v", "ON_ERROR_STOP=1", "-f", "-"], { env: dst.env, input: schema });

    const scratch = await connect(url);
    try {
      const { rows: tables } = await scratch.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
      );
      for (const { tablename } of tables) await scratch.query(`ALTER TABLE ${q(tablename)} NO FORCE ROW LEVEL SECURITY`);
    } finally {
      await scratch.end();
    }

    await copyWholeTable(opts.exportUrl, url, "_prisma_migrations");
  } catch (error) {
    await drop().catch(() => undefined);
    throw error;
  }

  return { name, url, drop };
}

/**
 * Colonne copiabili di una tabella, nell'ordine fisico: le generate (per
 * esempio `Communication.searchVector`) non si scrivono con `COPY FROM`, e il
 * database di destinazione le ricalcola da solo.
 */
async function copyableColumns(client: pg.Client, table: string): Promise<string> {
  const { rows } = await client.query<{ attname: string }>(
    `SELECT a.attname FROM pg_attribute a
      WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
      ORDER BY a.attnum`,
    [`public.${q(table)}`],
  );
  return rows.map((r) => q(r.attname)).join(", ");
}

/** `COPY` delle righe di una tabella (con `WHERE` opzionale) verso la stessa tabella di destinazione, in streaming. Ritorna le righe scritte. */
async function copyTable(source: pg.Client, target: pg.Client, table: string, where?: string): Promise<number> {
  const columns = await copyableColumns(target, table);
  const select = `SELECT ${columns} FROM ${q(table)}${where ? ` WHERE ${where}` : ""}`;
  const out = source.query(copyTo(`COPY (${select}) TO STDOUT`));
  const into = target.query(copyFrom(`COPY ${q(table)} (${columns}) FROM STDIN`));
  await pipeline(out, into);
  return into.rowCount ?? 0;
}

async function copyWholeTable(fromUrl: string, toUrl: string, table: string): Promise<void> {
  const source = await connect(fromUrl);
  const target = await connect(toUrl);
  try {
    await copyTable(source, target, table);
  } finally {
    await source.end();
    await target.end();
  }
}

/**
 * Gli utenti dell'azienda: chi ha una `Membership` (cancellate comprese) piu'
 * gli id utente a cui puntano le righe dell'azienda: ogni colonna con chiave
 * esterna verso `User` (dal catalogo) e ogni colonna `*Id` senza FK elencata in
 * `USER_REFERENCE_COLUMNS` (l'assegnatario di un task, chi ha creato una riga).
 * `client` deve avere gia' il contesto d'azienda; il `WHERE` esplicito resta
 * comunque (fallisce chiuso).
 */
export async function sourceUserIds(client: pg.Client, organizationId: string): Promise<string[]> {
  const ids = new Set<string>();
  const { rows: refs } = await client.query<{ table_name: string; column_name: string }>(
    `SELECT cl.relname AS table_name, a.attname AS column_name
       FROM pg_constraint c
       JOIN pg_class cl ON cl.oid = c.conrelid
       JOIN pg_class pl ON pl.oid = c.confrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND n.nspname = 'public' AND pl.relname = 'User'
        AND EXISTS (SELECT 1 FROM pg_attribute o WHERE o.attrelid = c.conrelid AND o.attname = 'organizationId' AND NOT o.attisdropped)`,
  );
  // La membership e' la base: e' tra i riferimenti a User, ma la nominiamo per chiarezza.
  const wanted = new Set(refs.map((r) => `${r.table_name}.${r.column_name}`));
  wanted.add("Membership.userId");
  for (const key of USER_REFERENCE_COLUMNS) wanted.add(key);
  // Le colonne `String[]` (per esempio `allowedViewerIds`) si leggono con `unnest`.
  const { rows: arrays } = await client.query<{ key: string }>(
    `SELECT cl.relname || '.' || a.attname AS key
       FROM pg_attribute a
       JOIN pg_class cl ON cl.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       JOIN pg_type t ON t.oid = a.atttypid
      WHERE n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped AND t.typcategory = 'A'`,
  );
  const isArray = new Set(arrays.map((r) => r.key));
  for (const key of wanted) {
    const [table, column] = key.split(".");
    const select = isArray.has(key) ? `unnest(${q(column)})` : q(column);
    const { rows } = await client.query<{ id: string }>(
      `SELECT DISTINCT ${select} AS id FROM ${q(table)} WHERE "organizationId" = $1 AND ${q(column)} IS NOT NULL`,
      [organizationId],
    );
    for (const r of rows) ids.add(r.id);
  }
  return [...ids].sort();
}

/**
 * Punto d'estensione della privacy: predicato SQL in piu', messo in `AND` al
 * `WHERE` della tabella. Lo costruisce solo `export.privacy.ts`
 * (`buildPrivacyFilters`), mai l'input dell'utente.
 */
export function rowFilterFor(table: string, rowFilters?: Record<string, string>): string {
  return rowFilters?.[table]?.trim() ?? "";
}

/** `WHERE` della copia e `WHERE` dei conteggi d'origine (senza i filtri di privacy) per una tabella. */
function whereClauses(
  plan: TablePlan,
  organizationId: string,
  userIds: string[],
  filter: string,
): { copy: string; total: string } {
  const org = pg.escapeLiteral(organizationId);
  const ids = `ARRAY[${userIds.map((i) => pg.escapeLiteral(i)).join(", ")}]::text[]`;
  let base: string;
  if (plan.kind === "organization") base = `"organizationId" = ${org}`;
  else if (plan.table === "Organization") base = `"id" = ${org}`;
  // Solo chi ha ancora la membership: un ex membro anonimizzato non entra nella copia (ne' con la RLS ne' senza).
  else if (plan.table === "User")
    base = `"id" = ANY (${ids}) AND EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = "User"."id" AND m."organizationId" = ${org})`;
  else if (plan.table === "UserProfile")
    base = `"userId" = ANY (${ids}) AND EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = "UserProfile"."userId" AND m."organizationId" = ${org})`;
  else throw new Error(`Tabella globale senza filtro: ${plan.table}`);
  return { total: base, copy: filter ? `${base} AND (${filter})` : base };
}

/**
 * Chiavi esterne dello scratch rese differibili per la durata della copia:
 * `COPY` e' un'unica istruzione per tabella e non controlla l'ordine delle
 * righe, quindi una FK auto-referenziale (cartella figlia prima del padre)
 * fallirebbe. Differite, vengono verificate al commit; poi tornano
 * `NOT DEFERRABLE` come le aveva lo schema, cosi' il dump finale non cambia.
 */
export async function withDeferredForeignKeys<T>(client: pg.Client, fn: () => Promise<T>): Promise<T> {
  const { rows } = await client.query<{ tbl: string; con: string }>(
    `SELECT cl.relname AS tbl, c.conname AS con
       FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE c.contype = 'f' AND n.nspname = 'public' AND NOT c.condeferrable`,
  );
  const alter = async (mode: string) => {
    for (const r of rows) await client.query(`ALTER TABLE ${q(r.tbl)} ALTER CONSTRAINT ${q(r.con)} ${mode}`);
  };
  await client.query("BEGIN");
  try {
    await alter("DEFERRABLE INITIALLY IMMEDIATE");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  let copyFailed = false;
  try {
    await client.query("BEGIN");
    await client.query("SET CONSTRAINTS ALL DEFERRED");
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    copyFailed = true;
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    // Il ritorno a NOT DEFERRABLE e' parte del risultato: se fallisce il dump porterebbe vincoli
    // differibili senza che nessuno lo sappia. L'errore della copia, se c'e', ha la precedenza.
    await client.query("ROLLBACK").catch(() => undefined);
    await client.query("BEGIN");
    try {
      await alter("NOT DEFERRABLE");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (!copyFailed) throw error;
      console.error("[export] ritorno a NOT DEFERRABLE fallito dopo un errore di copia:", error);
    }
  }
}

/**
 * Copia le righe dell'azienda nel database temporaneo, nell'ordine di `plan`.
 * Lettura con `hub_app` (`appUrl`) in una transazione `REPEATABLE READ READ
 * ONLY` con il contesto d'azienda: uno snapshot unico per righe e conteggi, e
 * la RLS filtra comunque. `rowFilters` (tabella -> predicato SQL) lo
 * costruisce solo la privacy. `copied` = righe scritte; `sourceTotals` = righe
 * dell'azienda in origine (la differenza e' cio' che la privacy ha escluso).
 */
export async function copyOrganizationRows(opts: {
  appUrl: string;
  scratch: ScratchDatabase;
  organizationId: string;
  plan: TablePlan[];
  rowFilters?: Record<string, string>;
  /**
   * Correzioni SQL sul temporaneo dopo la copia (per esempio `PRIVACY_FIXUPS`):
   * azzerano i riferimenti che puntano a righe escluse e che restano.
   */
  fixups?: ReadonlyArray<string>;
  /**
   * Insiemi di filtri in piu', solo per i conteggi (nome -> tabella -> predicato
   * di cio' che resta): `excludedBy[nome][tabella]` = righe che quel solo
   * insieme avrebbe escluso. Serve a dividere le esclusioni per classe.
   */
  countFilterSets?: Record<string, Record<string, string>>;
}): Promise<{
  copied: Record<string, number>;
  sourceTotals: Record<string, number>;
  excludedBy: Record<string, Record<string, number>>;
  /** Voci di registro di ex membri rimaste senza autore nella copia. */
  formerMemberAuditEntries: number;
}> {
  const source = await connect(opts.appUrl);
  const target = await connect(opts.scratch.url);
  const copied: Record<string, number> = {};
  const sourceTotals: Record<string, number> = {};
  const excludedBy: Record<string, Record<string, number>> = {};
  let formerMemberAuditEntries = 0;
  for (const name of Object.keys(opts.countFilterSets ?? {})) excludedBy[name] = {};
  try {
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await source.query("SELECT set_config('app.organization_id', $1, true)", [opts.organizationId]);
    const userIds = await sourceUserIds(source, opts.organizationId);

    await withDeferredForeignKeys(target, async () => {
      for (const plan of opts.plan) {
        const where = whereClauses(plan, opts.organizationId, userIds, rowFilterFor(plan.table, opts.rowFilters));
        const { rows } = await source.query<{ n: string }>(`SELECT count(*) AS n FROM ${q(plan.table)} WHERE ${where.total}`);
        sourceTotals[plan.table] = Number(rows[0].n);
        copied[plan.table] = await copyTable(source, target, plan.table, where.copy);
        for (const [name, set] of Object.entries(opts.countFilterSets ?? {})) {
          const extra = rowFilterFor(plan.table, set);
          if (!extra) continue;
          const kept = await source.query<{ n: string }>(
            `SELECT count(*) AS n FROM ${q(plan.table)} WHERE ${where.total} AND (${extra})`,
          );
          excludedBy[name][plan.table] = sourceTotals[plan.table] - Number(kept.rows[0].n);
        }
      }
      for (const sql of opts.fixups ?? []) await target.query(sql);
      // Le voci di registro di chi non e' piu' membro puntano a un User che non e' nella copia: restano, senza autore.
      const orphans = await target.query(
        `UPDATE "AuditLog" SET "userId" = NULL WHERE "userId" IS NOT NULL AND "userId" NOT IN (SELECT "id" FROM "User")`,
      );
      formerMemberAuditEntries = orphans.rowCount ?? 0;
    });
    await source.query("COMMIT");
  } finally {
    await source.query("ROLLBACK").catch(() => undefined);
    await source.end();
    await target.end();
  }
  return { copied, sourceTotals, excludedBy, formerMemberAuditEntries };
}

/**
 * Toglie i database temporanei di questi job, anche quando le righe `ExportJob` non ci sono piu'
 * (la cancellazione di un'azienda li cerca per gli id salvati alla Partenza). Un database che non c'e' non e' un errore.
 */
export async function dropScratchDatabases(adminUrl: string, jobIds: string[]): Promise<void> {
  if (jobIds.length === 0) return;
  const admin = await connect(adminUrl);
  try {
    for (const id of jobIds) await admin.query(`DROP DATABASE IF EXISTS ${q(scratchName(id))} WITH (FORCE)`);
  } finally {
    await admin.end().catch(() => undefined);
  }
}
