import type pg from "pg";
import { connect, q } from "@/modules/exports/export.scratch";
import { TABLE_CLASSES } from "@/modules/exports/export.tables";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { validateArchiveManifest, type ReadArchiveManifest } from "@/modules/exports/export.manifest";
import { classifyArchiveMigration } from "./import.migrations";
import { IMPORT_ERROR_MESSAGES } from "./import.schema";
import { ImportError, type ImportErrorCode } from "./import.types";

function fail(code: ImportErrorCode): never {
  throw new ImportError(code, IMPORT_ERROR_MESSAGES[code]);
}

/**
 * Controlla manifest e versione di un archivio non fidato contro il cloud.
 * Lancia `ImportError`; il testo e' quello utente di `IMPORT_ERROR_MESSAGES`.
 */
export function checkManifest(
  manifest: unknown,
  cloud: { migrations: string[] },
): ReadArchiveManifest {
  const result = validateArchiveManifest(manifest);
  if (!result.ok) {
    const raw = typeof manifest === "object" && manifest !== null && !Array.isArray(manifest) ? (manifest as Record<string, unknown>) : null;
    if (raw && "format" in raw && raw.format !== 1) fail("format-unsupported");
    if (raw && "edition" in raw && raw.edition !== "local-offline" && raw.edition !== "team") fail("edition-unsupported");
    fail("not-an-archive");
  }
  const m = result.manifest;
  const verdict = classifyArchiveMigration(m.lastMigration, cloud.migrations);
  if (verdict === "older-than-multi-org") fail("older-than-multi-org");
  // Un nome di migration sconosciuto si tratta come archivio di una versione piu' nuova.
  if (verdict === "newer-than-cloud" || verdict === "unknown") fail("newer-version");
  return m;
}

const BATCH = 1000;

/** Righe di ogni tabella pubblica del temporaneo, tranne la storia delle migration. */
export async function countTables(scratchUrl: string): Promise<Record<string, number>> {
  const c = await connect(scratchUrl);
  try {
    const { rows } = await c.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`,
    );
    const counts: Record<string, number> = {};
    for (const { tablename } of rows) {
      const r = await c.query<{ n: string }>(`SELECT count(*) AS n FROM public.${q(tablename)}`);
      counts[tablename] = Number(r.rows[0].n);
    }
    return counts;
  } finally {
    await c.end().catch(() => undefined);
  }
}

/** Byte dei file dell'archivio: allegati non cancellati piu' PDF dei preventivi (come attachment.repository.ts). */
export async function storageBytesOf(scratchUrl: string): Promise<number> {
  const c = await connect(scratchUrl);
  try {
    const a = await c.query<{ n: string }>(`SELECT COALESCE(sum("fileSize"), 0) AS n FROM public."Attachment" WHERE "deletedAt" IS NULL`);
    const p = await c.query<{ n: string }>(`SELECT COALESCE(sum("fileSize"), 0) AS n FROM public."QuotePdf"`);
    return Number(a.rows[0].n) + Number(p.rows[0].n);
  } finally {
    await c.end().catch(() => undefined);
  }
}

function formatSize(bytes: number): string {
  const gb = 1024 ** 3;
  if (bytes >= gb) return `${(bytes / gb).toFixed(1).replace(".", ",")} GB`;
  return `${(bytes / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;
}

/** Rifiuta un archivio i cui file non entrano nello spazio previsto dalla fascia (null = senza limite). */
export async function assertFitsTier(bytes: number, organizationId: string): Promise<void> {
  const { limits } = await getEntitlements(organizationId);
  if (limits.storageBytes !== null && bytes > limits.storageBytes) {
    throw new ImportError(
      "archive-exceeds-tier",
      `I file dell'archivio occupano ${formatSize(bytes)}, ma il piano dell'azienda ne prevede al massimo ${formatSize(limits.storageBytes)}.`,
    );
  }
}

export type ExistingIdsReport = { checked: string[]; skippedWithoutId: string[] };

/**
 * Pre-controllo: nessun id che l'importazione copiera' deve gia' esistere nel database principale
 * (letto come hub_platform, senza RLS). Si ferma alla prima tabella con un riscontro e la nomina,
 * mai gli id. Restano fuori l'owner dell'archivio e gli id fissi del desktop.
 */
export async function findExistingIds(scratchUrl: string, opts: { ownerId?: string | null } = {}): Promise<ExistingIdsReport> {
  // Senza ruolo di piattaforma (RLS spenta) si usa DATABASE_URL, come fa l'app.
  const mainUrl = process.env.DATABASE_URL_PLATFORM?.trim() || process.env.DATABASE_URL?.trim();
  if (!mainUrl) throw new Error("DATABASE_URL non impostata");
  const owner = opts.ownerId ?? null;
  const fixed = [
    "local-owner", "default-organization",
    ...(owner ? [owner, `${owner}-profile`, `${owner}-membership`] : []),
  ];
  const scratch = await connect(scratchUrl);
  const main = await connect(mainUrl);
  const report: ExistingIdsReport = { checked: [], skippedWithoutId: [] };
  try {
    const { rows: tables } = await scratch.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );
    const { rows: withId } = await scratch.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'id'`,
    );
    const hasId = new Set(withId.map((r) => r.table_name));
    for (const { tablename } of tables) {
      const cls = TABLE_CLASSES[tablename];
      // User: gli utenti non-owner ricevono id nuovi e l'owner corrisponde all'utente reale (Task 7a), niente da controllare.
      if (!cls || cls.kind === "excluded" || tablename === "User") continue;
      if (!hasId.has(tablename)) {
        report.skippedWithoutId.push(tablename);
        continue;
      }
      let last = null as string | null;
      for (;;) {
        const page: pg.QueryResult<{ id: string }> = await scratch.query<{ id: string }>(
          `SELECT id FROM public.${q(tablename)} WHERE id <> ALL($1::text[]) AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT ${BATCH}`,
          [fixed, last],
        );
        const rows = page.rows;
        if (rows.length === 0) break;
        const ids = rows.map((r) => r.id);
        const hit = await main.query(`SELECT 1 FROM public.${q(tablename)} WHERE id = ANY($1::text[]) LIMIT 1`, [ids]);
        if (hit.rowCount) {
          throw new ImportError("ids-already-present", `${IMPORT_ERROR_MESSAGES["ids-already-present"]} (tabella ${tablename})`);
        }
        last = ids[ids.length - 1];
        if (rows.length < BATCH) break;
      }
      report.checked.push(tablename);
    }
    return report;
  } finally {
    await scratch.end().catch(() => undefined);
    await main.end().catch(() => undefined);
  }
}
