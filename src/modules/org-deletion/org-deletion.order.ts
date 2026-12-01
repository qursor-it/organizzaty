import type { Client } from "pg";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { foreignKeys, TABLE_CLASSES } from "@/modules/exports/export.tables";

/**
 * Tabelle che il motore di cancellazione toglie per ultime, nella transazione finale
 * (le altre fasi non devono romperne le chiavi esterne).
 */
export const FINAL_TABLES: readonly string[] = ["Membership", "UserModuleAccess", "OrganizationSettings", "Subscription"];

export type DeletionOrder = {
  /** Figli prima dei padri. */
  tables: string[];
  finalTables: string[];
  /** Chiavi auto-referenziali: il motore azzera la colonna prima di cancellare la tabella. */
  selfReferences: { table: string; column: string }[];
};

/**
 * L'ordine in cui il motore cancella le righe di un'azienda, ricavato dal catalogo: le tabelle di
 * `ORGANIZATION_MODELS` e quelle con `organizationId` non classificate in `TABLE_CLASSES` (le classificate
 * `excluded`, come il registro delle cancellazioni, restano fuori), meno le finali; figli prima dei padri
 * (Kahn al contrario rispetto a `planTables`, alfabetico per un ordine stabile). Fallisce chiuso: lancia se
 * una tabella dell'ordine non esiste; se una finale e' padre di una tabella dell'ordine o figlia di una
 * tabella dell'ordine; se una tabella senza `organizationId` e' figlia di una tabella d'azienda o di una
 * finale (le sue righe resterebbero senza padre o bloccherebbero la transazione finale); se c'e' un ciclo
 * tra tabelle diverse; se una chiave auto-referenziale ha piu' di una colonna (il motore azzera una colonna
 * sola, e una chiave composta con `organizationId` non si azzera senza perdere l'azienda).
 */
export async function deletionOrder(client: Client): Promise<DeletionOrder> {
  const { rows: cols } = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'organizationId'`,
  );
  const existing = new Set(
    (await client.query<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).rows.map(
      (r) => r.tablename,
    ),
  );
  for (const m of ORGANIZATION_MODELS) {
    if (!existing.has(m)) throw new Error(`Tabella ${m}: e' in ORGANIZATION_MODELS ma non esiste in public`);
  }
  const final = new Set(FINAL_TABLES);
  const orgTables = new Set([...ORGANIZATION_MODELS, ...cols.map((c) => c.table_name).filter((t) => !(t in TABLE_CLASSES))]);
  const inOrder = new Set([...orgTables].filter((t) => !final.has(t)));

  const fks = await foreignKeys(client);
  const children = new Map<string, Set<string>>([...inOrder].map((t) => [t, new Set<string>()]));
  for (const { child, parent } of fks) {
    if (child === parent) continue;
    if (final.has(parent) && inOrder.has(child)) {
      throw new Error(`Tabella ${child}: ha una chiave esterna verso ${parent}, che si cancella nella transazione finale`);
    }
    if (final.has(child) && inOrder.has(parent)) {
      throw new Error(`Tabella ${child}: e' finale ma ha una chiave esterna verso ${parent}, che la fase delle righe cancellerebbe prima`);
    }
    if (final.has(parent) && !orgTables.has(child)) {
      throw new Error(`Tabella ${child}: ha una chiave esterna verso ${parent}, che si cancella nella transazione finale, ma non ha organizationId`);
    }
    if (inOrder.has(parent) && !orgTables.has(child)) {
      throw new Error(`Tabella ${child}: ha una chiave esterna verso ${parent} ma non ha organizationId, le sue righe resterebbero senza padre`);
    }
    if (inOrder.has(parent) && inOrder.has(child)) children.get(parent)!.add(child);
  }

  const ordered: string[] = [];
  const done = new Set<string>();
  let remaining = [...inOrder].sort((a, b) => a.localeCompare(b));
  while (remaining.length > 0) {
    const ready = remaining.filter((t) => [...children.get(t)!].every((c) => done.has(c)));
    if (ready.length === 0) throw new Error(`Ciclo di chiavi esterne tra le tabelle: ${remaining.join(", ")}`);
    for (const t of ready) {
      ordered.push(t);
      done.add(t);
    }
    remaining = remaining.filter((t) => !done.has(t));
  }

  const { rows: self } = await client.query<{ table: string; column: string; ncols: number }>(
    `SELECT cl.relname AS "table", a.attname AS "column", cardinality(c.conkey)::int AS ncols
       FROM pg_constraint c
       JOIN pg_class cl ON cl.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       JOIN LATERAL unnest(c.conkey) AS k(attnum) ON true
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      WHERE c.contype = 'f' AND c.conrelid = c.confrelid AND n.nspname = 'public'
      ORDER BY cl.relname, a.attname`,
  );
  const composite = self.find((r) => inOrder.has(r.table) && r.ncols > 1);
  if (composite) {
    throw new Error(`Tabella ${composite.table}: chiave auto-referenziale su piu' colonne, il motore non sa azzerarla`);
  }
  return {
    tables: ordered,
    finalTables: [...FINAL_TABLES],
    selfReferences: self.filter((r) => inOrder.has(r.table)).map(({ table, column }) => ({ table, column })),
  };
}
