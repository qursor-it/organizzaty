import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { textColumns } from "@/modules/exports/export.rewrite";
import { buildRewritePlan, importedTables, JSON_ID_COLUMNS, KEPT_ID_COLUMNS, readFkColumns } from "./import.rewrite";

/** Ogni colonna id/JSON/token delle tabelle copiate e' nel piano o classificata come "non un id da riscrivere". */
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
beforeAll(async () => {
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

describe("piano di riscrittura", () => {
  it("copre ogni colonna id, JSON e token delle tabelle importate", async () => {
    const plan = buildRewritePlan(await readFkColumns(db));
    const tables = new Set(importedTables());
    const { rows } = await db.query<{ t: string; c: string }>(
      `SELECT cl.relname t, a.attname c FROM pg_attribute a JOIN pg_class cl ON cl.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = cl.relnamespace
        WHERE n.nspname = 'public' AND cl.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped`,
    );
    const fkAll = await db.query<{ t: string; c: string }>(
      `SELECT cl.relname t, a.attname c FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
        WHERE k.contype = 'f'`,
    );
    const anyFk = new Set(fkAll.rows.map((r) => `${r.t}.${r.c}`));
    const json = new Set(
      (await textColumns(db)).filter((c) => c.shape === "json" || c.shape === "jsonb").map((c) => `${c.table}.${c.column}`),
    );
    const missing: string[] = [];
    for (const { t, c } of rows) {
      if (!tables.has(t)) continue;
      const key = `${t}.${c}`;
      const p = plan[t];
      const covered =
        p.orgColumns.includes(c) ||
        p.userColumns.includes(c) ||
        p.userArrayColumns.includes(c) ||
        p.jsonPaths.includes(c) ||
        p.tokenColumns.includes(c) ||
        p.storageKeyColumns.includes(c) ||
        p.polymorphic.some((x) => x.idColumn === c);
      const isIdLike = /(Id|Ids|By)$/.test(c) || /token/i.test(c) || json.has(key);
      if (isIdLike && !covered && !(key in KEPT_ID_COLUMNS) && !anyFk.has(key)) missing.push(key);
    }
    expect(missing, `Colonne non classificate per l'importazione: ${missing.join(", ")}`).toEqual([]);
    expect(JSON_ID_COLUMNS.filter((k) => !json.has(k))).toEqual([]);
    expect([...json].filter((k) => tables.has(k.split(".")[0]) && !JSON_ID_COLUMNS.includes(k))).toEqual([]);
  });
});
