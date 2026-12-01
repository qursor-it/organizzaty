import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformDb } from "@/lib/db";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import pg from "pg";
import { exportDatabaseUrl } from "@/lib/db/rls-session";
import { parsePgUrl } from "@/lib/pg-tools";
import { scratchName } from "@/modules/exports/export.scratch";
import { runOrganizationDeletion } from "./org-deletion.engine";
import { existingDatabases } from "./org-deletion.repository";

/** Una azienda A da cancellare e una B per l'isolamento minimo, create dal test. Mai `default-organization`. */
const tag = `zfin${Date.now().toString(36)}`;
const PAST = new Date(Date.now() - 24 * 3600 * 1000);
let root = "";
let storage: LocalFileStorageProvider;
let originalRunEnabled = false;
const userIds: string[] = [];
const orgIds: string[] = [];

async function setRunEnabled(value: boolean) {
  await platformDb.platformSettings.upsert({
    where: { id: "platform" },
    create: { id: "platform", deletionRunEnabled: value },
    update: { deletionRunEnabled: value },
  });
}

async function makeUser(name: string) {
  const user = await platformDb.user.create({ data: { name, email: `${tag}-${name}@test.local`.toLowerCase() } });
  userIds.push(user.id);
  return user;
}

/** A (da cancellare) con owner solo di A, un utente di A e B con profilo, un tombstone di A; B con un cliente. */
async function seed() {
  const a = `${tag}-a-${orgIds.length}`;
  const b = `${tag}-b-${orgIds.length}`;
  orgIds.push(a, b);
  for (const id of [a, b]) await createTestOrganization({ data: { id, name: id } });
  const ownerA = await makeUser(`ownerA${orgIds.length}`);
  const shared = await makeUser(`shared${orgIds.length}`);
  const ownerB = await makeUser(`ownerB${orgIds.length}`);
  const tomb = await makeUser(`tomb${orgIds.length}`);
  await platformDb.user.update({ where: { id: tomb.id }, data: { erasedAt: new Date(), erasedFromOrganizationId: a, deletedAt: new Date() } });
  await platformDb.membership.create({ data: { organizationId: a, userId: ownerA.id, role: "owner" } });
  await platformDb.membership.create({ data: { organizationId: a, userId: shared.id } });
  await platformDb.membership.create({ data: { organizationId: b, userId: shared.id } });
  await platformDb.membership.create({ data: { organizationId: b, userId: ownerB.id, role: "owner" } });
  await platformDb.userProfile.create({ data: { userId: shared.id } });
  await platformDb.userProfile.create({ data: { userId: ownerA.id, signatureStorageKey: `legacy/${tag}/${a}/firma.png` } });
  await platformDb.client.createMany({ data: [1, 2, 3].map((i) => ({ organizationId: a, name: `CA${i}` })) });
  await platformDb.client.createMany({ data: [1, 2].map((i) => ({ organizationId: b, name: `CB${i}` })) });
  await storage.put(`org/${a}/f.txt`, Buffer.from("x"));
  await storage.put(`org/${b}/f.txt`, Buffer.from("x"));
  await platformDb.subscription.update({ where: { organizationId: a }, data: { status: "deleting" } });
  await platformDb.organizationDeletion.create({
    data: { organizationId: a, origin: "platform", requestedAt: PAST, scheduledFor: PAST, previousStatus: "active", state: "scheduled" },
  });
  return { a, b, ownerA, shared, ownerB, tomb };
}

const run = (id: string, testHooks: NonNullable<Parameters<typeof runOrganizationDeletion>[1]>["testHooks"] = {}, extra = {}) =>
  runOrganizationDeletion(id, { storage, testHooks, ...extra });

beforeAll(async () => {
  originalRunEnabled = (await platformDb.platformSettings.findUnique({ where: { id: "platform" } }))?.deletionRunEnabled ?? false;
  await setRunEnabled(true);
  root = await mkdtemp(path.join(tmpdir(), "org-final-"));
  storage = new LocalFileStorageProvider(root);
});

