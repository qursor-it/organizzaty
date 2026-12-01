import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { dumpScratch } from "./export.dump";
import { createScratchDatabase, type ScratchDatabase } from "./export.scratch";

/**
 * Il ramo che ferma l'export: un utente (o un profilo) senza membership nell'azienda dell'archivio
 * sparirebbe dal `pg_dump` con la RLS, quindi `dumpScratch` si ferma e lo nomina.
 */
const env = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} mancante: il test del dump non si salta in silenzio`);
  return v;
};

let scratch: ScratchDatabase | null = null;
let tmp = "";

afterEach(async () => {
  await scratch?.drop();
  scratch = null;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = "";
});

describe("dumpScratch: utenti senza membership nell'archivio", () => {
  it("si ferma e nomina User e UserProfile", async () => {
    env("PG_BIN_DIR");
    scratch = await createScratchDatabase({ exportUrl: env("DATABASE_URL_EXPORT"), jobId: `strangers-${Date.now()}` });
    tmp = mkdtempSync(join(tmpdir(), "qb-strangers-"));
    const c = new pg.Client({ connectionString: scratch.url });
    await c.connect();
    try {
      await c.query(`INSERT INTO "User" ("id", "name", "email", "updatedAt") VALUES ('zstranger', 'Straniero', 'zstranger@test.local', now())`);
      await c.query(`INSERT INTO "UserProfile" ("id", "userId", "updatedAt") VALUES ('zstranger-profile', 'zstranger', now())`);
    } finally {
      await c.end();
    }
    await expect(dumpScratch(scratch, join(tmp, "dump.backup"))).rejects.toThrow(/User \(1\), UserProfile \(1\)/);
  }, 120_000);
});
