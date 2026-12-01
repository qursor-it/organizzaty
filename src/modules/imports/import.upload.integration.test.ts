import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { connect, q } from "@/modules/exports/export.scratch";
import { buildDesktopArchive, type DesktopArchiveResult } from "@/tests/fixtures/desktop-archive";
import { openArchive } from "./import.archive";
import { importIntoOrganization } from "./import.copy";
import { mapKey, planFiles, referencedKeys, type PlannedFile } from "./import.files";
import { listMigrations } from "./import.migrations";
import { createImportScratch, dropImportScratch, restoreDump, upgradeScratch, type ImportScratch } from "./import.scratch";
import { getStorageUsedBytes } from "@/modules/subscriptions/subscription.storage";
import { attachmentSizeWarnings, finishImportStorage, removeImportedFiles, uploadArchiveFiles } from "./import.upload";

/** Richiede i quattro DATABASE_URL* e PG_BIN_DIR. */
const suffix = `${Date.now()}`;
const temps: string[] = [];
const scratches: string[] = [];
const orgs: string[] = [];
const userIds: string[] = [];
let scratch: ImportScratch;
let built: DesktopArchiveResult;
let planned: { newOrgId: string; files: PlannedFile[] };
let root: string;
let provider: LocalFileStorageProvider;
let manifest: { ownerId: string | null };
const OTHER_SIGNATURE = "org/default-organization/users/member-1/signature-altro.png";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const platform = () => connect(process.env.DATABASE_URL_PLATFORM || process.env.DATABASE_URL!);
const superuser = () => connect(process.env.DATABASE_URL!);

async function rows(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const c = await superuser();
  try {
    return (await c.query(sql, params)).rows;
  } finally {
    await c.end();
  }
}

async function newOrg(tag: string): Promise<{ orgId: string; userId: string }> {
  const orgId = `t8b-org-${tag}-${suffix}`;
  const userId = `t8b-user-${tag}-${suffix}`;
  const c = await platform();
  try {
    await c.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'Prova 8b', now())`, [orgId]);
    orgs.push(orgId);
    await c.query(`INSERT INTO "User" (id, email, name, "updatedAt") VALUES ($1, $2, 'Reale', now())`, [userId, `${userId}@test.it`]);
    userIds.push(userId);
    await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'owner', now())`, [`${userId}-m`, orgId, userId]);
    await c.query(`INSERT INTO "OrganizationSettings" ("organizationId", "updatedAt") VALUES ($1, now())`, [orgId]);
  } finally {
    await c.end();
  }
  return { orgId, userId };
}

async function withRlsOff<T>(fn: () => Promise<T>): Promise<T> {
  const saved = { app: process.env.DATABASE_URL_APP, platform: process.env.DATABASE_URL_PLATFORM };
  delete process.env.DATABASE_URL_APP;
  delete process.env.DATABASE_URL_PLATFORM;
  try {
    return await fn();
  } finally {
    if (saved.app !== undefined) process.env.DATABASE_URL_APP = saved.app;
    if (saved.platform !== undefined) process.env.DATABASE_URL_PLATFORM = saved.platform;
  }
}

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), "import-upload-test-"));
  root = await mkdtemp(join(tmpdir(), "import-upload-files-"));
  temps.push(dir, root);
  provider = new LocalFileStorageProvider(root);
  built = await buildDesktopArchive({ extraUsers: true, outPath: join(dir, "a.zip") });
  const opened = await openArchive(built.zipPath);
  scratch = await createImportScratch(`upl${suffix}`);
  scratches.push(scratch.name);
  await restoreDump(scratch, opened.dumpPath);
  await upgradeScratch(scratch, await listMigrations());
  manifest = { ownerId: (built.manifest.ownerId as string | null) ?? null };
  // Nel temporaneo (di prova): un profilo non-owner con firma, e chiavi dentro lo snapshot e il manifest delle versioni.
  const logo = Object.keys(built.expected.files).find((k) => k.includes("/settings/brand-logo-"))!;
  const c = await connect(scratch.url);
  try {
    await c.query(`INSERT INTO "UserProfile" (id, "userId", "signatureStorageKey", "updatedAt") VALUES ('p-member-1', 'member-1', $1, now())`, [OTHER_SIGNATURE]);
    await c.query(`UPDATE "QuoteVersion" SET snapshot = $1::jsonb, "assetManifest" = $2::jsonb WHERE id = 'quote-1-v1'`, [
      JSON.stringify({ lines: [], assets: { brandLogoKey: logo, clientLogoKey: null } }),
      JSON.stringify({ logo: { key: logo, mimeType: "image/png" } }),
    ]);
  } finally {
    await c.end();
  }
  const newOrgId = "t8b-nuova";
  const referenced = await referencedKeys(scratch, manifest.ownerId ?? "local-owner");
  const plan = planFiles({ fileEntries: opened.fileEntries, referenced, edition: "local-offline", newOrgId });
  planned = { newOrgId, files: plan.files };
}, 480_000);