afterAll(async () => {
  await platformDb.client.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await platformDb.pendingStorageOp.deleteMany({ where: { OR: [{ key: { contains: tag } }, ...orgIds.map((id) => ({ key: { contains: id } }))] } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await setRunEnabled(originalRunEnabled);
  await rm(root, { recursive: true, force: true });
});

describe("runOrganizationDeletion: verifica e transazione finale", () => {
  it("cancella A per intero, lascia B e chi ha altre membership, e un giro dopo e' saltato", async () => {
    const w = await seed();
    const finished: string[] = [];
    const job = await platformDb.exportJob.create({ data: { organizationId: w.a, requestedById: w.ownerA.id, status: "ready" } });
    const result = await run(w.a, {}, { onFinished: async (i: { recipients: { email: string }[] }) => void finished.push(...i.recipients.map((r) => r.email)) });
    expect(result.outcome).toBe("done");
    expect([...finished].sort()).toEqual([w.ownerA.email, w.shared.email].sort());

    expect(await platformDb.organization.findUnique({ where: { id: w.a } })).toBeNull();
    expect(await platformDb.client.count({ where: { organizationId: w.a } })).toBe(0);
    expect(await platformDb.membership.count({ where: { organizationId: w.a } })).toBe(0);
    expect(await platformDb.user.findUnique({ where: { id: w.ownerA.id } })).toBeNull();
    expect(await platformDb.user.findUnique({ where: { id: w.tomb.id } })).toBeNull();
    // Chi ha un'altra membership sopravvive, con il suo profilo.
    expect(await platformDb.user.findUnique({ where: { id: w.shared.id } })).not.toBeNull();
    expect(await platformDb.userProfile.findUnique({ where: { userId: w.shared.id } })).not.toBeNull();
    expect(await platformDb.user.findUnique({ where: { id: w.ownerB.id } })).not.toBeNull();
    // B intatta.
    expect(await platformDb.client.count({ where: { organizationId: w.b } })).toBe(2);
    expect(await storage.get(`org/${w.b}/f.txt`)).toBeTruthy();
    const left: string[] = [];
    for await (const k of storage.listKeys(`org/${w.a}/`)) left.push(k);
    expect(left).toEqual([]);

    const deletion = await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: w.a } });
    expect(deletion.state).toBe("done");
    expect(deletion.completedAt).not.toBeNull();
    const audit = await platformDb.platformAuditLog.findFirst({ where: { action: "organization.deleted", entityId: w.a } });
    expect(audit?.actorEmail).toBeNull();
    // Dopo il commit l'evento va subito nel bucket (finto: disco) e la riga esce dalla coda.
    expect(await platformDb.pendingStorageOp.count({ where: { op: "put", key: { contains: w.a } } })).toBe(0);
    const events: string[] = [];
    for await (const k of storage.listKeys("platform/erasures/")) if (k.includes(w.a)) events.push(k);
    expect(events).toHaveLength(1);
    expect(await platformDb.pendingStorageOp.count({ where: { op: "delete", key: { contains: w.a } } })).toBe(1);

    expect((await run(w.a)).outcome).toBe("skipped");
    expect(await existingDatabases([scratchName(job.id)])).toEqual([]);
  });

  it("F3: l'evento organization e' nel registro gia' dopo la Partenza, prima della fase finale", async () => {
    const w = await seed();
    expect((await run(w.a, { stopAfterPhase: "files" })).outcome).toBe("continued");
    expect(await platformDb.organization.findUnique({ where: { id: w.a } })).not.toBeNull();
    const events: string[] = [];
    for await (const k of storage.listKeys("platform/erasures/")) if (k.includes(w.a) && k.includes("-organization-")) events.push(k);
    expect(events).toHaveLength(1);
  });

  it("F3: chi e' citato dal registro di un'altra azienda viva diventa tombstone, e il tombstone di A citato altrove viene ripuntato", async () => {
    const w = await seed();
    const ex = await makeUser(`ex${orgIds.length}`);
    await platformDb.membership.create({ data: { organizationId: w.a, userId: ex.id } });
    const tomb2 = await makeUser(`tombB${orgIds.length}`);
    await platformDb.user.update({ where: { id: tomb2.id }, data: { erasedAt: new Date(), erasedFromOrganizationId: w.a, deletedAt: new Date() } });
    for (const u of [ex, tomb2]) {
      await platformDb.auditLog.create({ data: { organizationId: w.b, userId: u.id, action: "x", entityType: "T", entityId: "1" } });
    }
    expect((await run(w.a)).outcome).toBe("done");
    const exAfter = await platformDb.user.findUniqueOrThrow({ where: { id: ex.id } });
    expect(exAfter.erasedAt).not.toBeNull();
    expect(exAfter.erasedFromOrganizationId).toBe(w.b);
    const tombAfter = await platformDb.user.findUniqueOrThrow({ where: { id: tomb2.id } });
    expect(tombAfter.erasedFromOrganizationId).toBe(w.b);
    expect(await platformDb.auditLog.count({ where: { organizationId: w.b, userId: { in: [ex.id, tomb2.id] } } })).toBe(2);
    // Senza citazioni si cancella davvero.
    expect(await platformDb.user.findUnique({ where: { id: w.tomb.id } })).toBeNull();
    expect(await platformDb.user.findUnique({ where: { id: w.ownerA.id } })).toBeNull();
  });

  it("un arresto dentro final torna indietro per intero e il giro dopo finisce", async () => {
    const w = await seed();
    await expect(run(w.a, { failInFinal: true })).rejects.toThrow("arresto di prova");
    expect(await platformDb.organization.findUnique({ where: { id: w.a } })).not.toBeNull();
    expect(await platformDb.membership.count({ where: { organizationId: w.a } })).toBe(2);
    expect(await platformDb.user.findUnique({ where: { id: w.ownerA.id } })).not.toBeNull();
    const mid = await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: w.a } });
    expect(mid.state).toBe("running");
    expect(mid.phase).toBe("final");
    expect(mid.leaseUntil).toBeNull();
    expect((await run(w.a)).outcome).toBe("done");
    expect(await platformDb.organization.findUnique({ where: { id: w.a } })).toBeNull();
  });

  it("una riga scritta in una tabella esente dopo rows fa tornare indietro la verifica", async () => {
    const w = await seed();
    expect((await run(w.a, { stopAfterPhase: "rows" })).outcome).toBe("continued");
    expect((await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: w.a } })).phase).toBe("verify");
    await platformDb.auditLog.create({ data: { organizationId: w.a, action: "x", entityType: "T", entityId: "1" } });
    const back = await run(w.a, { stopAfterPhase: "verify" });
    expect(back.outcome).toBe("continued");
    const after = await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: w.a } });
    expect(after.phase).toBe("rows");
    expect((after.progress as { verifyAttempts: number }).verifyAttempts).toBe(1);
    expect(after.lastError).toContain("verifica non a zero");
    expect((await run(w.a)).outcome).toBe("done");
  });

  it("una riga scritta durante final e' cancellata dal giro finale", async () => {
    const w = await seed();
    expect((await run(w.a, { stopAfterPhase: "verify" })).outcome).toBe("continued");
    await platformDb.auditLog.create({ data: { organizationId: w.a, action: "x", entityType: "T", entityId: "2" } });
    expect((await run(w.a)).outcome).toBe("done");
    expect(await platformDb.organization.findUnique({ where: { id: w.a } })).toBeNull();
  });

  /** Crea (e al bisogno toglie) un database come farebbe un'esportazione rimasta a meta'. */
  async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
    const c = parsePgUrl(exportDatabaseUrl() ?? process.env.DATABASE_URL!);
    const client = new pg.Client({ host: c.host, port: Number(c.port), user: c.user, password: c.password, database: c.database });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.end();
    }
  }

  it("I2: un database hub_export_<id> rimasto dopo rows viene tolto e il giro arriva a done", async () => {
    const w = await seed();
    const job = await platformDb.exportJob.create({ data: { organizationId: w.a, requestedById: w.ownerA.id, status: "ready" } });
    const name = scratchName(job.id);
    expect((await run(w.a, { stopAfterPhase: "rows" })).outcome).toBe("continued");
    await withAdmin((c) => c.query(`CREATE DATABASE "${name}"`));
    try {
      expect(await existingDatabases([name])).toEqual([name]);
      expect((await run(w.a)).outcome).toBe("done");
      expect(await existingDatabases([name])).toEqual([]);
    } finally {
      await withAdmin((c) => c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    }
  });

  it("M2: i tentativi della verifica si contano a parte e dopo 5 la fase resta verify con lastError", async () => {
    const w = await seed();
    const ghost = `org/${w.a}/ghost`;
    const stuck = {
      listKeys: async function* () {
        yield ghost;
      },
      deleteMany: async () => ({ deleted: 0 }),
      delete: async () => undefined,
    } as unknown as typeof storage;
    for (let i = 0; i < 7; i++) await runOrganizationDeletion(w.a, { storage: stuck });
    const row = await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: w.a } });
    expect(row.phase).toBe("verify");
    expect(row.state).toBe("running");
    expect(row.attempts).toBe(0);
    expect((row.progress as { verifyAttempts: number }).verifyAttempts).toBe(5);
    expect(row.lastError).toContain("verifica non a zero");
    // Fa sette giri completi: i 5 s di default non bastano.
  }, 30_000);

  it("M1: senza tempo per la transazione finale il giro esce continued e la fase resta final", async () => {
    const w = await seed();
    expect((await run(w.a, { stopAfterPhase: "verify" })).outcome).toBe("continued");
    const tight = await run(w.a, {}, { deadline: Date.now() + 30_000 });
    expect(tight.outcome).toBe("continued");
    expect((await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: w.a } })).phase).toBe("final");
    expect(await platformDb.organization.findUnique({ where: { id: w.a } })).not.toBeNull();
    expect((await run(w.a)).outcome).toBe("done");
  });

  it("M6: arresti tra files e rows e dentro rows arrivano a done, come una corsa unica", async () => {
    const w = await seed();
    expect((await run(w.a, { stopAfterPhase: "files" })).outcome).toBe("continued");
    expect((await run(w.a, { failAfterBatches: 1 }, { batchSize: 2 })).outcome).toBe("continued");
    expect((await run(w.a, {}, { batchSize: 2 })).outcome).toBe("done");
    expect(await platformDb.organization.findUnique({ where: { id: w.a } })).toBeNull();
    expect(await platformDb.client.count({ where: { organizationId: w.a } })).toBe(0);
    expect(await platformDb.user.findUnique({ where: { id: w.ownerA.id } })).toBeNull();
    expect(await platformDb.user.findUnique({ where: { id: w.shared.id } })).not.toBeNull();
    expect(await platformDb.client.count({ where: { organizationId: w.b } })).toBe(2);
  });
});
