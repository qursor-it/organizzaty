import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanExportFixtures, seedExportFixtures, type SeedResult } from "@/tests/integration/export-seed";
import { copyOrganizationRows, createScratchDatabase, sourceUserIds, type ScratchDatabase, withDeferredForeignKeys } from "./export.scratch";
import { planTables, type TablePlan } from "./export.tables";

/**
 * Due aziende con una riga coerente in ogni tabella. Servono i tre URL
 * (`DATABASE_URL` proprietario, `DATABASE_URL_APP` con la RLS, `DATABASE_URL_EXPORT`)
 * e `PG_BIN_DIR`: se mancano il test FALLISCE, non si salta.
 */
const env = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} mancante: il test del database temporaneo non si salta in silenzio`);
  return v;
};

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let plan: TablePlan[] = [];
let seed: SeedResult | null = null;
let appUrl = "";
let exportUrl = "";
const scratches: ScratchDatabase[] = [];

async function scratchClient(s: ScratchDatabase): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: s.url });
  await c.connect();
  return c;
}
async function scratchCount(s: ScratchDatabase, table: string, where = "true"): Promise<number> {
  const c = await scratchClient(s);
  try {
    const { rows } = await c.query(`SELECT count(*)::int AS n FROM "${table}" WHERE ${where}`);
    return rows[0].n;
  } finally {
    await c.end();
  }
}
async function sourceCount(table: string, org: string): Promise<number> {
  const { rows } = await owner.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "organizationId" = $1`, [org]);
  return rows[0].n;
}
async function newScratch(jobId: string): Promise<ScratchDatabase> {
  const s = await createScratchDatabase({ exportUrl, jobId });
  scratches.push(s);
  return s;
}
const orgTables = () => plan.filter((p) => p.kind === "organization").map((p) => p.table);

beforeAll(async () => {
  appUrl = process.env.DATABASE_URL_APP?.trim() || env("DATABASE_URL");
  exportUrl = env("DATABASE_URL_EXPORT");
  env("PG_BIN_DIR");
  await owner.connect();
  plan = await planTables(owner);
  seed = await seedExportFixtures(owner, plan);
}, 120_000);

// Pulizia sempre eseguita: nessun database hub_export_* deve restare, nemmeno dopo un test fallito.
afterAll(async () => {
  for (const s of scratches) await s.drop().catch(() => undefined);
  await cleanExportFixtures(owner, seed, [...plan].reverse());
  await owner.end();
}, 120_000);

