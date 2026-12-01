import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { createImportHarness } from "@/tests/helpers/import-harness";
import { assertOrganizationEmpty } from "./import.empty";
import { cleanupImports, runImportJob } from "./import.job";

/** Giro completo per il percorso vero: zip nella chiave del job, job `queued`, runImportJob. Richiede i quattro DATABASE_URL* e PG_BIN_DIR. */
const h = createImportHarness("ze2e");
const { owner, jobRow, importDatabases, keysUnder, purge } = h;

vi.mock("@/lib/storage", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/storage")>();
  return { ...original, createStorageProvider: () => h.storage };
});

import { startImportUpload } from "./import.service";

const ORG_TABLES = ["Client", "Task", "Note", "Quote", "QuoteVersion", "QuotePdf", "Invoice", "Attachment"];
const MERGED = ["Organization", "User", "OrganizationSettings", "Membership", "UserProfile"];
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const ownerOf = (id: string): AuthUser => ({ id, role: "owner", isActive: true, via: "ui" }) as AuthUser;
const countUsers = async () => Number((await owner.query(`SELECT count(*) AS n FROM "User"`)).rows[0].n);
const countIn = async (table: string, org: string) =>
  Number((await owner.query(`SELECT count(*) AS n FROM "${table}" WHERE "organizationId" = $1`, [org])).rows[0].n);
const imported = async () =>
  (await owner.query<{ id: string; email: string; isActive: boolean }>(`SELECT id, email, "isActive" FROM "User" WHERE email LIKE '%@import.invalid' ORDER BY id`)).rows.filter((u) => !h.baselineUsers.has(u.id));
const user = async (id: string) => (await owner.query(`SELECT id, name, email, "isActive" FROM "User" WHERE id = $1`, [id])).rows[0];

let good: Awaited<ReturnType<typeof buildDesktopArchive>>;
let settingsExisted = true; // prudente: se il beforeAll cade prima di leggere la riga, afterAll non la cancella
let previousEnabled = false;
const bUser = `ze2e-bm-${h.suffix}`;

async function build(opts: Parameters<typeof buildDesktopArchive>[0] = {}) {
  return buildDesktopArchive({ ...opts, outPath: path.join(h.base, `a-${h.nextSeq()}.zip`) });
}

async function runDone(org: string, zipPath: string) {
  const { id } = await h.newJob(org, zipPath);
  await runImportJob(id, { storage: h.storage });
  const row = await jobRow(id);
  expect({ status: row.status, error: row.error }).toEqual({ status: "done", error: null });
  return row;
}

const importedFiles = async (org: string) => (await keysUnder(org)).filter((k) => !k.startsWith(`org/${org}/imports/`));

beforeAll(async () => {
  await h.setup();
  good = await build();
  const row = await owner.query(`SELECT "importEnabled" FROM "PlatformSettings" WHERE id = 'platform'`);
  settingsExisted = row.rowCount === 1;
  if (settingsExisted) previousEnabled = row.rows[0].importEnabled;
  else await owner.query(`INSERT INTO "PlatformSettings" (id, "updatedAt") VALUES ('platform', now())`);
  await owner.query(`UPDATE "PlatformSettings" SET "importEnabled" = true WHERE id = 'platform'`);
}, 300_000);

afterAll(async () => {
  if (settingsExisted) await owner.query(`UPDATE "PlatformSettings" SET "importEnabled" = $1 WHERE id = 'platform'`, [previousEnabled]);
  else await owner.query(`DELETE FROM "PlatformSettings" WHERE id = 'platform'`);
  await owner.query(`DELETE FROM "User" WHERE id = $1`, [bUser]).catch(() => undefined);
  await h.teardown();
}, 120_000);

