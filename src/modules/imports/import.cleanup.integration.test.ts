import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { cleanupImports, expireImports } from "./import.job";

/** Richiede DATABASE_URL, DATABASE_URL_APP, DATABASE_URL_PLATFORM, DATABASE_URL_EXPORT. Aziende di prova, storage locale in una cartella temporanea. */
const ORG = "zclean-org";
const ORG_IDLE = "zclean-idle";
const ORGS = [ORG, ORG_IDLE];
const HOUR = 3_600_000;
const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let base = "";
let storage: LocalFileStorageProvider;
let seq = 0;

type Seed = { status: string; archive?: boolean; createdAgoH?: number; finishedAgoH?: number | null; uploadId?: string };
async function seedJob(org: string, s: Seed): Promise<string> {
  const id = `zclean-job-${Date.now()}-${seq++}`;
  const key = s.archive ? `org/${org}/imports/${id}.zip` : null;
  if (key) await storage.put(key, Buffer.from("zip"));
  const created = new Date(Date.now() - (s.createdAgoH ?? 0) * HOUR);
  const finished = s.finishedAgoH == null ? null : new Date(Date.now() - s.finishedAgoH * HOUR);
  await owner.query(
    `INSERT INTO "ImportJob" (id, "organizationId", "requestedById", status, "archiveKey", "uploadId", "createdAt", "finishedAt")
     VALUES ($1, $2, 'zclean-user', $3::"ImportJobStatus", $4, $5, $6, $7)`,
    [id, org, s.status, key, s.uploadId ?? null, created, finished],
  );
  return id;
}
const jobRow = async (id: string) => (await owner.query(`SELECT * FROM "ImportJob" WHERE id = $1`, [id])).rows[0];
async function keysOf(org: string): Promise<string[]> {
  const out: string[] = [];
  for await (const k of storage.listKeys(`org/${org}/`)) out.push(k);
  return out.sort();
}

