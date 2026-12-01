import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { platformDb } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { claimLease } from "./org-deletion.repository";
import { quoteIdent, runOrganizationDeletion } from "./org-deletion.engine";

/** Aziende create dal test. Mai `default-organization`. */
const tag = `zeng${Date.now().toString(36)}`;
const created: string[] = [];
const PAST = new Date(Date.now() - 24 * 3600 * 1000);
const FUTURE = new Date(Date.now() + 24 * 3600 * 1000);
let originalRunEnabled = false;
let root = "";
let storage: LocalFileStorageProvider;
type Opts = NonNullable<Parameters<typeof runOrganizationDeletion>[1]>;
/** Questi test si fermano dopo le righe: la verifica e la transazione finale hanno il loro file (org-deletion.final.integration.test.ts). */
const run = (id: string, o: Opts = {}) =>
  runOrganizationDeletion(id, { storage, ...o, testHooks: { stopAfterPhase: "rows", ...o.testHooks } });

async function setRunEnabled(value: boolean) {
  await platformDb.platformSettings.upsert({
    where: { id: "platform" },
    create: { id: "platform", deletionRunEnabled: value },
    update: { deletionRunEnabled: value },
  });
}

async function makeOrg(name: string, opts: { status?: "deleting" | "suspended" | "active"; scheduledFor?: Date } = {}) {
  const id = `${tag}-${name}`;
  created.push(id);
  await createTestOrganization({ data: { id, name: id } });
  await platformDb.subscription.update({ where: { organizationId: id }, data: { status: opts.status ?? "deleting" } });
  await platformDb.organizationDeletion.create({
    data: {
      organizationId: id,
      origin: "platform",
      requestedAt: PAST,
      scheduledFor: opts.scheduledFor ?? PAST,
      previousStatus: "active",
      state: "scheduled",
    },
  });
  return id;
}

const row = (id: string) => platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: id } });

beforeAll(async () => {
  const s = await platformDb.platformSettings.findUnique({ where: { id: "platform" } });
  originalRunEnabled = s?.deletionRunEnabled ?? false;
  root = await mkdtemp(path.join(tmpdir(), "org-engine-"));
  storage = new LocalFileStorageProvider(root);
  await setRunEnabled(true);
});

afterAll(async () => {
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { in: created } } });
  await platformDb.supportAccessGrant.deleteMany({ where: { organizationId: { in: created } } });
  await platformDb.exportJob.deleteMany({ where: { organizationId: { in: created } } });
  await platformDb.client.deleteMany({ where: { organizationId: { in: created } } });
  await deleteTestOrganizations({ where: { id: { in: created } } });
  await setRunEnabled(originalRunEnabled);
  await rm(root, { recursive: true, force: true });
});