describe("importazione: giro completo", () => {
  afterEach(() => purge());

  it("archivio vero: conteggi, file con gli stessi byte, numeri e totali, chiavi sotto org/<nuovo>/", async () => {
    const org = await h.newOrg();
    const row = await runDone(org, good.zipPath);
    for (const [table, n] of Object.entries(good.expected.tableCounts)) {
      if (MERGED.includes(table)) continue;
      expect(await countIn(table, org), table).toBe(n);
      expect(row.tableCounts[table], table).toBe(n);
    }
    expect(await countIn("Membership", org)).toBe(1);

    const actual = new Map<string, string>();
    for (const k of await importedFiles(org)) actual.set(sha(await readFile(path.join(h.storeRoot, k))), k);
    for (const [key, bytes] of Object.entries(good.expected.files)) {
      expect(actual.has(sha(bytes)), key).toBe(true);
      if (key.includes("signature")) continue;
      const mapped = key.startsWith("org/default-organization/") ? `org/${org}/${key.slice("org/default-organization/".length)}` : `org/${org}/${key}`;
      expect(actual.get(sha(bytes)), key).toBe(mapped);
    }

    const invoices = (await owner.query(`SELECT number, "totalAmount"::text AS total FROM "Invoice" WHERE "organizationId" = $1 ORDER BY number`, [org])).rows;
    expect(invoices).toEqual([1, 2, 3].map((n) => ({ number: `FT-2026-000${n}`, total: `${n * 100}.00` })));
    const quotes = (await owner.query(`SELECT number FROM "Quote" WHERE "organizationId" = $1 ORDER BY number`, [org])).rows.map((r) => r.number);
    expect(quotes).toEqual(["PRV-2026-0001", "PRV-2026-0002"]);

    const keys = [
      ...(await owner.query(`SELECT "storageKey" AS k FROM "QuotePdf" WHERE "organizationId" = $1`, [org])).rows,
      ...(await owner.query(`SELECT "storageKey" AS k FROM "Attachment" WHERE "organizationId" = $1`, [org])).rows,
      ...(await owner.query(`SELECT "brandLogoStorageKey" AS k FROM "OrganizationSettings" WHERE "organizationId" = $1`, [org])).rows,
      ...(await owner.query(`SELECT "signatureStorageKey" AS k FROM "UserProfile" WHERE "userId" = $1`, [h.userId])).rows,
    ]
      .map((r) => r.k as string | null)
      .filter((k): k is string => !!k);
    expect(keys.length).toBeGreaterThanOrEqual(5);
    for (const k of keys) expect(k.startsWith(`org/${org}/`), k).toBe(true);
    expect(await importDatabases()).toEqual([]);
  }, 300_000);

  // Il figlio si ferma da solo all'ingresso della fase (marcatore + riga PAUSED): niente attese a tempo, il kill arriva sempre dove si dice.
  async function killAt(id: string, phase: string): Promise<void> {
    const marker = path.join(h.base, `pause-${h.nextSeq()}.txt`);
    const child = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/tests/fixtures/run-import-child.ts", id, h.storeRoot, phase, marker], { stdio: ["ignore", "pipe", "ignore"], env: process.env });
    const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
    try {
      await new Promise<void>((resolve, reject) => {
        let out = "";
        child.stdout!.on("data", (d) => {
          out += String(d);
          if (out.includes("PAUSED")) resolve();
        });
        child.on("exit", () => reject(new Error("il figlio è uscito prima della pausa")));
      });
      expect(await readFile(marker, "utf8")).toBe(phase);
      child.kill("SIGKILL");
      await exited;
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  }

  for (const phase of ["file", "copia"] as const) {
    it(`processo ucciso all'ingresso di '${phase}' (prima del commit): cleanupImports, azienda vuota, nuovo job completo`, async () => {
      const org = await h.newOrg();
      const { id } = await h.newJob(org, good.zipPath);
      const usersBefore = await countUsers();
      await killAt(id, phase);
      const killed = await jobRow(id);
      expect({ status: killed.status, phase: killed.phase, committedAt: killed.committedAt }).toEqual({ status: "running", phase, committedAt: null });
      await cleanupImports({ storage: h.storage });
      expect(await jobRow(id)).toMatchObject({ status: "failed", error: "interrupted" });
      await withOrganization(org, () => assertOrganizationEmpty(prisma, org, h.storage));
      expect(await importedFiles(org)).toEqual([]);
      expect(await importDatabases()).toEqual([]);
      expect(await countUsers()).toBe(usersBefore);

      await runDone(org, good.zipPath);
      expect(await countIn("Client", org)).toBe(good.expected.tableCounts.Client);
    }, 420_000);
  }

  it("processo ucciso dopo il commit (ingresso di 'chiusura'): cleanupImports chiude done, righe e file restano", async () => {
    const org = await h.newOrg();
    const { id } = await h.newJob(org, good.zipPath);
    await killAt(id, "chiusura");
    const killed = await jobRow(id);
    expect(killed.status).toBe("running");
    expect(killed.committedAt).not.toBeNull();
    const clients = await countIn("Client", org);
    const files = await importedFiles(org);
    expect(clients).toBe(good.expected.tableCounts.Client);
    expect(files.length).toBeGreaterThan(0);
    await cleanupImports({ storage: h.storage });
    expect(await jobRow(id)).toMatchObject({ status: "done", error: null });
    expect(await countIn("Client", org)).toBe(clients);
    expect(await importedFiles(org)).toEqual(files);
    expect(await importDatabases()).toEqual([]);
  }, 420_000);

  it("azienda non vuota: startImportUpload rifiuta con organization-not-empty e non crea il job", async () => {
    const org = await h.newOrg();
    await owner.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ($1, $2, 'Gia qui', now())`, [`ze2e-c-${h.suffix}`, org]);
    await expect(
      withOrganization(org, () => startImportUpload(ownerOf(h.userId), { size: 1000, fileName: "a.zip" })),
    ).rejects.toMatchObject({ importCode: "organization-not-empty" });
    expect(Number((await owner.query(`SELECT count(*) AS n FROM "ImportJob" WHERE "organizationId" = $1`, [org])).rows[0].n)).toBe(0);
  }, 60_000);

  it("utente con email local-owner@: resta un altro utente inattivo; l'owner reale e il testo libero non cambiano", async () => {
    const archive = await build({ emailWithLocalOwner: true });
    const org = await h.newOrg();
    const before = await user(h.userId);
    await runDone(org, archive.zipPath);
    expect(await user(h.userId)).toEqual(before);
    const users = await imported();
    expect(users.length).toBeGreaterThanOrEqual(1);
    expect(users.every((u) => u.email.endsWith("@import.invalid") && !u.isActive)).toBe(true);
    expect((await owner.query(`SELECT 1 FROM "User" WHERE email = 'local-owner@esempio.it'`)).rowCount).toBe(0);
    const owners = (await owner.query(`SELECT "userId" FROM "Membership" WHERE "organizationId" = $1 AND role = 'owner'`, [org])).rows;
    expect(owners).toEqual([{ userId: h.userId }]);
    const text = "Riferimento: default-organization, contatto local-owner@esempio.it";
    expect((await owner.query(`SELECT notes FROM "Client" WHERE id = 'client-1' AND "organizationId" = $1`, [org])).rows[0].notes).toBe(text);
    expect((await owner.query(`SELECT content FROM "Note" WHERE id = 'note-1' AND "organizationId" = $1`, [org])).rows[0].content).toBe(text);
  }, 300_000);

  it("archivio nato dal cloud con un file mancante: ex membri inattivi con email .invalid, done con avviso", async () => {
    const archive = await build({ fromCloudExport: true, missingFile: true });
    const org = await h.newOrg();
    const row = await runDone(org, archive.zipPath);
    const users = await imported();
    expect(users).toHaveLength(3);
    expect(users.every((u) => !u.isActive && u.email.endsWith("@import.invalid"))).toBe(true);
    expect((await owner.query(`SELECT 1 FROM "User" WHERE email IN ('ex@esempio.it', 'maria.rossi@esempio.it')`)).rowCount).toBe(0);
    expect(JSON.stringify(row.warnings)).toMatch(/mancant/);
  }, 300_000);

  it("owner dell'archivio diverso da local-owner e ownerId nullo: l'owner va all'utente reale", async () => {
    const archive = await build({ ownerId: "titolare-cloud-1", ownerIdNull: true });
    const org = await h.newOrg();
    const usersBefore = await countUsers();
    await runDone(org, archive.zipPath);
    expect(await countUsers()).toBe(usersBefore);
    expect((await owner.query(`SELECT 1 FROM "User" WHERE id = 'titolare-cloud-1'`)).rowCount).toBe(0);
    expect((await owner.query(`SELECT DISTINCT "authorId" FROM "Note" WHERE "organizationId" = $1`, [org])).rows).toEqual([{ authorId: h.userId }]);
    expect((await owner.query(`SELECT DISTINCT "issuedByUserId" FROM "Quote" WHERE "organizationId" = $1`, [org])).rows).toEqual([{ issuedByUserId: h.userId }]);
  }, 300_000);

  it("due aziende: un membro di B non vede gli utenti importati in A e le righe e i file di B non cambiano", async () => {
    const a = await h.newOrg();
    const b = await h.newOrg();
    await owner.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Membro B', $2, now())`, [bUser, `${bUser}@test.it`]);
    await owner.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'member', now())`, [`${b}-bm`, b, bUser]);
    await owner.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ($1, $2, 'Cliente di B', now())`, [`ze2e-bc-${h.suffix}`, b]);
    const bKey = `org/${b}/files/b.txt`;
    await h.storage.put(bKey, Buffer.from("file di B"));
    const snapshot = async () => ({
      counts: await Promise.all([...ORG_TABLES, "Membership"].map((t) => countIn(t, b))),
      files: await keysUnder(b),
    });
    const before = await snapshot();

    const archive = await build({ extraUsers: true });
    await runDone(a, archive.zipPath);

    const ids = (await imported()).map((u) => u.id);
    expect(ids.length).toBeGreaterThanOrEqual(1);
    // La visibilita' degli utenti si regge sulla policy RLS: senza ruoli la si salta, il resto gira comunque.
    if (process.env.DATABASE_URL_APP?.trim()) {
      const seenFromB = await withOrganization(b, () => prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } }));
      expect(seenFromB).toEqual([]);
    }
    expect(await snapshot()).toEqual(before);
    expect(await h.exists(bKey)).toBe(true);
  }, 300_000);
});