describe("copia delle righe in un database temporaneo", () => {
  it("il temporaneo di B non ha righe di A, e i conteggi tornano tabella per tabella", async () => {
    const s = await newScratch(`b-${Date.now()}`);
    const { orgA, orgB, userA, userB, userShared } = seed!;
    const { copied, sourceTotals } = await copyOrganizationRows({ appUrl, scratch: s, organizationId: orgB, plan });

    for (const table of orgTables()) {
      expect(await scratchCount(s, table, `"organizationId" <> '${orgB}'`), table).toBe(0);
      const expected = await sourceCount(table, orgB);
      expect(expected, `${table} in origine`).toBeGreaterThan(0);
      expect(await scratchCount(s, table, `"organizationId" = '${orgB}'`), table).toBe(expected);
      expect(copied[table], table).toBe(expected);
      expect(sourceTotals[table], table).toBe(expected);
    }
    // Soft delete compresi: la riga cancellata di B e' nel temporaneo.
    expect(await scratchCount(s, "Task", `"deletedAt" IS NOT NULL`)).toBe(1);

    expect(await scratchCount(s, "Organization")).toBe(1);
    expect(await scratchCount(s, "Organization", `id = '${orgA}'`)).toBe(0);
    expect(await scratchCount(s, "User", `id = '${userA}'`)).toBe(0);
    expect(await scratchCount(s, "User", `id IN ('${userB}', '${userShared}')`)).toBe(2);
    expect(await scratchCount(s, "UserProfile", `"userId" = '${userA}'`)).toBe(0);
    expect(await scratchCount(s, "UserProfile")).toBe(2);
    // L'utente in entrambe le aziende: del suo, nel temporaneo di B, resta la sola membership di B.
    expect(await scratchCount(s, "Membership", `"userId" = '${userShared}'`)).toBe(1);
    expect(await scratchCount(s, "Membership", `"userId" = '${userShared}' AND "organizationId" = '${orgB}'`)).toBe(1);
    // _prisma_migrations e' copiata intera.
    const { rows } = await owner.query(`SELECT count(*)::int AS n FROM "_prisma_migrations"`);
    expect(await scratchCount(s, "_prisma_migrations")).toBe(rows[0].n);
  }, 120_000);

  it("lo schema del temporaneo non ha FORCE RLS ne' vincoli differibili", async () => {
    const s = await newScratch(`schema-${Date.now()}`);
    await copyOrganizationRows({ appUrl, scratch: s, organizationId: seed!.orgA, plan });
    const c = await scratchClient(s);
    try {
      const force = await c.query(`SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relforcerowsecurity`);
      expect(force.rows).toEqual([]);
      const deferrable = await c.query(`SELECT conname FROM pg_constraint WHERE contype = 'f' AND condeferrable`);
      expect(deferrable.rows).toEqual([]);
    } finally {
      await c.end();
    }
  }, 120_000);

  it("rowFilters e' il punto d'estensione della privacy: copied scende, sourceTotals no", async () => {
    const s = await newScratch(`filt-${Date.now()}`);
    const { copied, sourceTotals } = await copyOrganizationRows({
      appUrl,
      scratch: s,
      organizationId: seed!.orgB,
      plan,
      rowFilters: { Task: `"deletedAt" IS NULL` },
    });
    expect(sourceTotals.Task).toBe(2);
    expect(copied.Task).toBe(1);
  }, 120_000);

  it("sourceUserIds: membri (anche piu' di una azienda) e utenti a cui puntano le righe", async () => {
    const app = new pg.Client({ connectionString: appUrl });
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.organization_id', $1, true)", [seed!.orgB]);
      const ids = await sourceUserIds(app, seed!.orgB);
      await app.query("ROLLBACK");
      expect(ids).toContain(seed!.userB);
      expect(ids).toContain(seed!.userShared);
      expect(ids).not.toContain(seed!.userA);
    } finally {
      await app.end();
    }
  });

  it("un utente citato solo da una colonna senza FK (assegnatario di un task) e senza membership non viaggia: la riga si, l'utente no (policy su User, appare Ex membro)", async () => {
    const lonely = `zinteg-solo-${Date.now()}`;
    const { rows: tasks } = await owner.query(`SELECT "id" FROM "Task" WHERE "organizationId" = $1 AND "deletedAt" IS NULL LIMIT 1`, [seed!.orgB]);
    const taskId = tasks[0].id as string;
    await owner.query(`INSERT INTO "User" ("id", "name", "email", "updatedAt") VALUES ($1, 'Solo Assegnatario', $2, now())`, [lonely, `${lonely}@test.local`]);
    await owner.query(`INSERT INTO "UserProfile" ("id", "userId", "updatedAt") VALUES ($1, $2, now())`, [`${lonely}-profile`, lonely]);
    const before = (await owner.query(`SELECT "assignedToId" FROM "Task" WHERE "id" = $1`, [taskId])).rows[0].assignedToId;
    await owner.query(`UPDATE "Task" SET "assignedToId" = $2 WHERE "id" = $1`, [taskId, lonely]);
    try {
      const app = new pg.Client({ connectionString: appUrl });
      await app.connect();
      try {
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.organization_id', $1, true)", [seed!.orgB]);
        expect(await sourceUserIds(app, seed!.orgB)).toContain(lonely);
        await app.query("ROLLBACK");
      } finally {
        await app.end();
      }
      const s = await newScratch(`solo-${Date.now()}`);
      await copyOrganizationRows({ appUrl, scratch: s, organizationId: seed!.orgB, plan });
      // La policy di lettura su User nasconde chi non ha una membership nell'azienda: il suo dato personale
      // non entra nell'archivio, mentre la riga che lo cita (senza FK) resta e mostrera' "Ex membro".
      // Il filtro per membership vale anche senza il ruolo app (nessuna RLS): l'utente non si copia in nessuna delle due modalita'.
      expect(await scratchCount(s, "User", `"id" = '${lonely}'`)).toBe(0);
      expect(await scratchCount(s, "UserProfile", `"userId" = '${lonely}'`)).toBe(0);
      expect(await scratchCount(s, "Task", `"id" = '${taskId}' AND "assignedToId" = '${lonely}'`)).toBe(1);
    } finally {
      await owner.query(`UPDATE "Task" SET "assignedToId" = $2 WHERE "id" = $1`, [taskId, before]);
      await owner.query(`DELETE FROM "UserProfile" WHERE "userId" = $1`, [lonely]);
      await owner.query(`DELETE FROM "User" WHERE "id" = $1`, [lonely]);
    }
  }, 120_000);

  it("la valutazione di un colloquio fatta da un ex membro viaggia con la sua riga; l'utente no (appare Ex membro)", async () => {
    const exMember = `zinteg-exrater-${Date.now()}`;
    const interviewId = `${seed!.prefix}-Interview-b`;
    const ratingId = `${seed!.prefix}-InterviewRating-ex`;
    await owner.query(`INSERT INTO "User" ("id", "name", "email", "updatedAt") VALUES ($1, 'Ex Valutatore', $2, now())`, [exMember, `${exMember}@test.local`]);
    await owner.query(
      `INSERT INTO "InterviewRating" ("id", "organizationId", "interviewId", "userId", "score", "updatedAt") VALUES ($1, $2, $3, $4, 4, now())`,
      [ratingId, seed!.orgB, interviewId, exMember],
    );
    try {
      const s = await newScratch(`exrater-${Date.now()}`);
      await copyOrganizationRows({ appUrl, scratch: s, organizationId: seed!.orgB, plan });
      expect(await scratchCount(s, "InterviewRating", `"id" = '${ratingId}' AND "userId" = '${exMember}'`)).toBe(1);
      expect(await scratchCount(s, "User", `"id" = '${exMember}'`)).toBe(0);
    } finally {
      await owner.query(`DELETE FROM "InterviewRating" WHERE "id" = $1`, [ratingId]);
      await owner.query(`DELETE FROM "User" WHERE "id" = $1`, [exMember]);
    }
  }, 120_000);

  it("le FK auto-referenziali non rompono la copia: differite e poi di nuovo NOT DEFERRABLE", async () => {
    const s = await newScratch(`selfref-${Date.now()}`);
    const c = await scratchClient(s);
    try {
      await c.query(`CREATE TABLE "ZzCartella" (id text PRIMARY KEY, "parentId" text REFERENCES "ZzCartella"(id))`);
      // Senza differimento il figlio prima del padre fallisce.
      await expect(c.query(`INSERT INTO "ZzCartella" VALUES ('figlio', 'padre')`)).rejects.toThrow(/foreign key/);
      await withDeferredForeignKeys(c, async () => {
        await c.query(`INSERT INTO "ZzCartella" VALUES ('figlio', 'padre')`);
        await c.query(`INSERT INTO "ZzCartella" VALUES ('padre', NULL)`);
      });
      expect((await c.query(`SELECT count(*)::int AS n FROM "ZzCartella"`)).rows[0].n).toBe(2);
      // Una FK che resta rotta al commit fa fallire la copia, e non lascia vincoli differibili.
      await expect(
        withDeferredForeignKeys(c, async () => {
          await c.query(`INSERT INTO "ZzCartella" VALUES ('orfano', 'inesistente')`);
        }),
      ).rejects.toThrow(/foreign key/);
      const d = await c.query(`SELECT conname FROM pg_constraint WHERE contype = 'f' AND condeferrable`);
      expect(d.rows).toEqual([]);
    } finally {
      await c.end();
    }
  }, 120_000);

  it("drop() toglie il database anche con connessioni aperte", async () => {
    const s = await createScratchDatabase({ exportUrl, jobId: `drop-${Date.now()}` });
    const open = await scratchClient(s);
    open.on("error", () => undefined);
    await s.drop();
    const admin = new pg.Client({ connectionString: exportUrl });
    await admin.connect();
    try {
      const { rows } = await admin.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [s.name]);
      expect(rows).toEqual([]);
    } finally {
      await admin.end();
      await open.end().catch(() => undefined);
    }
  }, 120_000);
});
