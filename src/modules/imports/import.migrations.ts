import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Client } from "pg";

/** Prima migration con le organizzazioni: un archivio piu' vecchio non e' importabile. */
export const MULTI_ORG_FIRST = "20261003100000_organizations";

/**
 * Cartella delle migration: argomento, poi `HUB_MIGRATIONS_DIR` (test), poi
 * `prisma/migrations` sotto la cartella di lavoro (l'immagine runner la copia
 * in /app/prisma/migrations).
 */
function migrationsDir(dir?: string): string {
  return dir ?? process.env.HUB_MIGRATIONS_DIR ?? join(process.cwd(), "prisma", "migrations");
}

/** Nomi delle migration in ordine; `migration_lock.toml` e i file sciolti si ignorano. */
export async function listMigrations(dir?: string): Promise<string[]> {
  const entries = await readdir(migrationsDir(dir), { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

export type ArchiveMigrationVerdict = "ok" | "older-than-multi-org" | "newer-than-cloud" | "unknown";

/** Giudica l'ultima migration dell'archivio rispetto a quelle che il cloud conosce. */
export function classifyArchiveMigration(last: string, available: string[]): ArchiveMigrationVerdict {
  if (!available.includes(last)) {
    // Un nome ben formato oltre l'ultima disponibile viene da una versione piu'
    // nuova; qualunque altro nome non si riconosce.
    const newest = available[available.length - 1];
    if (newest && /^\d{14}_/.test(last) && last > newest) return "newer-than-cloud";
    return "unknown";
  }
  if (last < MULTI_ORG_FIRST) return "older-than-multi-org";
  return "ok";
}

/**
 * Applica le migration mancanti a un database di prova (scratch) e le registra in
 * `_prisma_migrations` come fa desktop/app/migrate.mjs. Restituisce i nomi applicati.
 * Una migration che fallisce resta con `finished_at` nullo e l'errore viene rilanciato.
 */
export async function applyMissingMigrations(
  client: Client,
  available: string[],
  applied: string[],
  dir?: string,
): Promise<string[]> {
  const done = new Set(applied);
  const pending = available.filter((name) => !done.has(name));
  const root = migrationsDir(dir);
  const result: string[] = [];

  if (pending.length) {
    // Alcune migration creano indici gin_trgm_ops. Se l'estensione non si puo'
    // creare, sara' la migration a dirlo.
    await client.query("CREATE EXTENSION IF NOT EXISTS pg_trgm").catch(() => undefined);
  }

  for (const name of pending) {
    // Il database e' di prova: la RLS non serve e FORCE filtrerebbe gli UPDATE
    // delle migration anche per il proprietario (es. lowercase_emails).
    await client.query(`DO $$ DECLARE t record; BEGIN
      FOR t IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname = 'public' LOOP
        EXECUTE format('ALTER TABLE %I.%I NO FORCE ROW LEVEL SECURITY', t.schemaname, t.tablename);
      END LOOP; END $$`);

    const sql = await readFile(join(root, name, "migration.sql"), "utf8");
    const id = randomUUID();
    await client.query(
      `INSERT INTO "_prisma_migrations" (id, checksum, migration_name) VALUES ($1, $2, $3)`,
      [id, createHash("sha256").update(sql).digest("hex"), name],
    );
    try {
      // Un file = una query: transazione implicita. CREATE INDEX CONCURRENTLY non
      // puo' stare in una transazione: quei file vanno statement per statement.
      const statements = /CONCURRENTLY/i.test(sql)
        ? sql.split(/;\s*$/m).filter((s) => s.replace(/--.*$/gm, "").trim())
        : [sql];
      for (const statement of statements) await client.query(statement);
    } catch (error) {
      await client.query(`UPDATE "_prisma_migrations" SET logs = $2 WHERE id = $1`, [id, String(error)]);
      throw new Error(`migration ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    await client.query(
      `UPDATE "_prisma_migrations" SET finished_at = now(), applied_steps_count = 1 WHERE id = $1`,
      [id],
    );
    result.push(name);
  }
  return result;
}

/** Come desktop/app/migrate.mjs: la tabella dei registri esiste prima delle migration. */
export async function ensureMigrationsTable(client: Client): Promise<void> {
  await client.query(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      "id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ,
      "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
      "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
}
