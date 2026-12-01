import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import yauzl from "yauzl";
import { connect, q } from "@/modules/exports/export.scratch";
import { planTables } from "@/modules/exports/export.tables";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { importIntoOrganization } from "./import.copy";
import { withImportTransaction } from "./import.tx";
import { listMigrations } from "./import.migrations";
import { EXCLUDED_FROM_IMPORT } from "./import.rewrite";
import { createImportScratch, dropImportScratch, restoreDump, upgradeScratch, type ImportScratch } from "./import.scratch";

/** Richiede i quattro DATABASE_URL* e PG_BIN_DIR. Aziende, utenti e temporanei di prova si tolgono sempre. */
const suffix = `${Date.now()}`;
const temps: string[] = [];
const scratches: string[] = [];
const orgs: string[] = [];
const userIds: string[] = [];
let scratch: ImportScratch;
let manifest: { ownerId: string | null };

async function platform() {
  return connect(process.env.DATABASE_URL_PLATFORM || process.env.DATABASE_URL!);
}
async function superuser() {
  return connect(process.env.DATABASE_URL!);
}

async function newOrg(tag: string): Promise<{ orgId: string; userId: string }> {
  const orgId = `t7b-org-${tag}-${suffix}`;
  const userId = `t7b-user-${tag}-${suffix}`;
  const c = await platform();
  try {
    await c.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'Prova 7b', now())`, [orgId]);
    orgs.push(orgId);
    await c.query(`INSERT INTO "User" (id, email, name, "updatedAt") VALUES ($1, $2, 'Reale', now())`, [userId, `${userId}@test.it`]);
    userIds.push(userId);
    await c.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'owner', now())`, [
      `${userId}-m`, orgId, userId,
    ]);
    await c.query(`INSERT INTO "OrganizationSettings" ("organizationId", "updatedAt") VALUES ($1, now())`, [orgId]);
  } finally {
    await c.end();
  }
  return { orgId, userId };
}

async function count(table: string, orgId: string): Promise<number> {
  const c = await superuser();
  try {
    return Number((await c.query(`SELECT count(*)::int AS n FROM public.${q(table)} WHERE "organizationId" = $1`, [orgId])).rows[0].n);
  } finally {
    await c.end();
  }
}
async function rows(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const c = await superuser();
  try {
    return (await c.query(sql, params)).rows;
  } finally {
    await c.end();
  }
}

async function snapshot(orgId: string): Promise<Record<string, number>> {
  const s = await connect(scratch.url);
  let tables: string[];
  try {
    tables = (await planTables(s)).filter((p) => p.kind === "organization").map((p) => p.table);
  } finally {
    await s.end();
  }
  const out: Record<string, number> = {};
  for (const t of tables) out[t] = await count(t, orgId);
  return out;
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
  const dir = await mkdtemp(join(tmpdir(), "import-copy-test-"));
  temps.push(dir);
  const r = await buildDesktopArchive({ extraUsers: true, outPath: join(dir, "a.zip") });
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
  scratch = await createImportScratch(`copy${suffix}`);
  scratches.push(scratch.name);
  await restoreDump(scratch, dump);
  await upgradeScratch(scratch, await listMigrations());
  manifest = { ownerId: (r.manifest.ownerId as string | null) ?? null };
}, 480_000);

/** Gli id dell archivio si tengono: tra un test e l altro si tolgono le righe importate (da superuser). */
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

