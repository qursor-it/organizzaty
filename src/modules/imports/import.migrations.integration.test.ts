import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { applyMissingMigrations, listMigrations } from "./import.migrations";

const url = process.env.DATABASE_URL_EXPORT;
const suffix = `${Date.now()}`;
const names = [`hub_import_test_a_${suffix}`, `hub_import_test_b_${suffix}`, `hub_import_test_c_${suffix}`];

function dbUrl(name: string): string {
  return Object.assign(new URL(url!), { pathname: `/${name}` }).href;
}

// Parita' di schema: colonne + indici + nomi dei vincoli (un pg_dump completo e' troppo lento).
async function schemaSummary(connectionString: string): Promise<string[]> {
  const c = new pg.Client({ connectionString });
  await c.connect();
  try {
    const cols = await c.query(
      `SELECT 'col ' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') AS s
       FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'`,
    );
    const idx = await c.query(`SELECT 'idx ' || indexdef AS s FROM pg_indexes WHERE schemaname = 'public'`);
    const con = await c.query(
      `SELECT 'con ' || conrelid::regclass || ' ' || conname AS s FROM pg_constraint WHERE connamespace = 'public'::regnamespace`,
    );
    return [...cols.rows, ...idx.rows, ...con.rows].map((r) => r.s as string).sort();
  } finally {
    await c.end();
  }
}

async function create(name: string): Promise<pg.Client> {
  const admin = new pg.Client({ connectionString: dbUrl("postgres") });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const c = new pg.Client({ connectionString: dbUrl(name) });
  await c.connect();
  await c.query(`CREATE TABLE "_prisma_migrations" (
    "id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ,
    "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
  return c;
}

describe.skipIf(!url || !process.env.DATABASE_URL)("applyMissingMigrations", () => {
  afterAll(async () => {
    const admin = new pg.Client({ connectionString: dbUrl("postgres") });
    await admin.connect();
    for (const n of names) await admin.query(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`);
    await admin.end();
  });

  it("da meta' storia porta allo stesso schema di un'applicazione completa", async () => {
    const available = await listMigrations();
    const half = available.slice(0, Math.floor(available.length / 2));

    const full = await create(names[0]);
    expect(await applyMissingMigrations(full, available, [])).toEqual(available);
    await full.end();

    const partial = await create(names[1]);
    await applyMissingMigrations(partial, half, []);
    const rest = await applyMissingMigrations(partial, available, half);
    expect(rest).toEqual(available.slice(half.length));
    const rows = await partial.query(`SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`);
    expect(rows.rows[0].n).toBe(available.length);
    await partial.end();

    // Riferimento: il database hub, costruito da prisma migrate deploy (letto sola lettura).
    const reference = await schemaSummary(process.env.DATABASE_URL!);
    expect(await schemaSummary(dbUrl(names[1]))).toEqual(await schemaSummary(dbUrl(names[0])));
    expect(await schemaSummary(dbUrl(names[0]))).toEqual(reference);
  }, 240_000);

  it("una migration che fallisce resta senza finished_at e rilancia", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mig-fail-"));
    await mkdir(join(dir, "20260101000000_bad"));
    await writeFile(join(dir, "20260101000000_bad", "migration.sql"), "SELECT * FROM tabella_inesistente;");
    const c = await create(names[2]);
    await expect(applyMissingMigrations(c, ["20260101000000_bad"], [], dir)).rejects.toThrow(/20260101000000_bad/);
    const r = await c.query(`SELECT finished_at, logs FROM "_prisma_migrations"`);
    expect(r.rows[0].finished_at).toBeNull();
    expect(r.rows[0].logs).toContain("tabella_inesistente");
    await c.end();
  });
});
