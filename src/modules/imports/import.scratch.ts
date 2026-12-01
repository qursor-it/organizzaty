import { stat } from "node:fs/promises";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type pg from "pg";
import { from as copyFrom } from "pg-copy-streams";
import { connect, q, withDatabase } from "@/modules/exports/export.scratch";
import { readDumpToc, streamTableData, tableDataEntries } from "./import.dump";
import { applyMissingMigrations, ensureMigrationsTable, listMigrations } from "./import.migrations";
import { IMPORT_ERROR_MESSAGES } from "./import.schema";
import { ImportError } from "./import.types";

/**
 * Database temporaneo dell'importazione: `hub_import_<jobId>`, creato con
 * `hub_export` (CREATEDB). Il dump del desktop e' input NON fidato e non lo
 * esegue nessuno (niente pg_restore): lo schema nasce solo dalle nostre
 * migration e dall'archivio si leggono i dati COPY, caricati con istruzioni
 * COPY scritte da noi.
 */
export type ImportScratch = { name: string; url: string };

/** Tetto di sicurezza ai byte decompressi: 200 GiB, qualunque sia il fattore configurato. */
export const MAX_EXPANSION_CEILING = 200 * 1024 ** 3;
const STATEMENT_TIMEOUT_MS = 15 * 60 * 1000;
const LOCK_TIMEOUT_MS = 60 * 1000;

/** Byte decompressi ammessi: dimensione dell'archivio x `HUB_IMPORT_MAX_EXPANSION` (default 10), mai oltre 200 GiB. */
export function maxExpandedBytes(archiveSize: number): number {
  const raw = Number(process.env.HUB_IMPORT_MAX_EXPANSION);
  const factor = Number.isFinite(raw) && raw > 0 ? raw : 10;
  return Math.min(Math.max(1, Math.floor(archiveSize * factor)), MAX_EXPANSION_CEILING);
}

