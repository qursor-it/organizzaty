import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { buildDesktopArchive, type DesktopArchiveOptions } from "@/tests/fixtures/desktop-archive";
import { createImportHarness } from "@/tests/helpers/import-harness";
import { assertOrganizationEmpty } from "./import.empty";
import { runImportJob } from "./import.job";
import { listMigrations } from "./import.migrations";

/** Rifiuti e archivio ostile, per il percorso vero: zip al posto dell'archivio del job, job `queued`, runImportJob. */
const h = createImportHarness("zrej");
const { owner, jobRow, importDatabases, keysUnder, purge } = h;

const FIRST_MULTI_ORG = "20261003100000_organizations";
const countUsers = async () => Number((await owner.query(`SELECT count(*) AS n FROM "User"`)).rows[0].n);

/** Costruisce l'archivio, esegue il job e controlla tutto cio' che un rifiuto deve lasciare intatto. */
async function expectRejected(opts: DesktopArchiveOptions, code: string, prepare?: (org: string) => Promise<void>) {
  const archive = await buildDesktopArchive({ ...opts, outPath: path.join(h.base, `a-${h.nextSeq()}.zip`) });
  const org = await h.newOrg();
  await prepare?.(org);
  const { id, key } = await h.newJob(org, archive.zipPath);
  const usersBefore = await countUsers();
  await runImportJob(id, { storage: h.storage });
  const row = await jobRow(id);
  expect({ status: row.status, error: row.error }).toEqual({ status: "failed", error: code });
  await withOrganization(org, () => assertOrganizationEmpty(prisma, org, h.storage));
  expect((await keysUnder(org)).filter((k) => !k.startsWith(`org/${org}/imports/`))).toEqual([]);
  expect(await importDatabases()).toEqual([]);
  expect(await countUsers()).toBe(usersBefore);
  expect(await h.exists(key)).toBe(true);
  return org;
}

beforeAll(async () => {
  await h.setup();
}, 240_000);

afterAll(() => h.teardown(), 120_000);

describe("importazione: rifiuti", () => {
  afterEach(() => purge());

  it("dump corrotto: corrupt", async () => {
    await expectRejected({ corruptDump: true }, "corrupt");
  }, 240_000);

  it("formato 2: format-unsupported", async () => {
    await expectRejected({ format: 2 }, "format-unsupported");
  }, 240_000);

  it("ultima migration prima della multi-azienda: older-than-multi-org", async () => {
    const all = await listMigrations();
    const before = all[all.indexOf(FIRST_MULTI_ORG) - 1];
    await expectRejected({ lastMigration: before, manifestLastMigration: before }, "older-than-multi-org");
  }, 240_000);

  it("ultima migration piu' nuova del cloud: newer-version", async () => {
    await expectRejected({ manifestLastMigration: "29991231235959_futuro" }, "newer-version");
  }, 240_000);

  it("zip bomb (voce compressa): corrupt", async () => {
    await expectRejected({ zipBomb: true }, "corrupt");
  }, 240_000);

  it("nomi di voce doppi: corrupt", async () => {
    await expectRejected({ duplicateEntry: true }, "corrupt");
  }, 240_000);

  it("archivio ostile: corrupt e nessun oggetto ostile nel database principale", async () => {
    const admins = async () => {
      const t = await owner.query(`SELECT to_regclass('public."PlatformAdmin"') IS NOT NULL AS ok`);
      return t.rows[0].ok ? Number((await owner.query(`SELECT count(*) AS n FROM "PlatformAdmin"`)).rows[0].n) : 0;
    };
    const adminsBefore = await admins();
    await expectRejected({ hostile: true }, "corrupt");
    expect((await owner.query(`SELECT 1 FROM pg_proc WHERE proname = 'hostile_fn'`)).rowCount).toBe(0);
    expect((await owner.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'hostile_trg'`)).rowCount).toBe(0);
    expect((await owner.query(`SELECT 1 FROM pg_policies WHERE policyname = 'hostile_policy'`)).rowCount).toBe(0);
    expect((await owner.query(`SELECT 1 FROM pg_views WHERE viewname = 'hostile_view'`)).rowCount).toBe(0);
    expect((await owner.query(`SELECT 1 FROM information_schema.columns WHERE column_name = 'hostile_extra'`)).rowCount).toBe(0);
    const fn = await owner.query(`SELECT prosrc FROM pg_proc WHERE proname = 'hub_current_organization_id'`);
    for (const r of fn.rows) expect(r.prosrc).not.toContain("hostile");
    expect(await admins()).toBe(adminsBefore);
    expect((await owner.query(`SELECT 1 FROM "User" WHERE id = 'padmin-1'`)).rowCount).toBe(0);
    const bad = await owner.query(`SELECT 1 FROM "Attachment" WHERE "storageKey" LIKE 'org/other-org/%' OR "storageKey" LIKE '%..%'`);
    expect(bad.rowCount).toBe(0);
  }, 240_000);

  it("archivio oltre la fascia: archive-exceeds-tier", async () => {
    await expectRejected({}, "archive-exceeds-tier", async (org) => {
      await owner.query(`UPDATE "Subscription" SET "storageLimitBytesOverride" = 1 WHERE "organizationId" = $1`, [org]);
      invalidateEntitlements(org);
    });
  }, 240_000);

  it("id gia' presenti in un'altra azienda: ids-already-present", async () => {
    const other = await h.newOrg();
    await owner.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ('client-1', $1, 'Gia presente', now())`, [other]);
    await expectRejected({}, "ids-already-present");
    expect((await owner.query(`SELECT count(*) AS n FROM "Client" WHERE id = 'client-1'`)).rows[0].n).toBe("1");
  }, 240_000);
});

describe("importazione: schema piu' vecchio ma valido", () => {
  afterEach(() => purge());

  it("archivio fermo a 20261003100000_organizations: accettato e importato", async () => {
    const archive = await buildDesktopArchive({ lastMigration: FIRST_MULTI_ORG, outPath: path.join(h.base, `old-${h.nextSeq()}.zip`) });
    const org = await h.newOrg();
    const { id } = await h.newJob(org, archive.zipPath);
    await runImportJob(id, { storage: h.storage });
    const row = await jobRow(id);
    expect({ status: row.status, error: row.error }).toEqual({ status: "done", error: null });
    for (const [table, n] of Object.entries(archive.expected.tableCounts)) {
      if (["Organization", "User", "OrganizationSettings", "Membership", "UserProfile"].includes(table)) continue;
      expect(row.tableCounts[table], table).toBe(n);
    }
    expect(await importDatabases()).toEqual([]);
  }, 300_000);
});