async function purge(): Promise<void> {
  const c = await superuser();
  try {
    const tables = (
      await c.query<{ t: string }>(
        `SELECT DISTINCT c.table_name AS t FROM information_schema.columns c
           JOIN pg_tables p ON p.tablename = c.table_name AND p.schemaname = 'public'
          WHERE c.table_schema = 'public' AND c.column_name = 'organizationId'`,
      )
    ).rows.map((r) => r.t);
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    for (const t of tables) await c.query(`DELETE FROM public.${q(t)} WHERE "organizationId" = ANY($1)`, [orgs]);
    await c.query(`DELETE FROM "UserProfile" WHERE "userId" IN (SELECT id FROM "User" WHERE id = ANY($1) OR email LIKE '%@import.invalid')`, [userIds]);
    await c.query(`DELETE FROM "User" WHERE id = ANY($1) OR email LIKE '%@import.invalid'`, [userIds]);
    await c.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [orgs]);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

afterEach(purge);

afterAll(async () => {
  await purge();
  for (const n of scratches) await dropImportScratch(n).catch(() => undefined);
  for (const d of temps) await rm(d, { recursive: true, force: true }).catch(() => undefined);
}, 120_000);

describe("caricamento dei file", () => {
  it("la firma di un non-owner non e' nominata ne' caricata", () => {
    expect(planned.files.some((f) => f.key === OTHER_SIGNATURE)).toBe(false);
    expect(planned.files).toHaveLength(Object.keys(built.expected.files).length);
  });

  it("ogni file va sotto org/<nuova>/ con gli stessi byte; ripetibile", async () => {
    const first = await uploadArchiveFiles(provider, built.zipPath, planned.files);
    const second = await uploadArchiveFiles(provider, built.zipPath, planned.files);
    expect([...first].sort()).toEqual(planned.files.map((f) => f.mappedKey).sort());
    expect([...second].sort()).toEqual([...first].sort());
    for (const f of planned.files) {
      expect(f.mappedKey.startsWith(`org/${planned.newOrgId}/`)).toBe(true);
      expect(sha(await provider.get(f.mappedKey))).toBe(sha(built.expected.files[f.key]));
    }
    expect(await provider.get(`org/${planned.newOrgId}/quotes/quote-2/versions/1/preventivo.pdf`)).toBeInstanceOf(Buffer);
    expect(await provider.get(OTHER_SIGNATURE).catch(() => null)).toBeNull();
    expect(await attachmentSizeWarnings(scratch.url, planned.files)).toEqual([]);
  });

  async function importAndCheck(tag: string) {
    const { orgId, userId } = await newOrg(tag);
    const map = (k: string) => mapKey(k, orgId);
    const files = planned.files.map((f) => ({ ...f, mappedKey: map(f.key) }));
    await uploadArchiveFiles(provider, built.zipPath, files);
    await importIntoOrganization({
      organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest, mapStorageKey: map, storageBackend: provider.backend,
    });
    const logoKey = Object.keys(built.expected.files).find((k) => k.includes("/settings/brand-logo-"))!;
    const att = await rows(`SELECT "storageKey", "storageBackend" FROM "Attachment" WHERE "organizationId" = $1`, [orgId]);
    const pdf = await rows(`SELECT id, "storageKey", "storageBackend" FROM "QuotePdf" WHERE "organizationId" = $1`, [orgId]);
    expect(att.length + pdf.length).toBeGreaterThan(0);
    for (const r of [...att, ...pdf]) {
      expect(String(r.storageKey).startsWith(`org/${orgId}/`)).toBe(true);
      expect(r.storageBackend).toBe(provider.backend);
      expect(await provider.get(String(r.storageKey))).toBeInstanceOf(Buffer);
    }
    expect(pdf.find((r) => r.id === "quote-2-pdf")!.storageKey).toBe(`org/${orgId}/quotes/quote-2/versions/1/preventivo.pdf`);
    const qv = (await rows(`SELECT snapshot, "assetManifest" FROM "QuoteVersion" WHERE id = 'quote-1-v1' AND "organizationId" = $1`, [orgId]))[0];
    const logoNew = mapKey(logoKey, orgId);
    expect((qv.snapshot as { assets: Record<string, unknown> }).assets).toEqual({ brandLogoKey: logoNew, clientLogoKey: null });
    expect(qv.assetManifest).toEqual({ logo: { key: logoNew, mimeType: "image/png" } });
    const set = (await rows(`SELECT "brandLogoStorageKey" FROM "OrganizationSettings" WHERE "organizationId" = $1`, [orgId]))[0];
    expect(set.brandLogoStorageKey).toBe(logoNew);
    const prof = (await rows(`SELECT "signatureStorageKey" FROM "UserProfile" WHERE "userId" = $1`, [userId]))[0];
    expect(String(prof.signatureStorageKey).startsWith(`org/${orgId}/users/`)).toBe(true);
    expect(await provider.get(String(prof.signatureStorageKey))).toBeInstanceOf(Buffer);
  }

  it("RLS accesa: righe con le chiavi nuove e il backend del provider", async () => {
    await importAndCheck("rls");
  }, 120_000);

  it("RLS spenta: stesso esito", async () => {
    await withRlsOff(() => importAndCheck("norls"));
  }, 120_000);
});

describe("pulizia dopo l'importazione", () => {
  const archiveKey = (orgId: string) => `org/${orgId}/imports/archivio.zip`;

  it("toglie i file importati, lascia imports/ e le altre aziende; ripetibile", async () => {
    const orgId = "t8c-pulizia";
    const files = planned.files.map((f) => ({ ...f, mappedKey: mapKey(f.key, orgId) }));
    await uploadArchiveFiles(provider, built.zipPath, files);
    await provider.put(archiveKey(orgId), Buffer.from("zip"));
    const altra = "org/t8c-altra/signature.png";
    await provider.put(altra, Buffer.from("x"));
    const first = await removeImportedFiles(provider, orgId, files.map((x) => x.mappedKey));
    expect(first.deleted).toBe(files.length);
    const left: string[] = [];
    for await (const k of provider.listKeys(`org/${orgId}/`)) left.push(k);
    expect(left).toEqual([archiveKey(orgId)]);
    expect(await provider.get(altra)).toBeInstanceOf(Buffer);
    // Ripetibile: una seconda volta non fallisce e non tocca altro.
    await removeImportedFiles(provider, orgId, files.map((x) => x.mappedKey));
    expect(await provider.get(altra)).toBeInstanceOf(Buffer);
  });

  it("non tocca un file dell'utente sotto il prefisso ne' chiavi fuori dall'azienda", async () => {
    const orgId = "t8c-utente";
    await provider.put(`org/${orgId}/files/utente.txt`, Buffer.from("u"));
    await provider.put(`org/${orgId}/files/job.txt`, Buffer.from("j"));
    await provider.put("org/t8c-estranea/files/x.txt", Buffer.from("x"));
    const r = await removeImportedFiles(provider, orgId, [`org/${orgId}/files/job.txt`, "org/t8c-estranea/files/x.txt"]);
    expect(r.deleted).toBe(1);
    expect(await provider.get(`org/${orgId}/files/utente.txt`)).toBeInstanceOf(Buffer);
    expect(await provider.get("org/t8c-estranea/files/x.txt")).toBeInstanceOf(Buffer);
  });

  it("rifiuta un id azienda con caratteri strani", async () => {
    await expect(removeImportedFiles(provider, "../x", [])).rejects.toThrow();
    await expect(removeImportedFiles(provider, "", [])).rejects.toThrow();
  });

  it("finishImportStorage fa rileggere lo spazio degli allegati importati", async () => {
    const { orgId, userId } = await newOrg("spazio");
    const map = (k: string) => mapKey(k, orgId);
    const files = planned.files.map((f) => ({ ...f, mappedKey: map(f.key) }));
    await uploadArchiveFiles(provider, built.zipPath, files);
    expect(await getStorageUsedBytes(orgId)).toBe(0);
    await importIntoOrganization({
      organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest, mapStorageKey: map, storageBackend: provider.backend,
    });
    expect(await getStorageUsedBytes(orgId)).toBe(0);
    finishImportStorage(orgId);
    expect(await getStorageUsedBytes(orgId)).toBeGreaterThan(0);
  }, 120_000);
});
