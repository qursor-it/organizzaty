import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import type { AuthUser } from "@/lib/permissions";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { createImportHarness } from "@/tests/helpers/import-harness";
import { runImportJob, type ImportPhase } from "@/modules/imports/import.job";
import { getLatestImport, presignImportPart } from "@/modules/imports/import.service";

/**
 * Isolamento tra aziende nell'importazione (C3, task 11b): l'import di A non tocca righe, file e job di B,
 * B scrive normalmente mentre A e' bloccata, e il job di A non si vede da B. I casi che hanno senso solo
 * con la RLS vera (hub_app) si saltano senza DATABASE_URL_APP, come nella suite di isolamento di A2
 * (organization-isolation.integration.test.ts). Richiede i quattro DATABASE_URL* e PG_BIN_DIR.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
let storageRef: LocalFileStorageProvider;
vi.mock("@/lib/storage", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/storage")>();
  return { ...original, createStorageProvider: () => storageRef };
});

const hasRoles = Boolean(process.env.DATABASE_URL_APP?.trim());
const h = createImportHarness("ziso");
const { owner } = h;
const app = new pg.Client({ connectionString: process.env.DATABASE_URL_APP });
let good: Awaited<ReturnType<typeof buildDesktopArchive>>;
let previousEnabled: boolean | null | undefined;

const ownerOf = (id: string): AuthUser => ({ id, role: "owner", isActive: true, via: "ui" }) as AuthUser;
const createClient = (org: string, name: string) => withOrganization(org, () => prisma.client.create({ data: { name } as never }));

async function asOrg(org: string, sql: string, params: unknown[] = []) {
  await app.query("BEGIN");
  try {
    await app.query(`SELECT set_config('app.organization_id', $1, true)`, [org]);
    return await app.query(sql, params);
  } finally {
    await app.query("ROLLBACK");
  }
}

/** B con qualche riga di dominio, un file sotto org/<B>/files e un job `failed` suo. */
async function seedB(b: string) {
  for (const n of ["uno", "due", "tre"]) await createClient(b, `B ${n}`);
  const key = `org/${b}/files/dato.bin`;
  await mkdir(path.dirname(path.join(h.storeRoot, key)), { recursive: true });
  await writeFile(path.join(h.storeRoot, key), Buffer.from("contenuto di B"));
  const jobId = `ziso-jobb-${h.suffix}-${h.nextSeq()}`;
  await owner.query(
    `INSERT INTO "ImportJob" (id, "organizationId", "requestedById", status, error, "finishedAt") VALUES ($1, $2, $3, 'failed', 'corrupt', now())`,
    [jobId, b, h.userId],
  );
  return jobId;
}

/** Conteggi per tabella con organizationId, hash dei file e riga dell'ImportJob di B. */
async function snapshot(b: string, jobId: string) {
  const tables = (
    await owner.query<{ t: string }>(
      `SELECT DISTINCT c.table_name AS t FROM information_schema.columns c
         JOIN pg_tables p ON p.tablename = c.table_name AND p.schemaname = 'public'
        WHERE c.table_schema = 'public' AND c.column_name = 'organizationId' ORDER BY 1`,
    )
  ).rows.map((r) => r.t);
  const counts: Record<string, number> = {};
  for (const t of tables) counts[t] = (await owner.query(`SELECT count(*)::int AS n FROM public."${t}" WHERE "organizationId" = $1`, [b])).rows[0].n;
  const hashes: Record<string, string> = {};
  for (const k of await h.keysUnder(b)) hashes[k] = createHash("sha256").update(await readFile(path.join(h.storeRoot, k))).digest("hex");
  return { counts, hashes, job: await h.jobRow(jobId) };
}

beforeAll(async () => {
  await h.setup();
  storageRef = h.storage;
  good = await buildDesktopArchive({ outPath: path.join(h.base, "good.zip") });
  if (hasRoles) await app.connect();
  const row = await owner.query(`SELECT "importEnabled" FROM "PlatformSettings" WHERE id = 'platform'`);
  previousEnabled = row.rows[0]?.importEnabled ?? null;
  if (previousEnabled === null) await owner.query(`INSERT INTO "PlatformSettings" (id, "updatedAt") VALUES ('platform', now())`);
  await owner.query(`UPDATE "PlatformSettings" SET "importEnabled" = true WHERE id = 'platform'`);
}, 240_000);

