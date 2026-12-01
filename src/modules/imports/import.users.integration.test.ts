import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import yauzl from "yauzl";
import { connect } from "@/modules/exports/export.scratch";
import { buildDesktopArchive, type DesktopArchiveOptions } from "@/tests/fixtures/desktop-archive";
import { listMigrations } from "./import.migrations";
import { createImportScratch, dropImportScratch, restoreDump, upgradeScratch, type ImportScratch } from "./import.scratch";
import { withImportTransaction } from "./import.tx";
import { buildUserMap, insertImportedUsers, mergeOwnerProfile, planUsers, type ArchiveProfile } from "./import.users";

/**
 * Richiede i quattro DATABASE_URL* e PG_BIN_DIR. Utenti, aziende di prova e temporanei si tolgono sempre.
 */
const suffix = `${Date.now()}`;
const temps: string[] = [];
const scratches: string[] = [];
const orgs: string[] = [];
const userIds: string[] = [];

type Archive = { scratch: ImportScratch; manifest: { ownerId: string | null } };

async function extractDump(opts: DesktopArchiveOptions): Promise<Archive> {
  const dir = await mkdtemp(join(tmpdir(), "import-users-test-"));
  temps.push(dir);
  const r = await buildDesktopArchive({ ...opts, outPath: join(dir, "a.zip") });
  const dump = join(dir, "dump.backup");
  await new Promise<void>((resolve, reject) => {
    yauzl.open(r.zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      zip.on("entry", (entry: yauzl.Entry) => {
        if (entry.fileName !== "dump.backup") return zip.readEntry();
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return reject(e);
          pipeline(stream, createWriteStream(dump)).then(() => resolve(), reject);
        });
      });
      zip.on("error", reject);
      zip.readEntry();
    });
  });
  const scratch = await createImportScratch(`users${scratches.length}${suffix}`);
  scratches.push(scratch.name);
  await restoreDump(scratch, dump);
  await upgradeScratch(scratch, await listMigrations());
  return { scratch, manifest: { ownerId: (r.manifest.ownerId as string | null) ?? null } };
}

async function platform() {
  return connect(process.env.DATABASE_URL_PLATFORM || process.env.DATABASE_URL!);
}