async function importAndCheck(tag: string) {
  const { orgId, userId } = await newOrg(tag);
  const other = await newOrg(`${tag}-b`);
  const beforeB = await snapshot(other.orgId);
  const result = await importIntoOrganization({ organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest });

  // ogni tabella copiata: conteggio uguale al temporaneo
  const s = await connect(scratch.url);
  try {
    for (const [table, n] of Object.entries(result.counts)) {
      const src = Number((await s.query(`SELECT count(*)::int AS n FROM public.${q(table)}`)).rows[0].n);
      expect(n, table).toBe(src);
      expect(await count(table, orgId), table).toBe(src);
    }
    expect(Object.keys(result.counts).some((t) => t in EXCLUDED_FROM_IMPORT)).toBe(false);
    // numeri identici e utente mappato
    const srcInv = (await s.query(`SELECT number FROM "Invoice" ORDER BY number`)).rows.map((r) => r.number);
    const dstInv = await rows(`SELECT number, "issuedByUserId" FROM "Invoice" WHERE "organizationId" = $1 ORDER BY number`, [orgId]);
    expect(dstInv.map((r) => r.number)).toEqual(srcInv);
    expect(dstInv.length).toBeGreaterThan(0);
    expect(dstInv.every((r) => r.issuedByUserId === userId)).toBe(true);
    const srcQ = (await s.query(`SELECT number FROM "Quote" ORDER BY number`)).rows.map((r) => r.number);
    const dstQ = (await rows(`SELECT number FROM "Quote" WHERE "organizationId" = $1 ORDER BY number`, [orgId])).map((r) => r.number);
    expect(dstQ).toEqual(srcQ);
    // impostazioni e membership fuse
    const srcSet = (await s.query(`SELECT "invoiceNextSequence", "invoiceCurrentYear", "brandLogoStorageKey" FROM "OrganizationSettings" LIMIT 1`)).rows[0];
    const dstSet = (
      await rows(`SELECT "invoiceNextSequence", "invoiceCurrentYear", "brandLogoStorageKey" FROM "OrganizationSettings" WHERE "organizationId" = $1`, [orgId])
    )[0];
    expect(dstSet).toEqual(srcSet);
    expect(dstSet.invoiceNextSequence).toBe(4);
    const srcM = (await s.query(`SELECT "invoiceNextSequence" FROM "Membership" WHERE "userId" = 'local-owner'`)).rows[0];
    const dstM = (
      await rows(`SELECT id, "invoiceNextSequence", role FROM "Membership" WHERE "organizationId" = $1 AND "userId" = $2`, [orgId, userId])
    )[0];
    expect(dstM.invoiceNextSequence).toBe(srcM.invoiceNextSequence);
    expect(dstM.id).toBe(`${userId}-m`);
    expect(dstM.role).toBe("owner");
  } finally {
    await s.end();
  }
  // B intatta
  expect(await snapshot(other.orgId)).toEqual(beforeB);
  await checkSecretsAndUsers(orgId, result.warnings);
}

/** Segreti del desktop e utenti importati (task 7c). */
async function checkSecretsAndUsers(orgId: string, warnings: string[]): Promise<void> {
  const share = (await rows(`SELECT "passwordHash", "publicToken" FROM "FileShare" WHERE "organizationId" = $1`, [orgId]))[0];
  expect(share.passwordHash).toBe("$2a$10$fixturehashfixturehashfixturehashfixturehashfixtur");
  expect(share.publicToken).not.toBe("desktop-token-share-000000000001");
  expect(String(share.publicToken)).toHaveLength("desktop-token-share-000000000001".length);
  const mail = (await rows(`SELECT "encryptedPassword", "syncEnabled" FROM "EmailAccount" WHERE "organizationId" = $1`, [orgId]))[0];
  expect(mail.encryptedPassword).toBe("");
  expect(mail.syncEnabled).toBe(false);
  expect(warnings.some((w) => w.includes("casella email da ricollegare"))).toBe(true);

  const imported = await rows(`SELECT email, "isActive", "passwordHash" FROM "User" WHERE email LIKE '%@import.invalid'`);
  expect(imported.length).toBeGreaterThan(0);
  for (const u of imported) {
    expect(u.isActive).toBe(false);
    expect(u.passwordHash).toBeNull();
  }
  const real = await rows(`SELECT 1 FROM "User" WHERE email = ANY($1)`, [["maria.rossi@esempio.it", "titolare@esempio.it", "local-owner@esempio.it"]]);
  expect(real).toHaveLength(0);
}