describe("runOrganizationDeletion: lease e Partenza", () => {
  it("due giri insieme: uno lavora, l'altro salta", async () => {
    const id = await makeOrg("lease");
    const results = await Promise.all([run(id), run(id)]);
    expect(results.map((r) => r.outcome).sort()).toEqual(["continued", "skipped"]);
    const after = await row(id);
    expect(after.state).toBe("running");
    expect(after.phase).toBe("verify");
    expect(after.startedAt).not.toBeNull();
    expect(after.leaseUntil).toBeNull();
  });

  it("un lease non scaduto di un altro fa saltare il giro, uno scaduto no", async () => {
    const id = await makeOrg("lease-held");
    await platformDb.organizationDeletion.update({ where: { organizationId: id }, data: { leaseUntil: FUTURE } });
    expect((await run(id)).outcome).toBe("skipped");
    expect((await row(id)).startedAt).toBeNull();
    await platformDb.organizationDeletion.update({ where: { organizationId: id }, data: { leaseUntil: PAST } });
    expect((await run(id)).outcome).toBe("continued");
  });

  it.each([
    ["non-deleting", { status: "active" as const }],
    ["sospesa", { status: "suspended" as const }],
    ["scheduledFor-futura", { scheduledFor: FUTURE }],
  ])("azienda %s: saltata senza scritture", async (name, opts) => {
    const id = await makeOrg(`skip-${name}`, opts);
    const before = await row(id);
    expect((await run(id)).outcome).toBe("skipped");
    expect(await row(id)).toEqual(before);
  });

  it("rifiuta default-organization senza toccarla", async () => {
    const before = await platformDb.organizationDeletion.findUnique({ where: { organizationId: DEFAULT_ORGANIZATION_ID } });
    expect((await run(DEFAULT_ORGANIZATION_ID)).outcome).toBe("skipped");
    expect(await platformDb.organizationDeletion.findUnique({ where: { organizationId: DEFAULT_ORGANIZATION_ID } })).toEqual(before);
  });

  it("deletionRunEnabled spento: niente", async () => {
    const id = await makeOrg("off");
    await setRunEnabled(false);
    try {
      const before = await row(id);
      expect((await run(id)).outcome).toBe("skipped");
      expect(await row(id)).toEqual(before);
    } finally {
      await setRunEnabled(true);
    }
  });

  it("un'esportazione running rimanda, con startedAt gia' scritto e senza contare un tentativo", async () => {
    const id = await makeOrg("export-running");
    const user = await platformDb.user.create({ data: { name: "U", email: `${id}@test.local` } });
    try {
      await platformDb.exportJob.create({ data: { organizationId: id, requestedById: user.id, status: "running", startedAt: new Date() } });
      expect((await run(id)).outcome).toBe("postponed");
      const after = await row(id);
      expect(after.startedAt).not.toBeNull();
      expect(after.attempts).toBe(0);
      expect(after.phase).toBeNull();
      expect(after.leaseUntil).toBeNull();
    } finally {
      await platformDb.exportJob.deleteMany({ where: { organizationId: id } });
      await platformDb.user.delete({ where: { id: user.id } });
    }
  });

  it("salva gli id di tutti i job, revoca i consensi vivi e chiama l'aggancio una volta", async () => {
    const id = await makeOrg("start");
    const user = await platformDb.user.create({ data: { name: "U", email: `${id}@test.local` } });
    try {
      const done = await platformDb.exportJob.create({ data: { organizationId: id, requestedById: user.id, status: "ready" } });
      const failed = await platformDb.exportJob.create({ data: { organizationId: id, requestedById: user.id, status: "failed" } });
      await platformDb.supportAccessGrant.create({ data: { organizationId: id, grantedById: user.id, expiresAt: FUTURE } });
      const started: string[] = [];
      const onStarted = async (i: { organizationId: string }) => void started.push(i.organizationId);
      expect((await run(id, { onStarted })).outcome).toBe("continued");
      expect(started).toEqual([id]);
      const progress = (await row(id)).progress as { exportJobIds: string[] };
      expect([...progress.exportJobIds].sort()).toEqual([done.id, failed.id].sort());
      const grants = await platformDb.supportAccessGrant.findMany({ where: { organizationId: id } });
      expect(grants.every((g) => g.revokedAt !== null)).toBe(true);
      // Un secondo giro non rifa la Partenza.
      await run(id, { onStarted });
      expect(started).toEqual([id]);
    } finally {
      await platformDb.exportJob.deleteMany({ where: { organizationId: id } });
      await platformDb.supportAccessGrant.deleteMany({ where: { organizationId: id } });
      await platformDb.user.delete({ where: { id: user.id } });
    }
  });

  it.skipIf(!process.env.DATABASE_URL_PLATFORM?.trim())("con i ruoli veri il motore gira con hub_platform", async () => {
    const who = await platformDb.$queryRaw<{ current_user: string }[]>`SELECT current_user`;
    expect(who[0].current_user).toBe("hub_platform");
    const id = await makeOrg("role");
    expect((await run(id)).outcome).toBe("continued");
  });
});

describe("runOrganizationDeletion: file e righe", () => {
  const seedClients = (id: string, n: number) =>
    platformDb.client.createMany({ data: Array.from({ length: n }, (_, i) => ({ organizationId: id, name: `C${i}` })) });
  const count = (id: string) => platformDb.client.count({ where: { organizationId: id } });

  it("ricontrolla i cancelli dentro il lease: una richiesta annullata nel frattempo non parte", async () => {
    const id = await makeOrg("cancel-race");
    const result = await run(id, {
      testHooks: {
        afterClaim: async () => {
          await platformDb.organizationDeletion.update({ where: { organizationId: id }, data: { state: "cancelled" } });
        },
      },
    });
    expect(result.outcome).toBe("skipped");
    const after = await row(id);
    expect(after.startedAt).toBeNull();
    expect(after.leaseUntil).toBeNull();
  });

  it("un giro fermato a meta' riprende al secondo; B resta intatta; ogni DELETE e UPDATE ha organizationId = $1", async () => {
    const a = await makeOrg("rows-a");
    const b = await makeOrg("rows-b");
    await seedClients(a, 5);
    await seedClients(b, 5);
    await storage.put(`org/${a}/f.txt`, Buffer.from("x"));
    const statements: string[] = [];
    const onStatement = (sql: string) => void statements.push(sql);

    const first = await run(a, { batchSize: 2, testHooks: { failAfterBatches: 1, onStatement } });
    expect(first.outcome).toBe("continued");
    expect(await count(a)).toBeGreaterThan(0);
    expect((await row(a)).phase).toBe("rows");

    const second = await run(a, { batchSize: 2, testHooks: { onStatement } });
    expect(second.outcome).toBe("continued");
    expect(await count(a)).toBe(0);
    const after = await row(a);
    expect(after.phase).toBe("verify");
    expect((after.progress as { rows: Record<string, number> }).rows.Client).toBe(5);
    expect((after.progress as { files: number }).files).toBe(1);
    expect(await count(b)).toBe(5);
    const left: string[] = [];
    for await (const k of storage.listKeys(`org/${a}/`)) left.push(k);
    expect(left).toEqual([]);

    expect(statements.length).toBeGreaterThan(0);
    for (const sql of statements) {
      expect(sql).toMatch(/^(DELETE FROM|UPDATE) /);
      expect(sql.split(`"organizationId" = $1`).length - 1).toBeGreaterThanOrEqual(2);
      expect(sql.replace(/\(SELECT[^)]*\)/, "")).toContain(`WHERE "organizationId" = $1`);
    }
  });

  it("deletionRunEnabled spento a meta' ferma i lotti", async () => {
    const id = await makeOrg("rows-off");
    await seedClients(id, 6);
    let seen = 0;
    const result = await run(id, {
      batchSize: 2,
      testHooks: {
        onStatement: async (sql) => {
          if (sql.includes(`DELETE FROM "Client"`) && ++seen === 2) await setRunEnabled(false);
        },
      },
    });
    try {
      expect(result.outcome).toBe("continued");
      expect(await count(id)).toBe(2);
      const after = await row(id);
      expect(after.state).toBe("running");
      expect(after.phase).toBe("rows");
    } finally {
      await setRunEnabled(true);
    }
  });
});

