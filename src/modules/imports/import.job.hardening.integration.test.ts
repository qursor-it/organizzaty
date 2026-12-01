import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { withOrganization } from "@/lib/organization-context";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createImportHarness } from "@/tests/helpers/import-harness";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { cleanupImports, expireImports, runImportJob } from "./import.job";
import * as repoMod from "./import.repository";
import { hasCleanupPending, keysOfJob } from "./import.repository";

/** Solidita' del job: commit nella transazione, solo i file del job, pulizia da ritentare. Richiede i quattro DATABASE_URL* e PG_BIN_DIR. */
const h = createImportHarness("zhard");
let good: Awaited<ReturnType<typeof buildDesktopArchive>>;
const { jobRow, keysUnder, purge } = h;
let storage: LocalFileStorageProvider;
const imported = async (org: string) => (await keysUnder(org)).filter((k) => !k.startsWith(`org/${org}/imports/`)).sort();

beforeAll(async () => {
  await h.setup();
  storage = h.storage;
  good = await buildDesktopArchive({ outPath: path.join(h.base, "good.zip") });
}, 240_000);

afterAll(() => h.teardown(), 120_000);

describe("job dell'importazione, solidita'", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await purge();
  });

  it("chiusura fallita dopo il commit: job done, file restano", async () => {
    const org = await h.newOrg();
    const { id } = await h.newJob(org, good.zipPath);
    await runImportJob(id, { storage, failAt: "chiusura" });
    const row = await jobRow(id);
    expect(row.status).toBe("done");
    expect(row.committedAt).not.toBeNull();
    const keys = keysOfJob(row.uploadedKeys);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(await h.exists(k)).toBe(true);
  }, 360_000);

  it("job con committedAt rimasto running: cleanupImports lo chiude done e non cancella nulla", async () => {
    const org = await h.newOrg();
    const { id } = await h.newJob(org, good.zipPath);
    await runImportJob(id, { storage });
    const before = await imported(org);
    expect(before.length).toBeGreaterThan(0);
    await h.owner.query(`UPDATE "ImportJob" SET status = 'running', "finishedAt" = NULL WHERE id = $1`, [id]);
    const r = await cleanupImports({ organizationId: org, storage });
    expect(r.interruptedJobs).toBe(1);
    expect(await jobRow(id)).toMatchObject({ status: "done", cleanupPending: false });
    expect(await imported(org)).toEqual(before);
  }, 360_000);

  it("un file dell'utente caricato durante l'upload sopravvive al fallimento: si tolgono solo le chiavi del job", async () => {
    const org = await h.newOrg();
    const { id } = await h.newJob(org, good.zipPath);
    const userKey = `org/${org}/files/utente.txt`;
    await runImportJob(id, {
      storage,
      failAt: "copia",
      onPhase: async (p) => {
        if (p === "file") await storage.put(userKey, Buffer.from("mio"));
      },
    });
    expect(await jobRow(id)).toMatchObject({ status: "failed", cleanupPending: false });
    expect(await imported(org)).toEqual([userKey]);
  }, 360_000);

  it("storage giu' alla rimozione: failed con cleanupPending, il cron riprova e libera", async () => {
    const org = await h.newOrg();
    const { id } = await h.newJob(org, good.zipPath);
    vi.spyOn(storage, "deleteMany").mockRejectedValueOnce(new Error("storage giu'"));
    await runImportJob(id, { storage, failAt: "copia" });
    expect(await jobRow(id)).toMatchObject({ status: "failed", cleanupPending: true });
    expect((await imported(org)).length).toBeGreaterThan(0);
    expect(await withOrganization(org, () => hasCleanupPending())).toBe(true);

    await expireImports(new Date(), { storage });
    expect(await jobRow(id)).toMatchObject({ cleanupPending: false });
    expect(await imported(org)).toEqual([]);
    expect(await withOrganization(org, () => hasCleanupPending())).toBe(false);
  }, 360_000);

  it("N1: lettura del job fallita dopo il commit: file tenuti, job non failed; il cron lo chiude done", async () => {
    const org = await h.newOrg();
    const { id } = await h.newJob(org, good.zipPath);
    const real = repoMod.platformFindJob;
    let armed = false;
    // Dopo il commit (fase chiusura) la prima lettura nel catch fallisce una volta.
    vi.spyOn(repoMod, "platformFindJob").mockImplementation(((jobId: string) => {
      if (armed) {
        armed = false;
        return Promise.reject(new Error("db giu'"));
      }
      return real(jobId);
    }) as typeof real);
    await runImportJob(id, { storage, failAt: "chiusura", onPhase: (p) => { if (p === "chiusura") armed = true; } });
    const row = await jobRow(id);
    expect(row.status).toBe("running");
    expect(row.committedAt).not.toBeNull();
    expect((await imported(org)).length).toBeGreaterThan(0);
    vi.restoreAllMocks();
    await expireImports(new Date(), { storage });
    expect((await jobRow(id)).status).toBe("done");
    expect((await imported(org)).length).toBeGreaterThan(0);
  }, 360_000);

  it("N1: la transizione a failed non tocca un job con committedAt", async () => {
    const org = await h.newOrg();
    const { id } = await h.newJob(org, good.zipPath);
    await h.owner.query(`UPDATE "ImportJob" SET status = 'running', "committedAt" = now() WHERE id = $1`, [id]);
    const { withWriteExemption } = await import("@/lib/organization-context");
    const moved = await withOrganization(org, () => withWriteExemption("import", () => repoMod.transition(id, ["running"], { status: "failed", error: "corrupt" }, { notCommitted: true })));
    expect(moved).toBe(false);
    expect((await jobRow(id)).status).toBe("running");
  }, 60_000);

  it("N2: running con committedAt chiuso done dal cron; running fermo da oltre 60 minuti -> failed interrupted, uploadedKeys tolte", async () => {
    const org = await h.newOrg();
    const committed = await h.newJob(org, good.zipPath);
    await h.owner.query(`UPDATE "ImportJob" SET status = 'running', "committedAt" = now(), "heartbeatAt" = now() - interval '5 hours' WHERE id = $1`, [committed.id]);
    await expireImports(new Date(), { storage });
    expect((await jobRow(committed.id)).status).toBe("done");

    const org2 = await h.newOrg();
    const stuck = await h.newJob(org2, good.zipPath);
    const key = `org/${org2}/files/up.txt`;
    await storage.put(key, Buffer.from("x"));
    await h.owner.query(`UPDATE "ImportJob" SET status = 'running', "heartbeatAt" = now() - interval '2 hours', "uploadedKeys" = $2::jsonb WHERE id = $1`, [stuck.id, JSON.stringify([key])]);
    await expireImports(new Date(), { storage });
    expect(await jobRow(stuck.id)).toMatchObject({ status: "failed", error: "interrupted" });
    expect(await h.exists(key)).toBe(false);

    const org3 = await h.newOrg();
    const alive = await h.newJob(org3, good.zipPath);
    await h.owner.query(`UPDATE "ImportJob" SET status = 'running', "heartbeatAt" = now() WHERE id = $1`, [alive.id]);
    await expireImports(new Date(), { storage });
    expect((await jobRow(alive.id)).status).toBe("running");
  }, 120_000);

  it("N4: un job che non si ripulisce non ferma il successivo", async () => {
    const org = await h.newOrg();
    const a = await h.newJob(org, good.zipPath);
    await h.owner.query(`UPDATE "ImportJob" SET status = 'aborted' WHERE id = $1`, [a.id]);
    const org2 = await h.newOrg();
    const b = await h.newJob(org2, good.zipPath);
    const c = await h.newJob(await h.newOrg(), good.zipPath);
    await h.owner.query(`UPDATE "ImportJob" SET status = 'running' WHERE id = ANY($1)`, [[b.id, c.id]]);
    vi.spyOn(repoMod, "platformFindJob").mockImplementationOnce((() => Promise.reject(new Error("rotto"))) as unknown as typeof repoMod.platformFindJob);
    const r = await cleanupImports({ storage });
    expect(r.interruptedJobs).toBeGreaterThanOrEqual(1);
    const statuses = [(await jobRow(b.id)).status, (await jobRow(c.id)).status].sort();
    expect(statuses).toContain("failed");
  }, 120_000);

  it("N5: job messo in coda adesso dopo un upload lungo non e' chiuso dalla coda scaduta", async () => {
    const org = await h.newOrg();
    const { id } = await h.newJob(org, good.zipPath);
    await h.owner.query(`UPDATE "ImportJob" SET "createdAt" = now() - interval '3 hours', "queuedAt" = now() WHERE id = $1`, [id]);
    await expireImports(new Date(), { storage });
    expect((await jobRow(id)).status).toBe("queued");
    await h.owner.query(`UPDATE "ImportJob" SET "queuedAt" = now() - interval '1 hour' WHERE id = $1`, [id]);
    await expireImports(new Date(), { storage });
    expect((await jobRow(id)).status).toBe("failed");
  }, 60_000);
});