describe("importIntoOrganization", () => {
  it("RLS accesa: copia, numeri identici, B intatta", async () => {
    await importAndCheck("rls");
  }, 120_000);

  it("RLS spenta: stesso esito", async () => {
    await withRlsOff(() => importAndCheck("norls"));
  }, 120_000);

  it("errore a meta' delle tabelle: ROLLBACK, azienda vuota e nessun utente nuovo", async () => {
    const { orgId, userId } = await newOrg("fail");
    const usersBefore = Number((await rows(`SELECT count(*)::int AS n FROM "User"`))[0].n);
    await expect(
      importIntoOrganization({
        organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest,
        afterTable: (_t, i) => {
          if (i === 10) throw new Error("errore forzato");
        },
      }),
    ).rejects.toThrow("errore forzato");
    const snap = await snapshot(orgId);
    for (const [t, n] of Object.entries(snap)) {
      const allowed = t === "OrganizationSettings" || t === "Membership" ? 1 : 0;
      expect(n, t).toBe(allowed);
    }
    expect(Number((await rows(`SELECT count(*)::int AS n FROM "User"`))[0].n)).toBe(usersBefore);
    // l'azienda era vuota davvero: si importa al secondo colpo
    const ok = await importIntoOrganization({ organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest });
    expect(Object.keys(ok.counts).length).toBeGreaterThan(0);
  }, 120_000);

  it("azienda non vuota: rifiutata", async () => {
    const { orgId, userId } = await newOrg("full");
    const c = await platform();
    await c.query(`INSERT INTO "Client" (id, "organizationId", name, "updatedAt") VALUES ($1, $2, 'x', now())`, [`t7b-c-${suffix}`, orgId]);
    await c.end();
    await expect(
      importIntoOrganization({ organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest }),
    ).rejects.toMatchObject({ importCode: "organization-not-empty" });
  }, 120_000);

  it("riga persa durante la copia: la verifica fallisce con corrupt, azienda vuota e nessun utente nuovo", async () => {
    const { orgId, userId } = await newOrg("lost");
    const usersBefore = Number((await rows(`SELECT count(*)::int AS n FROM "User"`))[0].n);
    // QuotePdf: nessuna tabella la referenzia (catalogo FK), quindi la cancellazione non rompe le copie successive.
    await expect(
      importIntoOrganization({
        organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest,
        afterTable: async (table, _i, tx) => {
          if (table !== "QuotePdf") return;
          const r = await tx.client.query(`DELETE FROM "QuotePdf" WHERE ctid = (SELECT ctid FROM "QuotePdf" WHERE "organizationId" = $1 LIMIT 1)`, [orgId]);
          expect(r.rowCount).toBe(1);
        },
      }),
    ).rejects.toMatchObject({ importCode: "corrupt" });
    const snap = await snapshot(orgId);
    for (const [t, n] of Object.entries(snap)) expect(n, t).toBe(t === "OrganizationSettings" || t === "Membership" ? 1 : 0);
    expect(Number((await rows(`SELECT count(*)::int AS n FROM "User"`))[0].n)).toBe(usersBefore);
  }, 120_000);

  /** Modifica il temporaneo (con le FK spente) e lo ripristina sempre; le righe aggiunte si tolgono con `undo`. */
  async function withScratchEdit(edit: string[], undo: string[], fn: () => Promise<void>): Promise<void> {
    const run = async (sqls: string[]) => {
      // il ruolo del temporaneo non puo' spegnere le FK: si entra come superuser sullo stesso database
      const su = new URL(process.env.DATABASE_URL!);
      const u = new URL(scratch.url);
      u.username = su.username;
      u.password = su.password;
      const c = await connect(u.toString());
      try {
        await c.query("BEGIN");
        await c.query("SET LOCAL session_replication_role = replica");
        for (const sql of sqls) await c.query(sql);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK").catch(() => undefined);
        throw e;
      } finally {
        await c.end();
      }
    };
    await run(edit);
    try {
      await fn();
    } finally {
      await run(undo);
    }
  }

  it("id utente sconosciuto: NULL con avviso; impostazioni, interruttore MCP e conti dell'owner", async () => {
    const { orgId, userId } = await newOrg("f3");
    const s2 = await connect(scratch.url);
    let client: { id: string; createdById: string | null };
    let oldSet: Record<string, unknown>;
    try {
      client = (await s2.query(`SELECT id, "createdById" FROM "Client" ORDER BY id LIMIT 1`)).rows[0];
      oldSet = (await s2.query(`SELECT "mcpEnabled", "timezone", "updatedById" FROM "OrganizationSettings" LIMIT 1`)).rows[0];
    } finally {
      await s2.end();
    }
    const edit = [
      `UPDATE "Client" SET "createdById" = 'utente-di-un-altra-azienda' WHERE id = '${client.id}'`,
      `UPDATE "OrganizationSettings" SET "mcpEnabled" = true, "timezone" = 'Non/Esiste', "updatedById" = 'utente-di-un-altra-azienda'`,
      `INSERT INTO "MoneyAccount" (id, "organizationId", name, "ownerUserId", "updatedAt") VALUES ('f3-acc-altrui', 'default-organization', 'x', 'altro-utente', now()), ('f3-acc-azienda', 'default-organization', 'y', NULL, now())`,
      `UPDATE "Membership" SET "personalMainAccountId" = 'f3-acc-altrui', "companyMainAccountId" = 'f3-acc-azienda', "defaultMoneyAccountId" = 'inesistente' WHERE "userId" = 'local-owner'`,
    ];
    const undo = [
      `UPDATE "Client" SET "createdById" = ${client.createdById === null ? "NULL" : `'${client.createdById}'`} WHERE id = '${client.id}'`,
      `UPDATE "OrganizationSettings" SET "mcpEnabled" = ${oldSet.mcpEnabled ?? "NULL"}, "timezone" = '${oldSet.timezone}', "updatedById" = NULL`,
      `UPDATE "Membership" SET "personalMainAccountId" = NULL, "companyMainAccountId" = NULL, "defaultMoneyAccountId" = NULL WHERE "userId" = 'local-owner'`,
      `DELETE FROM "MoneyAccount" WHERE id IN ('f3-acc-altrui', 'f3-acc-azienda')`,
    ];
    await withScratchEdit(edit, undo, async () => {
      const result = await importIntoOrganization({ organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest });
      const c = (await rows(`SELECT "createdById" FROM "Client" WHERE id = $1 AND "organizationId" = $2`, [client.id, orgId]))[0];
      expect(c.createdById).toBeNull();
      expect(result.warnings.some((w) => w.startsWith("Client.createdById:"))).toBe(true);
      expect(result.warnings.join(" | ")).not.toContain("utente-di-un-altra-azienda");
      const set = (await rows(`SELECT "mcpEnabled", "timezone", "updatedById" FROM "OrganizationSettings" WHERE "organizationId" = $1`, [orgId]))[0];
      expect(set.mcpEnabled).not.toBe(true);
      expect(set.timezone).toBe("Europe/Rome");
      expect(set.updatedById).toBeNull();
      expect(result.warnings.some((w) => w.startsWith("OrganizationSettings.timezone"))).toBe(true);
      const m = (await rows(`SELECT "personalMainAccountId", "companyMainAccountId", "defaultMoneyAccountId" FROM "Membership" WHERE "organizationId" = $1 AND "userId" = $2`, [orgId, userId]))[0];
      expect(m.personalMainAccountId).toBeNull();
      expect(m.companyMainAccountId).toBe("f3-acc-azienda");
      expect(m.defaultMoneyAccountId).toBeNull();
    });
  }, 180_000);

  it("timestamp senza fuso e numeric arrivano identici (testo)", async () => {
    const { orgId, userId } = await newOrg("f3t");
    await importIntoOrganization({ organizationId: orgId, realUserId: userId, scratchUrl: scratch.url, manifest });
    const s2 = await connect(scratch.url);
    try {
      const src = (await s2.query(`SELECT id, "createdAt"::text AS c FROM "Client" ORDER BY id`)).rows;
      const dst = await rows(`SELECT id, "createdAt"::text AS c FROM "Client" WHERE "organizationId" = $1 ORDER BY id`, [orgId]);
      expect(dst).toEqual(src);
      const srcI = (await s2.query(`SELECT id, "totalAmount"::text AS t FROM "Invoice" ORDER BY id`)).rows;
      const dstI = await rows(`SELECT id, "totalAmount"::text AS t FROM "Invoice" WHERE "organizationId" = $1 ORDER BY id`, [orgId]);
      expect(dstI).toEqual(srcI);
    } finally {
      await s2.end();
    }
  }, 180_000);

  it("DATABASE_URL_PLATFORM senza DATABASE_URL_APP: la transazione non parte", async () => {
    // Il test imposta da se' la piattaforma: senza ruoli (RLS spenta) la variabile non esiste e la guardia non scatterebbe.
    const saved = process.env.DATABASE_URL_APP;
    const savedPlatform = process.env.DATABASE_URL_PLATFORM;
    process.env.DATABASE_URL_PLATFORM = savedPlatform?.trim() || process.env.DATABASE_URL;
    delete process.env.DATABASE_URL_APP;
    try {
      await expect(withImportTransaction("x", async () => 1)).rejects.toThrow(/DATABASE_URL_APP/);
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL_APP = saved;
      if (savedPlatform === undefined) delete process.env.DATABASE_URL_PLATFORM;
      else process.env.DATABASE_URL_PLATFORM = savedPlatform;
    }
  });

  // Il controllo "nessuna riga con un altro organizationId" non si provoca da un hook: la RLS impedisce di scrivere fuori dall'azienda corrente.
});