/** Azienda di prova con il suo owner reale. */
async function newOrg(tag: string, profile?: Record<string, string | null>): Promise<{ orgId: string; userId: string }> {
  const orgId = `t7a-org-${tag}-${suffix}`;
  const userId = `t7a-user-${tag}-${suffix}`;
  const c = await platform();
  try {
    await c.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'Prova 7a', now())`, [orgId]);
    orgs.push(orgId);
    await c.query(`INSERT INTO "User" (id, email, name, "updatedAt") VALUES ($1, $2, 'Reale', now())`, [userId, `${userId}@test.it`]);
    userIds.push(userId);
    await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'owner', now())`, [
      `${userId}-m`, orgId, userId,
    ]);
    if (profile) {
      await c.query(
        `INSERT INTO "UserProfile" (id, "userId", "firstName", "lastName", "displayName", "signatureStorageKey", "signatureMimeType", "signatureUrl", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
        [`${userId}-p`, userId, profile.firstName ?? null, profile.lastName ?? null, profile.displayName ?? null,
          profile.key ?? null, profile.mime ?? null, profile.url ?? null],
      );
    }
  } finally {
    await c.end();
  }
  return { orgId, userId };
}

async function q1<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const c = await platform();
  try {
    return (await c.query(sql, params)).rows as T[];
  } finally {
    await c.end();
  }
}

const EMPTY_PROFILE: ArchiveProfile = {
  firstName: null, lastName: null, displayName: null, discordUserId: null, googleCalendarEmail: null,
  preferredTheme: null, signatureStorageKey: null, signatureMimeType: null,
};

let withLookalike: Archive;
let ownerNull: Archive;

beforeAll(async () => {
  withLookalike = await extractDump({ extraUsers: true, emailWithLocalOwner: true });
  ownerNull = await extractDump({ ownerIdNull: true });
}, 480_000);

afterAll(async () => {
  const c = await platform();
  try {
    await c.query(`DELETE FROM "UserProfile" WHERE "userId" = ANY($1)`, [userIds]);
    await c.query(`DELETE FROM "Membership" WHERE "organizationId" = ANY($1)`, [orgs]);
    await c.query(`DELETE FROM "Client" WHERE "organizationId" = ANY($1)`, [orgs]);
    await c.query(`DELETE FROM "User" WHERE id = ANY($1)`, [userIds]);
    await c.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [orgs]);
  } finally {
    await c.end();
  }
  for (const n of scratches) await dropImportScratch(n).catch(() => undefined);
  for (const d of temps) await rm(d, { recursive: true, force: true }).catch(() => undefined);
}, 120_000);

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

describe("piano e mappa degli utenti", () => {
  it("l'owner e' local-owner; l'omonimo per email non e' mappato sull'utente reale", async () => {
    const plan = await planUsers(withLookalike.scratch.url, withLookalike.manifest);
    expect(plan.ownerArchiveId).toBe("local-owner");
    expect(plan.others.find((u) => u.id === "lookalike-1")).toBeTruthy();
    const map = buildUserMap(plan, "real-1");
    expect(map.get("local-owner")).toBe("real-1");
    expect(map.get("lookalike-1")).not.toBe("real-1");
    expect(new Set(map.values()).size).toBe(map.size);
  });

  it("ownerId nullo ricade sul membership owner", async () => {
    const plan = await planUsers(ownerNull.scratch.url, ownerNull.manifest);
    expect(ownerNull.manifest.ownerId).toBeNull();
    expect(plan.ownerArchiveId).toBe("local-owner");
  });
});

describe("transazione di copia", () => {
  it.skipIf(!process.env.DATABASE_URL_APP?.trim())("RLS accesa: hub_platform passa a hub_app e la RLS blocca un'altra azienda", async () => {
    const { orgId } = await newOrg("rls");
    const other = await newOrg("rls-other");
    await withImportTransaction(orgId, async (tx) => {
      expect((await tx.client.query("SELECT current_user AS u")).rows[0].u).toBe("hub_platform");
      await tx.asApp();
      expect((await tx.client.query("SELECT current_user AS u")).rows[0].u).toBe("hub_app");
      expect(() => tx.platformWrite()).toThrow();
      await tx.client.query("SAVEPOINT s");
      await expect(
        tx.client.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ('t7a-c-bad', $1, 'x', now())`, [other.orgId]),
      ).rejects.toThrow(/row-level security/);
      await tx.client.query("ROLLBACK TO SAVEPOINT s");
      await tx.client.query(`INSERT INTO "Client" (id, name, "updatedAt") VALUES ('t7a-c-ok', 'ok', now())`);
    });
    const rows = await q1(`SELECT "organizationId" FROM "Client" WHERE id = 't7a-c-ok'`);
    expect(rows[0]).toEqual({ organizationId: orgId });
  });

  it("utenti .invalid senza password, email vere assenti, profilo fuso solo nei vuoti", async () => {
    const { orgId, userId } = await newOrg("full", { firstName: "Mario", key: "org/x/signature-real.png", mime: "image/png", url: "/real" });
    const plan = await planUsers(withLookalike.scratch.url, withLookalike.manifest);
    const map = buildUserMap(plan, userId);
    for (const v of map.values()) userIds.push(v);
    await withImportTransaction(orgId, async (tx) => {
      await insertImportedUsers(tx.client, plan.others, map);
      await mergeOwnerProfile(tx.client, userId, {
        ...EMPTY_PROFILE, firstName: "Archivio", lastName: "Cognome",
        signatureStorageKey: "org/a/signature-arch.png", signatureMimeType: "image/png",
      });
      await tx.asApp();
    });
    const created = await q1<{ email: string; passwordHash: string | null; erasedFromOrganizationId: string | null }>(
      `SELECT email, "passwordHash", "erasedFromOrganizationId" FROM "User" WHERE id = ANY($1) AND id <> $2`,
      [[...map.values()], userId],
    );
    expect(created.length).toBe(plan.others.length);
    for (const u of created) {
      expect(u.email).toMatch(/^[^A-Z]+@import\.invalid$/);
      expect(u.passwordHash).toBeNull();
      expect(u.erasedFromOrganizationId).toBeNull();
    }
    const real = await q1(`SELECT count(*)::int AS n FROM "User" WHERE email IN ('maria.rossi@esempio.it','local-owner@esempio.it')`);
    expect(real[0]).toEqual({ n: 0 });
    const p = await q1<Record<string, string | null>>(`SELECT * FROM "UserProfile" WHERE "userId" = $1`, [userId]);
    expect(p[0].firstName).toBe("Mario");
    expect(p[0].lastName).toBe("Cognome");
    expect(p[0].signatureStorageKey).toBe("org/x/signature-real.png");
    expect(p[0].signatureUrl).toBe("/real");
  });

  it("firma dell'archivio copiata se il reale non ne ha, con indirizzo sull'id reale", async () => {
    const { orgId, userId } = await newOrg("sig", { firstName: "Mario" });
    await withImportTransaction(orgId, async (tx) => {
      await mergeOwnerProfile(tx.client, userId, {
        ...EMPTY_PROFILE, signatureStorageKey: "org/a/signature-abc.png", signatureMimeType: "image/png",
      });
    });
    const p = await q1<Record<string, string | null>>(`SELECT * FROM "UserProfile" WHERE "userId" = $1`, [userId]);
    expect(p[0].signatureStorageKey).toBe("org/a/signature-abc.png");
    expect(p[0].signatureUrl).toBe(`/api/v1/users/${userId}/signature?v=abc`);
  });

  it("atomicita': un errore dopo insertImportedUsers non lascia nessun User", async () => {
    const { orgId, userId } = await newOrg("atom", { firstName: "Mario" });
    const plan = await planUsers(withLookalike.scratch.url, withLookalike.manifest);
    const map = buildUserMap(plan, userId);
    for (const v of map.values()) userIds.push(v);
    await expect(
      withImportTransaction(orgId, async (tx) => {
        await insertImportedUsers(tx.client, plan.others, map);
        await mergeOwnerProfile(tx.client, userId, { ...EMPTY_PROFILE, lastName: "Nuovo" });
        throw new Error("interrotto");
      }),
    ).rejects.toThrow("interrotto");
    const left = await q1(`SELECT count(*)::int AS n FROM "User" WHERE id = ANY($1) AND id <> $2`, [[...map.values()], userId]);
    expect(left[0]).toEqual({ n: 0 });
    const p = await q1<{ lastName: string | null }>(`SELECT "lastName" FROM "UserProfile" WHERE "userId" = $1`, [userId]);
    expect(p[0].lastName).toBeNull();
  });

  it("RLS spenta (senza DATABASE_URL_APP e DATABASE_URL_PLATFORM): la stessa transazione funziona e annulla", async () => {
    const { orgId, userId } = await newOrg("off");
    const plan = await planUsers(withLookalike.scratch.url, withLookalike.manifest);
    const map = buildUserMap(plan, userId);
    for (const v of map.values()) userIds.push(v);
    await withRlsOff(() =>
      withImportTransaction(orgId, async (tx) => {
        await insertImportedUsers(tx.client, plan.others, map);
        await tx.asApp();
        await tx.client.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ('t7a-c-off', $1, 'off', now())`, [orgId]);
      }),
    );
    const n = await q1(`SELECT count(*)::int AS n FROM "User" WHERE id = ANY($1) AND id <> $2`, [[...map.values()], userId]);
    expect(n[0]).toEqual({ n: plan.others.length });

    const dupId = `t7a-dup-${suffix}`;
    userIds.push(dupId);
    await expect(
      withRlsOff(() =>
        withImportTransaction(orgId, async (tx) => {
          await insertImportedUsers(tx.client, plan.others.slice(0, 1), new Map([[plan.others[0].id, dupId]]));
          throw new Error("stop");
        }),
      ),
    ).rejects.toThrow("stop");
    expect((await q1(`SELECT count(*)::int AS n FROM "User" WHERE id = $1`, [dupId]))[0]).toEqual({ n: 0 });
  });
});
