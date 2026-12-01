import { spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import yauzl from "yauzl";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { eraseUser } from "@/modules/account-erasure/erase-user";
import { newCuid } from "@/tests/integration/cuid";
import { cleanExportFixtures, seedExportFixtures, seedPrivacyFixtures, type PrivacyFixtures, type SeedResult } from "@/tests/integration/export-seed";
import { runExportJob } from "./export.job";
import * as repo from "./export.repository";
import { planTables, type TablePlan } from "./export.tables";

/**
 * Un ex membro (utente anonimizzato, membership tolta, voci di registro con il suo userId) non rompe
 * l'esportazione: ne' con la RLS (chiave esterna di AuditLog.userId) ne' senza ruoli (utente "straniero" nel dump).
 * Servono `DATABASE_URL`, `DATABASE_URL_EXPORT` e `PG_BIN_DIR`.
 */
const env = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} mancante: il test non si salta in silenzio`);
  return v;
};

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let plan: TablePlan[] = [];
let seed: SeedResult;
let fx: PrivacyFixtures;
let tmp = "";
let storage: LocalFileStorageProvider;
let B = "";
const exMember = newCuid();
const inactive = newCuid();

/** Estrae `dump.backup` dallo zip e lo rende in SQL testuale con pg_restore. */
async function dumpSql(zip: string): Promise<string> {
  const target = path.join(tmp, "dump-letto.backup");
  await new Promise<void>((resolve, reject) => {
    yauzl.open(zip, { lazyEntries: true }, (error, z) => {
      if (error) return reject(error);
      z.on("error", reject);
      z.on("end", () => reject(new Error("dump.backup non trovato")));
      z.on("entry", (entry: yauzl.Entry) => {
        if (entry.fileName !== "dump.backup") return z.readEntry();
        z.openReadStream(entry, (err, stream) => {
          if (err) return reject(err);
          const out = createWriteStream(target);
          stream.pipe(out);
          out.on("finish", () => resolve());
          out.on("error", reject);
        });
      });
      z.readEntry();
    });
  });
  const bin = path.join(env("PG_BIN_DIR"), process.platform === "win32" ? "pg_restore.exe" : "pg_restore");
  const r = spawnSync(bin, ["--data-only", "-f", "-", target], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  expect(r.status).toBe(0);
  return r.stdout;
}

/** Le righe (campi separati da tab) del blocco COPY di una tabella, con i nomi delle colonne. */
function copyRows(sql: string, table: string): { cols: string[]; rows: string[][] } {
  const start = sql.indexOf(`COPY public."${table}" (`);
  if (start < 0) return { cols: [], rows: [] };
  const headEnd = sql.indexOf("\n", start);
  const head = sql.slice(start, headEnd);
  const cols = head.slice(head.indexOf("(") + 1, head.indexOf(")")).split(",").map((c) => c.trim().replace(/"/g, ""));
  const body = sql.slice(headEnd + 1, sql.indexOf("\n\\.\n", headEnd));
  return { cols, rows: body ? body.split("\n").map((l) => l.split("\t")) : [] };
}
const savedTmpDir = process.env.HUB_EXPORT_TMP_DIR;

beforeAll(async () => {
  env("DATABASE_URL_EXPORT");
  env("PG_BIN_DIR");
  tmp = await mkdtemp(path.join(tmpdir(), "qb-former-int-"));
  const work = path.join(tmp, "work");
  await mkdir(work, { recursive: true });
  process.env.HUB_EXPORT_TMP_DIR = work;
  storage = new LocalFileStorageProvider(path.join(tmp, "store"));
  await owner.connect();
  plan = await planTables(owner);
  seed = await seedExportFixtures(owner, plan);
  fx = await seedPrivacyFixtures(owner, seed);
  B = seed.orgB;

  // Un membro di B che esce: membership tolta a mano, poi anonimizzato come tombstone.
  await owner.query(`INSERT INTO "User" ("id", "name", "email", "updatedAt") VALUES ($1, 'Ex Membro', $2, now())`, [exMember, `${exMember}@test.local`]);
  await owner.query(`INSERT INTO "Membership" ("id", "organizationId", "userId", "role", "updatedAt") VALUES ($1, $2, $3, 'member', now())`, [`${exMember}-m`, B, exMember]);
  await owner.query(`DELETE FROM "UserModuleAccess" WHERE "membershipId" = $1`, [`${exMember}-m`]);
  await owner.query(`DELETE FROM "Membership" WHERE "id" = $1`, [`${exMember}-m`]);
  const result = await platformDb.$transaction((tx) => eraseUser(tx, exMember, "tombstone", { leavingOrganizationId: B }));
  expect(result.erased).toBe(true);
  // Un membro disattivato ma ancora membro: resta nell'archivio.
  await owner.query(`INSERT INTO "User" ("id", "name", "email", "isActive", "updatedAt") VALUES ($1, 'Disattivato', $2, false, now())`, [inactive, `${inactive}@test.local`]);
  await owner.query(`INSERT INTO "Membership" ("id", "organizationId", "userId", "role", "updatedAt") VALUES ($1, $2, $3, 'member', now())`, [`${inactive}-m`, B, inactive]);
  for (const n of [1, 2]) {
    await owner.query(
      `INSERT INTO "AuditLog" ("id", "organizationId", "userId", "action", "entityType", "entityId") VALUES ($1, $2, $3, 'task.update', 'Task', $4)`,
      [`${exMember}-a${n}`, B, exMember, `${seed.prefix}-ex-${n}`],
    );
  }
}, 300_000);

afterAll(async () => {
  await owner.query(`UPDATE "ExportJob" SET status = 'failed' WHERE "organizationId" = $1 AND status IN ('queued','running')`, [B]).catch(() => undefined);
  await owner.query(`DELETE FROM "AuditLog" WHERE "organizationId" = $1`, [B]).catch(() => undefined);
  await owner.query(`DELETE FROM "ExportJob" WHERE "organizationId" = $1`, [B]).catch(() => undefined);
  await cleanExportFixtures(owner, seed, plan).catch(() => undefined);
  await owner.query(`DELETE FROM "Membership" WHERE "id" = $1`, [`${inactive}-m`]).catch(() => undefined);
  await owner.query(`DELETE FROM "User" WHERE "id" = ANY($1)`, [[exMember, inactive]]).catch(() => undefined);
  await owner.end();
  if (savedTmpDir === undefined) delete process.env.HUB_EXPORT_TMP_DIR;
  else process.env.HUB_EXPORT_TMP_DIR = savedTmpDir;
  await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
}, 120_000);

describe("esportazione con un ex membro", () => {
  it("riesce, avvisa quante voci non hanno piu' autore; nel cloud l'autore resta", async () => {
    const job = await withOrganization(B, () => repo.createQueued(fx.O));
    if (!job) throw new Error("job non creato");
    await runExportJob(job.id, { organizationId: B, storage });

    const { rows } = await owner.query(`SELECT * FROM "ExportJob" WHERE id = $1`, [job.id]);
    expect(rows[0].error).toBeNull();
    expect(rows[0].status).toBe("ready");
    const warning = (rows[0].warnings as { kind: string; message: string }[]).find((w) => w.kind === "former_members");
    expect(warning?.message).toMatch(/^2 voci di registro di ex membri senza autore/);

    const zip = path.join(tmp, "ex-membro.zip");
    await pipeline(await storage.getStream(rows[0].archiveKey), createWriteStream(zip));
    // L'importabilita' dell'archivio e' coperta dai test di integrazione dell'importazione (import.end-to-end.integration.test.ts).

    // Nell'archivio le 2 voci ci sono, senza autore; l'ex membro non c'e', il disattivato si.
    const sql = await dumpSql(zip);
    const audit = copyRows(sql, "AuditLog");
    const entity = audit.cols.indexOf("entityId");
    const user = audit.cols.indexOf("userId");
    const mine = audit.rows.filter((r) => r[entity]?.startsWith(`${seed.prefix}-ex-`));
    expect(mine).toHaveLength(2);
    for (const r of mine) expect(r[user]).toBe(String.raw`\N`);
    const users = copyRows(sql, "User");
    const uid = users.cols.indexOf("id");
    expect(users.rows.some((r) => r[uid] === exMember)).toBe(false);
    expect(users.rows.some((r) => r[uid] === inactive)).toBe(true);

    // Nel cloud la voce di registro e' ancora dell'ex membro.
    const cloud = await owner.query(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "organizationId" = $1 AND "userId" = $2`, [B, exMember]);
    expect(cloud.rows[0].n).toBe(2);
  }, 300_000);
});
