import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { assertOrganizationEmpty } from "./import.empty";
import { cleanupImports, runImportJob } from "./import.job";

/** Richiede DATABASE_URL, DATABASE_URL_APP, DATABASE_URL_PLATFORM, DATABASE_URL_EXPORT e PG_BIN_DIR. */
const ORG = "zinteg-job-org";
const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let base = "";
let storeRoot = "";
let storage: LocalFileStorageProvider;
let good: Awaited<ReturnType<typeof buildDesktopArchive>>;
let corruptZip = "";
let seq = 0;

async function newJob(zip: string): Promise<string> {
  const id = `zinteg-job-${Date.now()}-${seq++}`;
  const key = `org/${ORG}/imports/${id}.zip`;
  await mkdir(path.dirname(path.join(storeRoot, key)), { recursive: true });
  await copyFile(zip, path.join(storeRoot, key));
  const size = (await stat(path.join(storeRoot, key))).size;
  await owner.query(
    `INSERT INTO "ImportJob" (id, "organizationId", "requestedById", status, "archiveKey", "archiveSize") VALUES ($1, $2, 'zinteg-job-user', 'queued', $3, $4)`,
    [id, ORG, key, size],
  );
  return id;
}

const jobRow = async (id: string) => (await owner.query(`SELECT * FROM "ImportJob" WHERE id = $1`, [id])).rows[0];
async function importDatabases(): Promise<string[]> {
  return (await owner.query(`SELECT datname FROM pg_database WHERE datname LIKE 'hub\\_import\\_%'`)).rows.map((r) => r.datname);
}
async function setTierOverride(value: number) {
  await owner.query(`UPDATE "Subscription" SET "storageLimitBytesOverride" = $1 WHERE "organizationId" = $2`, [value, ORG]);
  invalidateEntitlements(ORG);
}
const expectEmpty = () => withOrganization(ORG, () => assertOrganizationEmpty(prisma, ORG, storage));

