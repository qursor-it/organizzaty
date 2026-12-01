import pg from "pg";
import { parsePgUrl, pgTool, runPgTool } from "@/lib/pg-tools";
import { RLS_MEMBERSHIP_MODELS } from "@/lib/db/rls-models";
import type { ScratchDatabase } from "./export.scratch";

/**
 * Dump del database temporaneo, gia' riscritto e ripulito (task 2-4): e' il
 * `dump.backup` dell'archivio.
 *
 * Il dump e' `-Fc --no-owner --no-acl`, ma con `-Fc` pg_dump ignora `--no-owner`
 * (vale solo a `pg_restore`): il proprietario resta nel file. Per questo gli
 * oggetti passano prima a `pg_database_owner` (`handOverOwnership`), un ruolo
 * che esiste in ogni Postgres 14+, desktop compreso. Cosi' niente `OWNER TO hub_export` e niente
 * `GRANT` verso `hub_app`, cosi' si ripristina in un database vuoto senza i
 * ruoli del cloud (come fa il desktop con `pg_restore --single-transaction`).
 * La RLS resta nello schema (policy e `ENABLE`/`FORCE`), come in quello del
 * desktop, dove l'utente e' superuser e la ignora.
 */

/** L'azienda che rimane nel temporaneo dopo `rewriteIds`: la stessa in ogni archivio. */
export const ARCHIVE_ORGANIZATION_ID = "default-organization";

const q = (name: string) => pg.escapeIdentifier(name);

async function connect(url: string): Promise<pg.Client> {
  const c = parsePgUrl(url);
  const client = new pg.Client({ host: c.host, port: Number(c.port), user: c.user, password: c.password, database: c.database });
  await client.connect();
  return client;
}

/**
 * Porta a `pg_database_owner` ogni oggetto di `public` (tabelle, sequence, viste,
 * tipi, funzioni; `hub_export`, proprietario del database, ne e' membro
 * implicito). `REASSIGN OWNED` non e' permesso (serve SET ROLE sul ruolo), `ALTER
 * ... OWNER TO` si'. Si saltano gli oggetti di estensioni (pg_trgm: nel dump c'e'
 * solo `CREATE EXTENSION`) e le sequence di colonne, che seguono la tabella.
 */
