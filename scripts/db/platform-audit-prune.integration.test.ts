import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import { LocalFileStorageProvider } from "@/lib/storage/local";
// @ts-expect-error modulo .mjs senza tipi
import { prunePlatformRegistries } from "../platform-audit-prune.mjs";

/** platform-audit-prune.mjs sul database di prova (proprietario), con lo storage locale su una cartella temporanea. */
const P = `zinteg-prune-${Math.random().toString(36).slice(2, 8)}-`;
const now = new Date("2026-10-21T12:00:00Z");
const months = (n: number) => new Date(Date.UTC(2026, 9 - n, 21));
let dir = "";
let storage: LocalFileStorageProvider;
let db: pg.Client;

const store = () => ({
  listKeys: (prefix: string) => storage.listKeys(prefix),
  get: (key: string) => storage.get(key),
  delete: async (key: string) => void (await storage.deleteMany([key])),
});

async function event(name: string, at: Date) {
  await storage.put(`platform/erasures/${P}${name}.json`, Buffer.from(JSON.stringify({ kind: "organization", id: `${P}${name}`, at: at.toISOString() })), "application/json");
}

async function seed() {
  await platformDb.platformAuditLog.createMany({
    data: [
      { id: `${P}audit-old`, createdAt: months(25), action: "test", entityType: "Organization", entityId: `${P}x` },
      { id: `${P}audit-new`, createdAt: months(23), action: "test", entityType: "Organization", entityId: `${P}x` },
    ],
  });
  const base = { origin: "owner", requestedAt: months(26), scheduledFor: months(26), previousStatus: "active" as const };
  await platformDb.organizationDeletion.createMany({
    data: [
      { ...base, organizationId: `${P}del-old`, state: "done", completedAt: months(25) },
      { ...base, organizationId: `${P}del-new`, state: "done", completedAt: months(23) },
      { ...base, organizationId: `${P}del-sched`, state: "scheduled" },
    ],
  });
  await event("ev-old", months(25));
  await event("ev-new", months(23));
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "prune-"));
  storage = new LocalFileStorageProvider(dir);
  db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
});

afterAll(async () => {
  await db.query(`DELETE FROM "PlatformAuditLog" WHERE "id" LIKE $1`, [`${P}%`]);
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { startsWith: P } } });
  await db.end();
  await rm(dir, { recursive: true, force: true });
  await disconnectDb();
});

describe("platform-audit-prune", () => {
  it("senza la conferma il comando non fa niente", async () => {
    await seed();
    const env = { ...process.env, HUB_PLATFORM_ADMIN_CONFIRM: "" };
    expect(() => execFileSync(process.execPath, ["scripts/platform-audit-prune.mjs"], { env, stdio: "pipe" })).toThrow(/Rifiuto di procedere/);
    expect(await platformDb.platformAuditLog.count({ where: { id: { startsWith: P } } })).toBe(2);
    expect(await platformDb.organizationDeletion.count({ where: { organizationId: { startsWith: P } } })).toBe(3);
  });

  it("toglie solo il vecchio: audit, cancellazioni done ed eventi", async () => {
    const r = await prunePlatformRegistries(db, store(), { now, log: () => {} });
    expect(r.audit).toBeGreaterThanOrEqual(1);
    expect(await platformDb.platformAuditLog.findUnique({ where: { id: `${P}audit-old` } })).toBeNull();
    expect(await platformDb.platformAuditLog.findUnique({ where: { id: `${P}audit-new` } })).not.toBeNull();
    expect(await platformDb.organizationDeletion.findUnique({ where: { organizationId: `${P}del-old` } })).toBeNull();
    expect(await platformDb.organizationDeletion.findUnique({ where: { organizationId: `${P}del-new` } })).not.toBeNull();
    expect(await platformDb.organizationDeletion.findUnique({ where: { organizationId: `${P}del-sched` } })).not.toBeNull();
    const keys: string[] = [];
    for await (const k of storage.listKeys("platform/erasures/")) keys.push(k);
    expect(keys).toEqual([`platform/erasures/${P}ev-new.json`]);
  });
});