/** Connessione al temporaneo con timeout su istruzioni e lock. */
async function connectScratch(url: string): Promise<pg.Client> {
  const c = await connect(url);
  try {
    await c.query(`SET statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    await c.query(`SET lock_timeout = ${LOCK_TIMEOUT_MS}`);
  } catch (error) {
    await c.end().catch(() => undefined);
    throw error;
  }
  return c;
}

export function scratchDatabaseName(jobId: string): string {
  const clean = jobId.replace(/[^A-Za-z0-9]/g, "");
  if (!clean) throw new Error("jobId senza caratteri utilizzabili per il nome del database temporaneo");
  return `hub_import_${clean}`.slice(0, 63);
}

function exportUrl(): string {
  const url = process.env.DATABASE_URL_EXPORT?.trim();
  if (!url) throw new Error("DATABASE_URL_EXPORT non impostata");
  return url;
}

function corrupt(detail: string): ImportError {
  return new ImportError("corrupt", `Il database contenuto nell'archivio non e' valido (${detail})`);
}

/** Idempotente: un database che non c'e' non e' un errore. */
export async function dropImportScratch(name: string): Promise<void> {
  const admin = await connect(exportUrl());
  try {
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${q(name)} WITH (FORCE)`);
    } catch (error) {
      // FORCE chiude le sessioni solo dello stesso ruolo: senza permesso si riprova senza FORCE dopo una breve attesa.
      if ((error as { code?: string }).code !== "42501") throw error;
      await new Promise((r) => setTimeout(r, 1500));
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${q(name)}`);
      } catch (retry) {
        throw new Error(`eliminazione del database temporaneo ${name} fallita: restano sessioni aperte di un altro ruolo (${(retry as Error).message})`);
      }
    }
  } finally {
    await admin.end().catch(() => undefined);
  }
}

/** `CREATE DATABASE` da template0 con la collation del database principale, poi `pg_trgm`. */
export async function createImportScratch(jobId: string): Promise<ImportScratch> {
  const name = scratchDatabaseName(jobId);
  try {
    const admin = await connect(exportUrl());
    try {
      // Collation del database principale: quella dell'archivio (locale di Windows) sul server potrebbe non esistere,
      // e per il temporaneo non conta, perche' le righe finiscono comunque nel principale.
      const { rows } = await admin.query<{ datcollate: string; datctype: string }>(
        `SELECT datcollate, datctype FROM pg_database WHERE datname = current_database()`,
      );
      await admin.query(
        `CREATE DATABASE ${q(name)} TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE ${admin.escapeLiteral(rows[0].datcollate)} LC_CTYPE ${admin.escapeLiteral(rows[0].datctype)}`,
      );
    } finally {
      await admin.end().catch(() => undefined);
    }
  } catch (error) {
    console.error("[import] creazione del database temporaneo fallita:", error);
    throw new ImportError("import-unavailable", IMPORT_ERROR_MESSAGES["import-unavailable"]);
  }
  const scratch = { name, url: withDatabase(exportUrl(), name) };
  try {
    const client = await connect(scratch.url);
    try {
      await client.query("CREATE EXTENSION IF NOT EXISTS pg_trgm");
    } finally {
      await client.end().catch(() => undefined);
    }
  } catch (error) {
    await dropImportScratch(name).catch(() => undefined);
    throw error;
  }
  return scratch;
}

/**
 * Schema del temporaneo dalle SOLE nostre migration: tabella dei registri come
 * migrate.mjs, poi le migration disponibili fino a `lastMigration` (quella del
 * manifest) inclusa. Nessuna istruzione SQL dell'archivio.
 */
export async function buildScratchSchema(scratch: ImportScratch, lastMigration: string, available: string[]): Promise<void> {
  const idx = available.indexOf(lastMigration);
  if (idx < 0) throw corrupt("migration sconosciuta");
  const c = await connectScratch(scratch.url);
  try {
    await ensureMigrationsTable(c);
    await applyMissingMigrations(c, available.slice(0, idx + 1), []);
  } finally {
    await c.end().catch(() => undefined);
  }
}

/** Colonne di ogni tabella public del temporaneo. */
async function scratchColumns(c: pg.Client): Promise<Map<string, Set<string>>> {
  const { rows } = await c.query<{ t: string; col: string }>(
    `SELECT c.relname AS t, a.attname AS col FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped`,
  );
  const out = new Map<string, Set<string>>();
  for (const { t, col } of rows) {
    if (!out.has(t)) out.set(t, new Set());
    out.get(t)!.add(col);
  }
  return out;
}

/**
 * Carica i dati dell'archivio nello schema nostro. Si legge il sommario, si
 * tolgono le chiavi esterne (salvate), si spegne la RLS e per ogni voce TABLE
 * DATA si fa `COPY` con istruzione scritta da noi: la tabella e le colonne
 * devono esistere nel nostro schema alla migration dell'archivio, altrimenti e'
 * `corrupt`. I dati di CollabDoc non si importano. Poi le chiavi esterne si
 * rimettono: una violazione vuol dire che l'archivio punta a righe che non
 * contiene, ed e' `corrupt`. E' la garanzia che ogni riferimento resta dentro
 * l'archivio. Oltre `maxBytes` decompressi (default `maxExpandedBytes` della
 * dimensione del file) e' `archive-too-large`. Ogni errore toglie il temporaneo.
 */
export async function loadDumpData(scratch: ImportScratch, dumpPath: string, opts: { maxBytes?: number } = {}): Promise<void> {
  try {
    const maxBytes = opts.maxBytes ?? maxExpandedBytes((await stat(dumpPath)).size);
    const toc = await readDumpToc(dumpPath);
    const tables = tableDataEntries(toc).filter((t) => t.table !== "CollabDoc" && t.table !== "_prisma_migrations");
    const c = await connectScratch(scratch.url);
    try {
      const known = await scratchColumns(c);
      for (const t of tables) {
        const cols = known.get(t.table);
        if (!cols) throw corrupt(`tabella sconosciuta: ${t.table}`);
        for (const col of t.columns) if (!cols.has(col)) throw corrupt(`colonna sconosciuta: ${t.table}.${col}`);
      }
      const fks = (
        await c.query<{ rel: string; conname: string; def: string }>(
          `SELECT conrelid::regclass::text AS rel, conname, pg_get_constraintdef(oid) AS def
             FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
        )
      ).rows;
      for (const fk of fks) await c.query(`ALTER TABLE ${fk.rel} DROP CONSTRAINT ${q(fk.conname)}`);
      for (const name of known.keys()) {
        await c.query(`ALTER TABLE public.${q(name)} NO FORCE ROW LEVEL SECURITY`);
        await c.query(`ALTER TABLE public.${q(name)} DISABLE ROW LEVEL SECURITY`);
      }
      // Le migration seminano righe (es. l'azienda predefinita): i dati sono solo quelli dell'archivio.
      for (const name of known.keys()) {
        if (name !== "_prisma_migrations") await c.query(`TRUNCATE TABLE public.${q(name)}`);
      }
      let used = 0;
      for (const t of tables) {
        const sql = `COPY public.${q(t.table)} (${t.columns.map(q).join(", ")}) FROM STDIN`;
        const counter = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            used += chunk.length;
            cb(null, chunk);
          },
        });
        try {
          await pipeline(
            streamTableData(dumpPath, toc, t.entry, { maxBytes: Math.max(0, maxBytes - used) }),
            counter,
            c.query(copyFrom(sql)),
          );
        } catch (error) {
          if (error instanceof ImportError) throw error;
          throw corrupt(`dati di ${t.table} non validi`);
        }
      }
      for (const fk of fks) {
        try {
          await c.query(`ALTER TABLE ${fk.rel} ADD CONSTRAINT ${q(fk.conname)} ${fk.def}`);
        } catch {
          throw corrupt(`riferimenti fuori dall'archivio in ${fk.rel}`);
        }
      }
    } finally {
      await c.end().catch(() => undefined);
    }
  } catch (error) {
    await dropImportScratch(scratch.name).catch(() => undefined);
    if (error instanceof ImportError) throw error;
    throw corrupt("caricamento fallito");
  }
}

