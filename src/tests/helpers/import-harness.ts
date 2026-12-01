import { copyFile, mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";

/**
 * Preparazione comune delle suite di integrazione dell'importatore: aziende di prova con owner
 * (come la registrazione), storage locale su una cartella temporanea, creazione dei job.
 * Richiede i quattro DATABASE_URL* e PG_BIN_DIR.
 */
export function createImportHarness(prefix: string) {
  const suffix = `${Date.now()}`;
  const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
  const orgs: string[] = [];
  const userId = `${prefix}-user-${suffix}`;
  let seq = 0;
  const h = {
    suffix,
    owner,
    orgs,
    userId,
    base: "",
    storeRoot: "",
    storage: undefined as unknown as LocalFileStorageProvider,
    nextSeq: () => seq++,
    /** Utenti `@import.invalid` gia' presenti all'avvio dell'esecuzione: non sono di questa esecuzione e non si toccano. */
    baselineUsers: new Set<string>(),
  };

  async function newOrg(): Promise<string> {
    const id = `${prefix}-org-${suffix}-${seq++}`;
    orgs.push(id);
    await owner.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'ZFull', now())`, [id]);
    await owner.query(
      `INSERT INTO "Subscription" (id, "organizationId", "planId", status, "storageLimitBytesOverride", "userLimitOverride", "updatedAt")
       SELECT $1, $2, p.id, 'active', -1, -1, now() FROM "Plan" p WHERE p.key = 'team'`,
      [`sub-${id}`, id],
    );
    await owner.query(`INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'owner', now())`, [`${id}-m`, id, userId]);
    await owner.query(`INSERT INTO "OrganizationSettings" ("organizationId", "updatedAt") VALUES ($1, now())`, [id]);
    invalidateEntitlements(id);
    return id;
  }

  async function newJob(org: string, zipPath: string): Promise<{ id: string; key: string }> {
    const id = `${prefix}-job-${suffix}-${seq++}`;
    const key = `org/${org}/imports/${id}.zip`;
    await mkdir(path.dirname(path.join(h.storeRoot, key)), { recursive: true });
    await copyFile(zipPath, path.join(h.storeRoot, key));
    const size = (await stat(path.join(h.storeRoot, key))).size;
    await owner.query(
      `INSERT INTO "ImportJob" (id, "organizationId", "requestedById", status, "archiveKey", "archiveSize") VALUES ($1, $2, $3, 'queued', $4, $5)`,
      [id, org, userId, key, size],
    );
    return { id, key };
  }

  const jobRow = async (id: string) => (await owner.query(`SELECT * FROM "ImportJob" WHERE id = $1`, [id])).rows[0];
  const importDatabases = async () => (await owner.query(`SELECT datname FROM pg_database WHERE datname LIKE 'hub\_import\_%'`)).rows.map((r) => r.datname);
  const exists = (key: string) => stat(path.join(h.storeRoot, key)).then(() => true, () => false);
  async function keysUnder(org: string): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string) => {
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else out.push(path.relative(h.storeRoot, p).split(path.sep).join("/"));
      }
    };
    await walk(path.join(h.storeRoot, "org", org));
    return out;
  }

  async function purge(final = false) {
    const tables = (
      await owner.query<{ t: string }>(
        `SELECT DISTINCT c.table_name AS t FROM information_schema.columns c
           JOIN pg_tables p ON p.tablename = c.table_name AND p.schemaname = 'public'
          WHERE c.table_schema = 'public' AND c.column_name = 'organizationId'`,
      )
    ).rows.map((r) => r.t);
    await owner.query("BEGIN");
    try {
      await owner.query("SET LOCAL session_replication_role = replica");
      // Solo gli utenti importati da questa esecuzione: quelli nati dopo l'avvio (gli importati non hanno Membership).
      const imported = (await owner.query<{ id: string }>(`SELECT id FROM "User" WHERE email LIKE '%@import.invalid'`)).rows
        .map((r) => r.id)
        .filter((id) => !h.baselineUsers.has(id));
      for (const t of tables) await owner.query(`DELETE FROM public."${t}" WHERE "organizationId" = ANY($1)`, [orgs]);
      await owner.query(`DELETE FROM "PlatformAuditLog" WHERE "organizationId" = ANY($1)`, [orgs]).catch(() => undefined);
      const mine = final ? userId : "";
      await owner.query(`DELETE FROM "UserProfile" WHERE "userId" IN (SELECT id FROM "User" WHERE id = $1 OR id = ANY($2))`, [mine, imported]);
      await owner.query(`DELETE FROM "User" WHERE id = $1 OR id = ANY($2)`, [mine, imported]);
      await owner.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [orgs]);
      orgs.length = 0;
      await owner.query("COMMIT");
    } catch (e) {
      await owner.query("ROLLBACK").catch(() => undefined);
      throw e;
    }
  }

  /** Da chiamare in beforeAll, prima di costruire gli archivi. */
  async function setup(): Promise<void> {
    h.base = await mkdtemp(path.join(tmpdir(), `${prefix}-`));
    process.env.HUB_IMPORT_TMP_DIR = path.join(h.base, "tmp");
    h.storeRoot = path.join(h.base, "store");
    h.storage = new LocalFileStorageProvider(h.storeRoot);
    await owner.connect();
    for (const r of (await owner.query<{ id: string }>(`SELECT id FROM "User" WHERE email LIKE '%@import.invalid'`)).rows) h.baselineUsers.add(r.id);
    await owner.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Reale', $2, now())`, [userId, `${userId}@test.it`]);
  }

  /** Da chiamare in afterAll. */
  async function teardown(): Promise<void> {
    await purge(true).catch((e) => console.error(e));
    await owner.end().catch(() => undefined);
    await rm(h.base, { recursive: true, force: true }).catch(() => undefined);
    delete process.env.HUB_IMPORT_TMP_DIR;
  }

  return Object.assign(h, { newOrg, newJob, jobRow, importDatabases, exists, keysUnder, purge, setup, teardown });
}
