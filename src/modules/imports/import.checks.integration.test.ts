import { mkdtemp, rm } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import yauzl from "yauzl";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { assertFitsTier, countTables, findExistingIds, storageBytesOf } from "./import.checks";
import { listMigrations } from "./import.migrations";
import { createImportScratch, dropImportScratch, restoreDump, upgradeScratch, type ImportScratch } from "./import.scratch";

/** Richiede DATABASE_URL, DATABASE_URL_PLATFORM, DATABASE_URL_EXPORT e PG_BIN_DIR. Il temporaneo si toglie sempre. */
const ORG = "zinteg-checks-org";
const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let dir = "";
let scratch: ImportScratch;
let expected: Record<string, number> = {};
let files: Record<string, Buffer> = {};

async function extractDump(zipPath: string, to: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      zip.on("entry", (entry: yauzl.Entry) => {
        if (entry.fileName !== "dump.backup") return zip.readEntry();
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return reject(e);
          pipeline(stream, createWriteStream(to)).then(() => zip.readEntry(), reject);
        });
      });
      zip.on("end", () => resolve());
      zip.on("error", reject);
      zip.readEntry();
    });
  });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "import-checks-test-"));
  const r = await buildDesktopArchive({ outPath: join(dir, "a.zip") });
  expected = r.expected.tableCounts;
  files = r.expected.files;
  const dump = join(dir, "dump.backup");
  await extractDump(r.zipPath, dump);
  scratch = await createImportScratch(`checks${Date.now()}`);
  await restoreDump(scratch, dump);
  await upgradeScratch(scratch, await listMigrations());
  await owner.connect();
  await owner.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'ZInteg Checks', now()) ON CONFLICT DO NOTHING`, [ORG]);
  await owner.query(
    `INSERT INTO "Subscription" (id, "organizationId", "planId", status, "storageLimitBytesOverride", "updatedAt")
     SELECT $1, $2, p.id, 'active', -1, now() FROM "Plan" p WHERE p.key = 'team' ON CONFLICT DO NOTHING`,
    [`sub-${ORG}`, ORG],
  );
  invalidateEntitlements(ORG);
}, 240_000);

afterAll(async () => {
  if (scratch) await dropImportScratch(scratch.name).catch(() => undefined);
  await owner.query(`DELETE FROM "Client" WHERE "organizationId" = $1`, [ORG]).catch(() => undefined);
  await owner.query(`DELETE FROM "Subscription" WHERE "organizationId" = $1`, [ORG]).catch(() => undefined);
  await owner.query(`DELETE FROM "Organization" WHERE id = $1`, [ORG]).catch(() => undefined);
  await owner.end().catch(() => undefined);
  if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  invalidateEntitlements(ORG);
}, 120_000);

describe("controlli sul temporaneo dell'importazione", () => {
  it("countTables coincide con i conteggi del dump e non include _prisma_migrations", async () => {
    const counts = await countTables(scratch.url);
    for (const [table, n] of Object.entries(expected)) expect(counts[table]).toBe(n);
    expect(counts).not.toHaveProperty("_prisma_migrations");
  });

  it("storageBytesOf somma allegati attivi e PDF come il fixture", async () => {
    const sum = Object.entries(files)
      .filter(([k]) => !k.includes("logo") && !k.includes("signature"))
      .reduce((s, [, b]) => s + b.length, 0);
    const bytes = await storageBytesOf(scratch.url);
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThanOrEqual(Object.values(files).reduce((s, b) => s + b.length, 0));
    expect(bytes).toBe(sum);
  });

  it("assertFitsTier rifiuta oltre il limite e accetta senza limite", async () => {
    try {
      await owner.query(`UPDATE "Subscription" SET "storageLimitBytesOverride" = 10 WHERE "organizationId" = $1`, [ORG]);
      invalidateEntitlements(ORG);
      await expect(assertFitsTier(11, ORG)).rejects.toMatchObject({ importCode: "archive-exceeds-tier" });
      await assertFitsTier(10, ORG);
    } finally {
      await owner.query(`UPDATE "Subscription" SET "storageLimitBytesOverride" = -1 WHERE "organizationId" = $1`, [ORG]);
      invalidateEntitlements(ORG);
    }
    await assertFitsTier(10 ** 12, ORG);
  });

  it("findExistingIds passa su un archivio nuovo e nomina la tabella se un id c'e' gia'", async () => {
    const report = await findExistingIds(scratch.url, { ownerId: "local-owner" });
    expect(report.checked).toContain("Client");
    expect(report.checked).not.toContain("User");
    await owner.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ('client-1', $1, 'Doppione', now())`, [ORG]);
    const err = await findExistingIds(scratch.url, { ownerId: "local-owner" }).catch((e) => e);
    expect(err).toMatchObject({ importCode: "ids-already-present" });
    expect(err.message).toContain("Client");
    expect(err.message).not.toContain("client-1");
  });
});