/** Schema alla migration data (default l'ultima) piu' dati dell'archivio: comodo per chi non separa le due fasi. */
export async function restoreDump(
  scratch: ImportScratch,
  dumpPath: string,
  opts: { lastMigration?: string; maxBytes?: number } = {},
): Promise<void> {
  const available = await listMigrations();
  await buildScratchSchema(scratch, opts.lastMigration ?? available[available.length - 1], available);
  await loadDumpData(scratch, dumpPath, { maxBytes: opts.maxBytes });
}

/** Porta il temporaneo alla migration corrente. Ritorna i nomi applicati. */
export async function upgradeScratch(scratch: ImportScratch, available: string[]): Promise<string[]> {
  const c = await connectScratch(scratch.url);
  try {
    const { rows } = await c.query<{ migration_name: string }>(
      `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
    );
    const applied = await applyMissingMigrations(c, available, rows.map((r) => r.migration_name));
    return applied;
  } finally {
    await c.end().catch(() => undefined);
  }
}

async function catalog(c: pg.Client) {
  const rows = async (sql: string) => new Set((await c.query<{ k: string }>(sql)).rows.map((r) => r.k));
  return {
    columns: await rows(
      `SELECT table_name || '.' || column_name || ':' || data_type || ':' || udt_name AS k
         FROM information_schema.columns WHERE table_schema = 'public'`,
    ),
    tables: await rows(`SELECT tablename AS k FROM pg_tables WHERE schemaname = 'public'`),
    // Le funzioni di un'estensione (pg_trgm) non contano.
    functions: await rows(
      `SELECT p.proname AS k FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`,
    ),
    triggers: await rows(
      `SELECT t.tgname || ' ON ' || cl.relname AS k FROM pg_trigger t JOIN pg_class cl ON cl.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND cl.relnamespace = 'public'::regnamespace`,
    ),
    views: await rows(
      `SELECT viewname AS k FROM pg_views WHERE schemaname = 'public'
       UNION ALL SELECT matviewname FROM pg_matviews WHERE schemaname = 'public'`,
    ),
    policies: await rows(`SELECT policyname || ' ON ' || tablename AS k FROM pg_policies WHERE schemaname = 'public'`),
  };
}

/**
 * Controllo di parita', non di sicurezza: lo schema e' nostro per costruzione
 * (solo le nostre migration). Dopo l'upgrade il temporaneo deve avere le stesse
 * tabelle e colonne (nome e tipo) del database principale (catalogo letto con
 * `DATABASE_URL_EXPORT`, in sola lettura); funzioni, trigger, viste e policy
 * che il principale non ha sono `corrupt`. Il temporaneo lo toglie chi chiama.
 */
export async function verifySchema(scratch: ImportScratch): Promise<void> {
  const main = await connect(exportUrl());
  const side = await connectScratch(scratch.url);
  try {
    await main.query("BEGIN READ ONLY");
    const [a, b] = [await catalog(main), await catalog(side)];
    const differs = (x: Set<string>, y: Set<string>) => [...x].some((v) => !y.has(v));
    if (differs(a.tables, b.tables) || differs(b.tables, a.tables)) throw corrupt("tabelle diverse");
    if (differs(a.columns, b.columns) || differs(b.columns, a.columns)) throw corrupt("colonne diverse");
    for (const kind of ["functions", "triggers", "views", "policies"] as const) {
      if (differs(b[kind], a[kind])) throw corrupt(`${kind} non ammessi`);
    }
  } finally {
    await main.query("ROLLBACK").catch(() => undefined);
    await main.end().catch(() => undefined);
    await side.end().catch(() => undefined);
  }
}