async function handOverOwnership(client: pg.Client): Promise<void> {
  const target = "pg_database_owner";
  const notExt = (cls: string, oid: string) =>
    `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${cls}'::regclass AND d.objid = ${oid} AND d.deptype = 'e')`;
  const stmts: string[] = [];
  const add = async (sql: string, build: (r: Record<string, string>) => string) => {
    const { rows } = await client.query<Record<string, string>>(sql);
    for (const r of rows) stmts.push(build(r));
  };
  // Prima le tabelle: le sequence possedute da una colonna seguono da sole.
  await add(
    `SELECT c.oid, c.relkind AS k, c.relname AS n FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
        AND c.relkind IN ('r','p','v','m','S','f') AND c.relowner <> 'pg_database_owner'::regrole AND ${notExt("pg_class", "c.oid")}
      ORDER BY (c.relkind IN ('r','p')) DESC, c.relname`,
    (r) => `ALTER ${r.k === "S" ? "SEQUENCE" : r.k === "v" ? "VIEW" : r.k === "m" ? "MATERIALIZED VIEW" : r.k === "f" ? "FOREIGN TABLE" : "TABLE"} public.${q(r.n)} OWNER TO ${target}`,
  );
  await add(
    `SELECT t.typname AS n FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype IN ('e','d','r')
        AND t.typowner <> 'pg_database_owner'::regrole AND ${notExt("pg_type", "t.oid")}`,
    (r) => `ALTER TYPE public.${q(r.n)} OWNER TO ${target}`,
  );
  await add(
    `SELECT p.oid::regprocedure::text AS sig, p.prokind AS k FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
        AND p.proowner <> 'pg_database_owner'::regrole AND ${notExt("pg_proc", "p.oid")}`,
    (r) => `ALTER ${r.k === "p" ? "PROCEDURE" : r.k === "a" ? "AGGREGATE" : "FUNCTION"} ${r.sig} OWNER TO ${target}`,
  );
  for (const sql of stmts) {
    try {
      await client.query(sql);
    } catch (error) {
      // Una sequence di colonna passata con la tabella non e' un errore, e non esiste piu' da cambiare.
      throw new Error(`${sql}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * Rimette `FORCE ROW LEVEL SECURITY` sulle tabelle con una policy (il caricamento
 * l'aveva tolta, vedi `createScratchDatabase`): lo schema del dump torna uguale
 * a quello del cloud. Prima controlla che ogni riga di quelle tabelle abbia
 * l'azienda dell'archivio: con `FORCE` e il contesto d'azienda, `pg_dump` vede
 * solo quelle, e una riga con un altro `organizationId` sparirebbe dal dump in
 * silenzio. Se ce n'e' una, si ferma.
 */
async function restoreForceAndCheckRows(client: pg.Client): Promise<void> {
  const { rows: tables } = await client.query<{ name: string }>(
    `SELECT DISTINCT c.relname AS name FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' ORDER BY 1`,
  );
  const strangers: string[] = [];
  for (const { name } of tables) {
    // "User" e "UserProfile" non hanno organizationId: la policy li mostra solo con una membership
    // nell'azienda del contesto, quindi uno "straniero" e' un utente (o un profilo) senza membership nell'archivio.
    const membershipModel = RLS_MEMBERSHIP_MODELS[name];
    const sql = membershipModel
      ? `SELECT count(*) AS n FROM ${q(name)} u WHERE NOT EXISTS (
           SELECT 1 FROM "Membership" m WHERE m."userId" = u.${q(membershipModel.column ?? "id")} AND m."organizationId" = $1)`
      : `SELECT count(*) AS n FROM ${q(name)} WHERE "organizationId" IS DISTINCT FROM $1`;
    const { rows } = await client.query<{ n: string }>(sql, [ARCHIVE_ORGANIZATION_ID]);
    if (Number(rows[0].n) > 0) strangers.push(`${name} (${rows[0].n})`);
  }
  if (strangers.length > 0) {
    throw new Error(`Righe con un'azienda diversa da ${ARCHIVE_ORGANIZATION_ID} nel database temporaneo: ${strangers.join(", ")}`);
  }
  for (const { name } of tables) await client.query(`ALTER TABLE ${q(name)} FORCE ROW LEVEL SECURITY`);
}

/**
 * Scrive in `target` il `pg_dump -Fc` del database temporaneo e ne verifica la
 * lettura con `pg_restore --list`. Ritorna cio' che serve al manifest: l'ultima
 * migration finita e la collation del database.
 *
 * Le tabelle del temporaneo, dopo il caricamento, sono `NO FORCE`: `hub_export`
 * ne e' il proprietario e la RLS non lo tocca. Qui pero' si rimette `FORCE`
 * (per avere nello schema lo stesso stato del cloud), quindi `pg_dump` gira con
 * `--enable-row-security` e il contesto d'azienda in `PGOPTIONS`.
 */
export async function dumpScratch(
  scratch: ScratchDatabase,
  target: string,
): Promise<{ lastMigration: string; collation: { collate: string; ctype: string } }> {
  const client = await connect(scratch.url);
  let facts: { lastMigration: string; collation: { collate: string; ctype: string } };
  try {
    const { rows } = await client.query<{ last: string | null; collate: string; ctype: string }>(
      `SELECT (SELECT max(migration_name) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS last,
              datcollate AS collate, datctype AS ctype
         FROM pg_database WHERE datname = current_database()`,
    );
    if (!rows[0]?.last) throw new Error("Nessuna migration finita nel database temporaneo: manifest impossibile");
    facts = { lastMigration: rows[0].last, collation: { collate: rows[0].collate, ctype: rows[0].ctype } };
    await restoreForceAndCheckRows(client);
    await handOverOwnership(client);
  } finally {
    await client.end();
  }

  await pgTool("pg_dump", ["-Fc", "--no-owner", "--no-acl", "--enable-row-security", "-f", target], {
    url: scratch.url,
    env: { PGOPTIONS: `-c app.organization_id=${ARCHIVE_ORGANIZATION_ID}` },
  });
  // Il file si deve leggere: un dump troncato fallirebbe qui e non da chi importa.
  const { stdout } = await runPgTool("pg_restore", ["--list", target]);
  if (!/\bTABLE DATA\b/.test(stdout)) throw new Error("Il dump non contiene dati: pg_restore --list non elenca nessuna TABLE DATA");
  return facts;
}