beforeAll(async () => {
  base = await mkdtemp(path.join(tmpdir(), "import-job-"));
  process.env.HUB_IMPORT_TMP_DIR = path.join(base, "tmp");
  storeRoot = path.join(base, "store");
  storage = new LocalFileStorageProvider(storeRoot);
  good = await buildDesktopArchive({ outPath: path.join(base, "good.zip") });
  corruptZip = (await buildDesktopArchive({ outPath: path.join(base, "corrupt.zip"), corruptDump: true })).zipPath;
  await owner.connect();
  await owner.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'ZInteg Job', now()) ON CONFLICT DO NOTHING`, [ORG]);
  await owner.query(
    `INSERT INTO "Subscription" (id, "organizationId", "planId", status, "storageLimitBytesOverride", "updatedAt")
     SELECT $1, $2, p.id, 'active', -1, now() FROM "Plan" p WHERE p.key = 'team' ON CONFLICT DO NOTHING`,
    [`sub-${ORG}`, ORG],
  );
  invalidateEntitlements(ORG);
}, 240_000);

afterAll(async () => {
  await cleanupImports({ organizationId: ORG, storage }).catch(() => undefined);
  await owner.query(`DELETE FROM "ImportJob" WHERE "organizationId" = $1`, [ORG]).catch(() => undefined);
  await owner.query(`DELETE FROM "Subscription" WHERE "organizationId" = $1`, [ORG]).catch(() => undefined);
  await owner.query(`DELETE FROM "Organization" WHERE id = $1`, [ORG]).catch(() => undefined);
  await owner.end().catch(() => undefined);
  await rm(base, { recursive: true, force: true }).catch(() => undefined);
  delete process.env.HUB_IMPORT_TMP_DIR;
  invalidateEntitlements(ORG);
}, 120_000);

describe("job dell'importazione, controlli e ripristino", () => {
  it("arriva a fine verifica con i conteggi e i byte del fixture; temporaneo e cartella tolti", async () => {
    const id = await newJob(good.zipPath);
    await runImportJob(id, { storage, stopAfterChecks: true });
    const row = await jobRow(id);
    expect(row.status).toBe("running");
    expect(row.phase).toBe("verifica");
    for (const [table, n] of Object.entries(good.expected.tableCounts)) expect(row.tableCounts[table]).toBe(n);
    const sum = Object.entries(good.expected.files).filter(([k]) => !k.includes("logo") && !k.includes("signature")).reduce((s, [, b]) => s + b.length, 0);
    expect(Number(row.storageBytes)).toBe(sum);
    expect(await importDatabases()).toEqual([]);
    expect(await readdir(process.env.HUB_IMPORT_TMP_DIR!).catch(() => [])).toEqual([]);
    await owner.query(`UPDATE "ImportJob" SET status = 'aborted' WHERE id = $1`, [id]);
    await expectEmpty();
  }, 180_000);

  it("un dato comparso tra l'upload e la presa in carico: failed organization-not-empty e il dato resta", async () => {
    const id = await newJob(good.zipPath);
    await owner.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ('zinteg-job-late', $1, 'Arrivato dopo', now())`, [ORG]);
    try {
      await runImportJob(id, { storage, stopAfterChecks: true });
      expect(await jobRow(id)).toMatchObject({ status: "failed", error: "organization-not-empty" });
      expect((await owner.query(`SELECT 1 FROM "Client" WHERE id = 'zinteg-job-late'`)).rowCount).toBe(1);
      expect(await importDatabases()).toEqual([]);
    } finally {
      await owner.query(`DELETE FROM "Client" WHERE id = 'zinteg-job-late'`);
    }
    await expectEmpty();
  }, 180_000);

  it("dump corrotto: failed corrupt, nessun hub_import_*, azienda ancora vuota", async () => {
    const id = await newJob(corruptZip);
    await runImportJob(id, { storage, stopAfterChecks: true });
    const row = await jobRow(id);
    expect(row).toMatchObject({ status: "failed", error: "corrupt" });
    expect(row.finishedAt).not.toBeNull();
    expect(await importDatabases()).toEqual([]);
    await expectEmpty();
  }, 180_000);

  it("archivio oltre la fascia: archive-exceeds-tier", async () => {
    await setTierOverride(10);
    try {
      const id = await newJob(good.zipPath);
      await runImportJob(id, { storage, stopAfterChecks: true });
      expect(await jobRow(id)).toMatchObject({ status: "failed", error: "archive-exceeds-tier" });
      expect(await importDatabases()).toEqual([]);
      await expectEmpty();
    } finally {
      await setTierOverride(-1);
    }
  }, 180_000);

  it("id gia' presente nel cloud (altra azienda): ids-already-present, azienda vuota, temporaneo tolto", async () => {
    const other = "zinteg-job-org2";
    await owner.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'ZInteg Job 2', now()) ON CONFLICT DO NOTHING`, [other]);
    await owner.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ('client-1', $1, 'Doppione', now())`, [other]);
    try {
      const id = await newJob(good.zipPath);
      await runImportJob(id, { storage, stopAfterChecks: true });
      const row = await jobRow(id);
      expect(row).toMatchObject({ status: "failed", error: "ids-already-present" });
      expect(await importDatabases()).toEqual([]);
      await expectEmpty();
    } finally {
      await owner.query(`DELETE FROM "Client" WHERE "organizationId" = $1`, [other]);
      await owner.query(`DELETE FROM "Organization" WHERE id = $1`, [other]);
    }
  }, 180_000);

  it("due runImportJob sullo stesso job: ne procede uno solo", async () => {
    const id = await newJob(good.zipPath);
    await Promise.all([runImportJob(id, { storage, stopAfterChecks: true }), runImportJob(id, { storage, stopAfterChecks: true })]);
    expect(await jobRow(id)).toMatchObject({ status: "running", phase: "verifica" });
    await owner.query(`UPDATE "ImportJob" SET status = 'aborted' WHERE id = $1`, [id]);
  }, 180_000);

  it("processo ucciso durante il ripristino: cleanupImports -> failed interrupted, temporaneo tolto, azienda vuota", async () => {
    const id = await newJob(good.zipPath);
    const child = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/tests/fixtures/run-import-child.ts", id, storeRoot], { stdio: "ignore", env: process.env });
    const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
    try {
      const deadline = Date.now() + 120_000;
      for (;;) {
        const row = await jobRow(id);
        if (row.phase === "ripristino" || row.status === "failed" || Date.now() > deadline) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      child.kill("SIGKILL");
      await exited;
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    expect((await jobRow(id)).status).toBe("running");
    const result = await cleanupImports({ storage });
    expect(result.interruptedJobs).toBeGreaterThanOrEqual(1);
    expect(await jobRow(id)).toMatchObject({ status: "failed", error: "interrupted" });
    expect(await importDatabases()).toEqual([]);
    await expectEmpty();
  }, 240_000);
});
