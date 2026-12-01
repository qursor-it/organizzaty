import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createImportHarness } from "@/tests/helpers/import-harness";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { assertOrganizationEmpty } from "./import.empty";
import { runImportJob, type ImportPhase } from "./import.job";
import { hasRunningImport } from "./import.repository";

/** Giro intero del job su una azienda di prova con owner (come la registrazione). Richiede i quattro DATABASE_URL* e PG_BIN_DIR. */
const h = createImportHarness("zfull");
let good: Awaited<ReturnType<typeof buildDesktopArchive>>;
const newOrg = h.newOrg;
const newJob = (org: string) => h.newJob(org, good.zipPath);
const { owner, userId, jobRow, importDatabases, exists, keysUnder, purge } = h;
let storage: LocalFileStorageProvider;

beforeAll(async () => {
  await h.setup();
  storage = h.storage;
  good = await buildDesktopArchive({ outPath: path.join(h.base, "good.zip") });
}, 240_000);

afterAll(() => h.teardown(), 120_000);

describe("job dell'importazione, giro intero", () => {
  afterEach(() => purge());

  it("fasi in ordine, done, conteggi, file sotto org/<id>/, notifica e audit senza nomi, archivio tolto", async () => {
    const org = await newOrg();
    const { id, key } = await newJob(org);
    const phases: ImportPhase[] = [];
    let blockedDuring: boolean | null = null;
    await runImportJob(id, {
      storage,
      onPhase: async (p) => {
        phases.push(p);
        if (p === "copia") blockedDuring = await hasRunningImport(org);
      },
    });
    const row = await jobRow(id);
    expect(row).toMatchObject({ status: "done", phase: "chiusura" });
    expect(row.finishedAt).not.toBeNull();
    expect(phases).toEqual(["controllo", "ripristino", "schema", "verifica", "file", "copia", "chiusura"]);
    expect(blockedDuring).toBe(true);
    expect(await hasRunningImport(org)).toBe(false);
    for (const [table, n] of Object.entries(good.expected.tableCounts)) {
      if (["Organization", "User", "OrganizationSettings", "Membership", "UserProfile"].includes(table)) continue;
      expect(row.tableCounts[table], table).toBe(n);
    }
    const keys = await keysUnder(org);
    expect(keys.filter((k) => !k.startsWith(`org/${org}/imports/`)).length).toBeGreaterThan(0);
    expect(await exists(key)).toBe(false);
    expect(await importDatabases()).toEqual([]);
    const notes = await owner.query(`SELECT title, type FROM "Notification" WHERE "organizationId" = $1 AND "userId" = $2`, [org, userId]);
    expect(notes.rows.map((r) => [r.title, r.type])).toContainEqual(["Importazione completata", "import_done"]);
    const audit = await owner.query(`SELECT action, "after" FROM "AuditLog" WHERE "organizationId" = $1 AND "entityId" = $2`, [org, id]);
    expect(audit.rows.map((r) => r.action)).toContain("organization.import.completed");
    const platform = await owner.query(`SELECT "after" FROM "PlatformAuditLog" WHERE "organizationId" = $1 AND action = 'organization.import.completed'`, [org]);
    expect(platform.rowCount).toBe(1);
    expect(JSON.stringify([audit.rows, platform.rows])).not.toMatch(/@|Reale/);
  }, 240_000);

  for (const phase of ["controllo", "file", "copia"] as const) {
    it(`fallimento a ${phase}: azienda vuota, nessun file importato, archivio tenuto; il nuovo tentativo riesce`, async () => {
      const org = await newOrg();
      const { id, key } = await newJob(org);
      await runImportJob(id, { storage, failAt: phase });
      expect(await jobRow(id)).toMatchObject({ status: "failed", error: "corrupt" });
      expect(await importDatabases()).toEqual([]);
      expect((await keysUnder(org)).filter((k) => !k.startsWith(`org/${org}/imports/`))).toEqual([]);
      expect(await exists(key)).toBe(true);
      await withOrganization(org, () => assertOrganizationEmpty(prisma, org, storage));
      const failedAudit = await owner.query(`SELECT 1 FROM "AuditLog" WHERE "organizationId" = $1 AND action = 'organization.import.failed'`, [org]);
      expect(failedAudit.rowCount).toBe(1);

      const retry = await newJob(org);
      await runImportJob(retry.id, { storage });
      const r2 = await jobRow(retry.id);
      expect({ status: r2.status, error: r2.error }).toEqual({ status: "done", error: null });
    }, 360_000);
  }
});
