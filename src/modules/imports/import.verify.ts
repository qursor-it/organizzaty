import type pg from "pg";
import { connect, q } from "@/modules/exports/export.scratch";
import { planTables } from "@/modules/exports/export.tables";
import { EXCLUDED_FROM_IMPORT, readFkColumns } from "./import.rewrite";
import type { ImportTx } from "./import.tx";
import { ImportError } from "./import.types";

/**
 * Verifica dentro la transazione di copia, ultimo passo prima del COMMIT (C3, task 7c).
 * Ogni scarto lancia `ImportError("corrupt")` con un messaggio in italiano che nomina la tabella
 * (mai i valori): la transazione si annulla e l'azienda resta vuota.
 */

const MINUTE = 60_000;
export const IMPORT_TIMEOUT_MIN_MS = 5 * MINUTE;
export const IMPORT_TIMEOUT_MAX_MS = 60 * MINUTE;
/** Budget per riga del temporaneo: 1,5 ms (lettura, riscrittura, INSERT, verifica, con margine). */
export const IMPORT_TIMEOUT_MS_PER_ROW = 1.5;

/**
 * Timeout della transazione di copia: `clamp(righe * 1,5 ms, 5 min, 60 min)`, con `righe` = somma delle
 * righe del temporaneo nelle tabelle copiate. Sotto ~200.000 righe vale il minimo di 5 minuti, oltre
 * ~2,4 milioni il massimo di 60.
 */
export function importTimeoutMs(totalRows: number): number {
  const wanted = Math.ceil(Math.max(0, totalRows) * IMPORT_TIMEOUT_MS_PER_ROW);
  return Math.min(IMPORT_TIMEOUT_MAX_MS, Math.max(IMPORT_TIMEOUT_MIN_MS, wanted));
}

/** Righe per tabella copiata nel temporaneo. */
export async function scratchTableCounts(scratchUrl: string): Promise<Record<string, number>> {
  const scratch = await connect(scratchUrl);
  try {
    const out: Record<string, number> = {};
    for (const { table } of await planTables(scratch)) {
      if (table in EXCLUDED_FROM_IMPORT) continue;
      out[table] = Number((await scratch.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.${q(table)}`)).rows[0].n);
    }
    return out;
  } finally {
    await scratch.end().catch(() => undefined);
  }
}

async function tablesWithOrg(client: pg.Client): Promise<Set<string>> {
  const { rows } = await client.query<{ t: string }>(
    `SELECT c.table_name AS t FROM information_schema.columns c
       JOIN pg_tables p ON p.tablename = c.table_name AND p.schemaname = 'public'
      WHERE c.table_schema = 'public' AND c.column_name = 'organizationId'`,
  );
  return new Set(rows.map((r) => r.t));
}

async function countOrg(client: pg.Client, table: string, organizationId: string): Promise<number> {
  const r = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.${q(table)} WHERE "organizationId" = $1`, [organizationId]);
  return Number(r.rows[0].n);
}

/** Righe dell'azienda nelle tabelle escluse (che hanno `organizationId`): da prendere prima della copia. */
export async function snapshotExcluded(tx: ImportTx, organizationId: string): Promise<Record<string, number>> {
  const withOrg = await tablesWithOrg(tx.client);
  const out: Record<string, number> = {};
  for (const table of Object.keys(EXCLUDED_FROM_IMPORT)) {
    if (withOrg.has(table)) out[table] = await countOrg(tx.client, table, organizationId);
  }
  return out;
}

const corrupt = (message: string) => new ImportError("corrupt", message);

export async function verifyImport(
  tx: ImportTx,
  opts: {
    organizationId: string;
    realUserId: string;
    scratchUrl: string;
    /** Righe inserite per tabella (ritorno della copia). */
    counts: Record<string, number>;
    /** Righe del temporaneo per tabella copiata. */
    scratchCounts: Record<string, number>;
    /** Righe scartate con un avviso (puntavano a una membership non importata). */
    dropped: Record<string, number>;
    /** Righe delle tabelle escluse prima della copia. */
    excludedBefore: Record<string, number>;
    /** Righe gia' presenti prima della copia in tabelle che nascono con l'azienda (registro, notifiche). */
    preexisting?: Record<string, number>;
  },
): Promise<void> {
  const { client } = tx;
  const { organizationId, realUserId } = opts;
  const withOrg = await tablesWithOrg(client);

  // 1) copiate: inserite e presenti = temporaneo meno le scartate
  for (const [table, src] of Object.entries(opts.scratchCounts)) {
    const expected = src - (opts.dropped[table] ?? 0);
    if ((opts.counts[table] ?? 0) !== expected) throw corrupt(`Verifica fallita: conteggio delle righe copiate diverso dall'atteso (${table})`);
    if (withOrg.has(table) && (await countOrg(client, table, organizationId)) !== expected + (opts.preexisting?.[table] ?? 0)) {
      throw corrupt(`Verifica fallita: righe mancanti o in piu' nell'azienda (${table})`);
    }
  }

  // 2) fuse: una riga ciascuna
  const merged: [string, string, unknown[]][] = [
    ["OrganizationSettings", `"organizationId" = $1`, [organizationId]],
    ["Membership", `"organizationId" = $1 AND "userId" = $2`, [organizationId, realUserId]],
    ["UserProfile", `"userId" = $1`, [realUserId]],
  ];
  for (const [table, where, params] of merged) {
    const r = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.${q(table)} WHERE ${where}`, params);
    if (Number(r.rows[0].n) !== 1) throw corrupt(`Verifica fallita: la riga fusa non e' unica (${table})`);
  }

  // 3) escluse: nessuna riga creata dall'importazione (Membership: restano solo quelle di prima)
  const withOrgNow = withOrg;
  for (const [table, before] of Object.entries(opts.excludedBefore)) {
    if (!withOrgNow.has(table)) continue;
    if ((await countOrg(client, table, organizationId)) !== before) {
      throw corrupt(`Verifica fallita: l'importazione ha creato righe in una tabella esclusa (${table})`);
    }
  }

  // 4) (tolto) il controllo "nessuna riga con un'altra azienda" cercava per id nel principale, ma gira sotto RLS
  //    e quindi non vedeva mai le righe di altre aziende. Le garanzie sono: la PK (un id gia' presente in un'altra
  //    azienda fa fallire l'INSERT) e le FK ripristinate dopo il caricamento (ogni riferimento resta nell'archivio).
  {
    // 5) ogni chiave esterna verso User punta a un utente esistente
    for (const fk of await readFkColumns(client)) {
      if (fk.references !== "User" || !(fk.table in opts.scratchCounts) || !withOrg.has(fk.table)) continue;
      const orphan = await client.query(
        `SELECT 1 FROM public.${q(fk.table)} t WHERE t."organizationId" = $1 AND t.${q(fk.column)} IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM public."User" u WHERE u."id" = t.${q(fk.column)}) LIMIT 1`,
        [organizationId],
      );
      if (orphan.rowCount) throw corrupt(`Verifica fallita: riferimento a un utente inesistente (${fk.table})`);
    }
  }
}
