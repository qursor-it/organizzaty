import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TABLE_CLASSES } from "./export.tables";
import { NOT_USER_REFERENCE_COLUMNS, USER_REFERENCE_COLUMNS } from "./export.user-refs";

/**
 * Guardia di completezza di `sourceUserIds`: ogni colonna `*Id`, `*ById`, `*By` senza chiave esterna
 * di una tabella d'azienda dell'archivio e' classificata (utente o no, col motivo). Una colonna nuova
 * non classificata fa fallire la CI, come `assertSecretsClassified`.
 */
const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });

beforeAll(async () => {
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
});

async function columnsWithoutForeignKey(): Promise<string[]> {
  const { rows } = await owner.query<{ key: string }>(
    `SELECT cl.relname || '.' || a.attname AS key
       FROM pg_attribute a
       JOIN pg_class cl ON cl.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
        AND a.attname ~ '(Id|Ids|By)$' AND a.attname <> 'organizationId'
        AND EXISTS (SELECT 1 FROM pg_attribute o WHERE o.attrelid = cl.oid AND o.attname = 'organizationId' AND NOT o.attisdropped)
        AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = cl.oid AND c.contype = 'f' AND a.attnum = ANY (c.conkey))
      ORDER BY 1`,
  );
  return rows.map((r) => r.key).filter((k) => TABLE_CLASSES[k.split(".")[0]!]?.kind === "organization");
}

describe("USER_REFERENCE_COLUMNS", () => {
  it("ogni colonna *Id senza FK di una tabella d'azienda e' classificata (utente o non utente)", async () => {
    const known = new Set([...USER_REFERENCE_COLUMNS, ...Object.keys(NOT_USER_REFERENCE_COLUMNS)]);
    const missing = (await columnsWithoutForeignKey()).filter((k) => !known.has(k));
    expect(
      missing,
      `Colonne senza FK non classificate: ${missing.join(", ")}. Mettile in USER_REFERENCE_COLUMNS (se puntano a un utente) o in NOT_USER_REFERENCE_COLUMNS (con il motivo) in export.user-refs.ts.`,
    ).toEqual([]);
  });

  it("gli elenchi non hanno voci orfane ne' doppie", async () => {
    const live = new Set(await columnsWithoutForeignKey());
    const orphans = [...USER_REFERENCE_COLUMNS, ...Object.keys(NOT_USER_REFERENCE_COLUMNS)].filter((k) => !live.has(k));
    expect(orphans, `voci che non corrispondono a nessuna colonna senza FK: ${orphans.join(", ")}`).toEqual([]);
    const both = USER_REFERENCE_COLUMNS.filter((k) => k in NOT_USER_REFERENCE_COLUMNS);
    expect(both).toEqual([]);
    expect(new Set(USER_REFERENCE_COLUMNS).size).toBe(USER_REFERENCE_COLUMNS.length);
  });

  it("gli entityId polimorfi sono tutti noti: una colonna nuova richiede una decisione (C2/C3)", async () => {
    // Tutte restano non-utente finche' `sourceUserIds` non sa leggere la condizione su entityType.
    const polymorphic = (await columnsWithoutForeignKey()).filter((k) => k.endsWith(".entityId")).sort();
    expect(polymorphic).toEqual([
      "Attachment.entityId",
      "AuditLog.entityId",
      "Comment.entityId",
      "Notification.entityId",
      "TagAssignment.entityId",
      "TimelineEvent.entityId",
    ]);
    for (const key of polymorphic) {
      expect(NOT_USER_REFERENCE_COLUMNS[key], key).toContain("polimorfo");
      expect(USER_REFERENCE_COLUMNS).not.toContain(key);
    }
  });
});