beforeAll(async () => {
  base = await mkdtemp(path.join(tmpdir(), "import-cleanup-"));
  process.env.HUB_IMPORT_TMP_DIR = path.join(base, "tmp");
  storage = new LocalFileStorageProvider(path.join(base, "store"));
  await owner.connect();
  for (const id of ORGS) await owner.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'ZClean', now()) ON CONFLICT DO NOTHING`, [id]);
}, 120_000);

afterAll(async () => {
  await owner.query(`DELETE FROM "ImportJob" WHERE "organizationId" = ANY($1)`, [ORGS]).catch(() => undefined);
  await owner.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [ORGS]).catch(() => undefined);
  await owner.end().catch(() => undefined);
  await rm(base, { recursive: true, force: true }).catch(() => undefined);
  delete process.env.HUB_IMPORT_TMP_DIR;
}, 60_000);

describe("pulizia all'avvio dell'importazione", () => {
  it("running -> failed interrupted, solo i file del job tolti (non quelli dell'utente), archivio tenuto, azienda vuota; secondo giro uguale", async () => {
    const id = await seedJob(ORG, { status: "running", archive: true });
    await storage.put(`org/${ORG}/files/a.txt`, Buffer.from("a"));
    await storage.put(`org/${ORG}/files/b/c.txt`, Buffer.from("c"));
    await storage.put(`org/${ORG}/files/utente.txt`, Buffer.from("u"));
    await owner.query(`UPDATE "ImportJob" SET "uploadedKeys" = $2::jsonb WHERE id = $1`, [id, JSON.stringify([`org/${ORG}/files/a.txt`, `org/${ORG}/files/b/c.txt`])]);

    const first = await cleanupImports({ organizationId: ORG, storage });
    expect(first.interruptedJobs).toBe(1);
    const row = await jobRow(id);
    expect(row.status).toBe("failed");
    expect(row.error).toBe("interrupted");
    expect(await keysOf(ORG)).toEqual([`org/${ORG}/files/utente.txt`, `org/${ORG}/imports/${id}.zip`]);

    const second = await cleanupImports({ organizationId: ORG, storage });
    expect(second.interruptedJobs).toBe(0);
    expect(await jobRow(id)).toEqual(row);
    expect(await keysOf(ORG)).toEqual([`org/${ORG}/files/utente.txt`, `org/${ORG}/imports/${id}.zip`]);
  }, 60_000);

  it("queued rimasto da un riavvio -> failed interrupted, archivio tenuto, nessun rilancio", async () => {
    const id = await seedJob(ORG, { status: "queued", archive: true });
    const r = await cleanupImports({ organizationId: ORG, storage });
    expect(r.interruptedJobs).toBe(1);
    const row = await jobRow(id);
    expect(row.status).toBe("failed");
    expect(row.error).toBe("interrupted");
    expect(await keysOf(ORG)).toContain(`org/${ORG}/imports/${id}.zip`);
  }, 60_000);
});

describe("scadenze dell'importazione (cron)", () => {
  it("done con archiveKey ancora indicato: archivio tolto e chiave azzerata", async () => {
    const id = await seedJob(ORG, { status: "done", archive: true, finishedAgoH: 0 });
    const key = `org/${ORG}/imports/${id}.zip`;
    expect(await keysOf(ORG)).toContain(key);
    await expireImports(new Date(), { storage });
    expect(await keysOf(ORG)).not.toContain(key);
    expect(await jobRow(id)).toMatchObject({ status: "done", archiveKey: null });
  }, 60_000);

  it("queued oltre 15 minuti -> failed interrupted; queued recente intatto", async () => {
    const old = await seedJob(ORG, { status: "queued", createdAgoH: 4 });
    await owner.query(`UPDATE "ImportJob" SET status = 'aborted' WHERE "organizationId" = $1 AND status = 'queued' AND id <> $2`, [ORG, old]);
    await expireImports(new Date(), { storage });
    const row = await jobRow(old);
    expect(row.status).toBe("failed");
    expect(row.error).toBe("interrupted");
    const fresh = await seedJob(ORG, { status: "queued" });
    await expireImports(new Date(), { storage });
    expect((await jobRow(fresh)).status).toBe("queued");
    await owner.query(`UPDATE "ImportJob" SET status = 'aborted' WHERE id = $1`, [fresh]);
  }, 60_000);

  it("la transizione condizionale non sovrascrive un job diventato done", async () => {
    const id = await seedJob(ORG, { status: "done", finishedAgoH: 0 });
    const { withOrganization, withWriteExemption } = await import("@/lib/organization-context");
    const repo = await import("./import.repository");
    const moved = await withOrganization(ORG, () => withWriteExemption("import", () => repo.transition(id, ["running", "queued"], { status: "failed", error: "interrupted" })));
    expect(moved).toBe(false);
    expect((await jobRow(id)).status).toBe("done");
  }, 60_000);

  it("uploading vecchio -> aborted; failed vecchio con archivio -> archivio tolto e expired; failed recente e azienda senza job intatti", async () => {
    const oldUpload = await seedJob(ORG, { status: "uploading", createdAgoH: 30 });
    const freshUpload = await seedJob(ORG_IDLE, { status: "uploading", createdAgoH: 1 }).catch(() => "");
    const oldFailed = await seedJob(ORG, { status: "failed", archive: true, createdAgoH: 40, finishedAgoH: 30 });
    const recentFailed = await seedJob(ORG, { status: "failed", archive: true, createdAgoH: 3, finishedAgoH: 2 });
    await storage.put(`org/${ORG_IDLE}/files/keep.txt`, Buffer.from("k"));
    const before = await keysOf(ORG);

    const r = await expireImports(new Date(), { storage });
    expect(r.abortedUploads).toBeGreaterThanOrEqual(1);
    expect((await jobRow(oldUpload)).status).toBe("aborted");
    expect((await jobRow(oldFailed)).status).toBe("expired");
    expect(await keysOf(ORG)).toEqual(before.filter((k) => !k.includes(oldFailed)));
    expect((await jobRow(recentFailed)).status).toBe("failed");
    expect(await keysOf(ORG)).toContain(`org/${ORG}/imports/${recentFailed}.zip`);
    if (freshUpload) expect((await jobRow(freshUpload)).status).toBe("uploading");
    expect(await keysOf(ORG_IDLE)).toEqual([`org/${ORG_IDLE}/files/keep.txt`]);

    const again = await expireImports(new Date(), { storage });
    expect(again).toEqual({ abortedUploads: 0, expiredArchives: 0 });
  }, 60_000);
});