afterAll(async () => {
  if (typeof previousEnabled === "boolean") await owner.query(`UPDATE "PlatformSettings" SET "importEnabled" = $1 WHERE id = 'platform'`, [previousEnabled]);
  else if (previousEnabled === null) await owner.query(`DELETE FROM "PlatformSettings" WHERE id = 'platform'`);
  if (hasRoles) await app.end();
  await h.teardown();
}, 120_000);

afterEach(() => h.purge());

describe("isolamento tra aziende nell'importazione", () => {
  it("l'import di A lascia identici righe, file e ImportJob di B", async () => {
    const a = await h.newOrg();
    const b = await h.newOrg();
    const jobB = await seedB(b);
    const before = await snapshot(b, jobB);
    expect(Object.values(before.counts).some((n) => n > 0)).toBe(true);
    const { id } = await h.newJob(a, good.zipPath);
    await runImportJob(id, { storage: h.storage });
    expect((await h.jobRow(id)).status).toBe("done");
    expect(await snapshot(b, jobB)).toEqual(before);
  }, 360_000);

  it("l'owner di B non raggiunge il job di A: 404 su presign, getLatestImport vede solo il suo", async () => {
    const a = await h.newOrg();
    const b = await h.newOrg();
    const jobB = await seedB(b);
    const { id } = await h.newJob(a, good.zipPath);
    await expect(withOrganization(b, () => presignImportPart(ownerOf(h.userId), id, 1))).rejects.toMatchObject({ httpStatus: 404 });
    const latest = await withOrganization(b, () => getLatestImport(ownerOf(h.userId)));
    expect(latest?.id).toBe(jobB);
  });

  it.skipIf(!hasRoles)("hub_app con il contesto di B non legge il job di A", async () => {
    const a = await h.newOrg();
    const b = await h.newOrg();
    const { id } = await h.newJob(a, good.zipPath);
    expect((await asOrg(b, `SELECT 1 FROM "ImportJob" WHERE id = $1`, [id])).rowCount).toBe(0);
    expect((await asOrg(a, `SELECT 1 FROM "ImportJob" WHERE id = $1`, [id])).rowCount).toBe(1);
  });

  it("durante l'import di A la scrittura di dominio in B passa e quella in A e' rifiutata", async () => {
    const a = await h.newOrg();
    const b = await h.newOrg();
    const { id } = await h.newJob(a, good.zipPath);
    const seen: { phase: ImportPhase; b?: unknown; a?: unknown }[] = [];
    await runImportJob(id, {
      storage: h.storage,
      onPhase: async (phase) => {
        if (phase !== "copia") return;
        const outB = await createClient(b, "durante").then((r) => r.id, (e) => e);
        const outA = await createClient(a, "bloccato").then(() => "scritto", (e) => e);
        seen.push({ phase, b: outB, a: outA });
      },
    });
    expect(seen).toHaveLength(1);
    expect(typeof seen[0].b).toBe("string");
    expect(seen[0].a).toMatchObject({ code: "ORGANIZATION_IMPORTING" });
    expect((await h.jobRow(id)).status).toBe("done");
  }, 360_000);

  it.skipIf(!hasRoles)("hub_app con il contesto di B non inserisce righe con l'organizationId di A", async () => {
    const a = await h.newOrg();
    const b = await h.newOrg();
    await expect(
      asOrg(b, `INSERT INTO "ImportJob" (id, "organizationId", "requestedById") VALUES ($1, $2, $3)`, [`ziso-x-${h.suffix}`, a, h.userId]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asOrg(b, `INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ($1, $2, 'intruso', now())`, [`ziso-c-${h.suffix}`, a]),
    ).rejects.toThrow(/row-level security/);
  });
});