describe("runOrganizationDeletion: correzioni della revisione", () => {
  it("I1: un annullo arrivato dopo la rilettura dei cancelli non fa partire la Partenza", async () => {
    const id = await makeOrg("cancel-late");
    const result = await run(id, {
      testHooks: {
        afterGates: async () => {
          await platformDb.organizationDeletion.update({ where: { organizationId: id }, data: { state: "cancelled" } });
        },
      },
    });
    expect(result.outcome).toBe("skipped");
    const after = await row(id);
    expect(after.state).toBe("cancelled");
    expect(after.startedAt).toBeNull();
    expect(after.leaseUntil).toBeNull();
  });

  it("I2: i lotti passano un timeout di transazione sopra i 20 s dello statement_timeout", async () => {
    const id = await makeOrg("timeout");
    const spy = vi.spyOn(platformDb, "$transaction");
    try {
      await platformDb.client.create({ data: { organizationId: id, name: "C" } });
      await run(id, { batchSize: 2 });
      const withOptions = spy.mock.calls.filter((c) => (c as unknown[])[1] !== undefined);
      expect(withOptions.length).toBeGreaterThan(0);
      for (const c of withOptions) expect((c as unknown[])[1]).toEqual({ timeout: 25_000 });
    } finally {
      spy.mockRestore();
    }
  });

  it("I3: un job nato dopo la Partenza rimanda il giro dopo e il suo id entra in exportJobIds", async () => {
    const id = await makeOrg("late-job");
    const user = await platformDb.user.create({ data: { name: "U", email: `${id}@test.local` } });
    try {
      const first = await run(id, { deadline: Date.now() - 1000 });
      expect(first.outcome).toBe("continued");
      expect((await row(id)).phase).toBe("files");
      const late = await platformDb.exportJob.create({ data: { organizationId: id, requestedById: user.id, status: "running", startedAt: new Date() } });
      expect((await run(id)).outcome).toBe("postponed");
      const progress = (await row(id)).progress as { exportJobIds: string[] };
      expect(progress.exportJobIds).toContain(late.id);
      expect((await row(id)).phase).toBe("files");
    } finally {
      await platformDb.exportJob.deleteMany({ where: { organizationId: id } });
      await platformDb.user.delete({ where: { id: user.id } });
    }
  });

  it("M6: un'esportazione queued rimanda", async () => {
    const id = await makeOrg("queued-job");
    const user = await platformDb.user.create({ data: { name: "U", email: `${id}@test.local` } });
    try {
      await platformDb.exportJob.create({ data: { organizationId: id, requestedById: user.id, status: "queued" } });
      expect((await run(id)).outcome).toBe("postponed");
    } finally {
      await platformDb.exportJob.deleteMany({ where: { organizationId: id } });
      await platformDb.user.delete({ where: { id: user.id } });
    }
  });

  it("I4: se un altro giro prende il lease scaduto, il primo esce senza scrivere e il suo rilascio non tocca quello nuovo", async () => {
    const id = await makeOrg("lease-token");
    let secondToken: Date | null = null;
    const result = await run(id, {
      testHooks: {
        afterGates: async () => {
          await platformDb.organizationDeletion.update({ where: { organizationId: id }, data: { leaseUntil: PAST } });
          secondToken = await claimLease(id, new Date());
        },
      },
    });
    expect(result.outcome).toBe("skipped");
    expect(secondToken).not.toBeNull();
    const after = await row(id);
    expect(after.startedAt).toBeNull();
    expect(after.leaseUntil?.getTime()).toBe(secondToken!.getTime());
  });

  it("M6: un errore si registra (attempts, lastError), rilascia il lease e si rilancia", async () => {
    const id = await makeOrg("failing");
    const broken = {
      listKeys: () => {
        throw new Error("storage guasto");
      },
    } as unknown as typeof storage;
    await expect(runOrganizationDeletion(id, { storage: broken })).rejects.toThrow("storage guasto");
    const after = await row(id);
    expect(after.attempts).toBe(1);
    expect(after.lastError).toContain("storage guasto");
    expect(after.leaseUntil).toBeNull();
  });

  it("M1: gli identificatori raddoppiano le virgolette", () => {
    expect(quoteIdent('a"b')).toBe('"a""b"');
  });
});
