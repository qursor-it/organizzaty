import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Il flusso di cancellazione passando dal cron (`runCronTick`) con lo storage locale del test al posto di S3.
 * Le liste del cron si filtrano sull'azienda creata qui: si asserisce solo su di lei, il resto del database non si tocca.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
vi.mock("@/modules/email-accounts/email-account.service", () => ({ syncAllAccounts: vi.fn(async () => []) }));
vi.mock("@/modules/subscriptions/subscription.cron.cleanup", () => ({
  runPendingStorageOps: async () => ({ detail: "prova" }),
  runPendingUserErasures: async () => ({ detail: "prova" }),
  runLegalProofPrune: async () => ({ detail: "prova" }),
  observeAccountsWithoutOrganization: async () => ({ detail: "prova" }),
}));
vi.mock("./org-deletion.notify", () => ({
  notifyDeletionRequested: vi.fn(async () => undefined),
  notifyDeletionCancelled: vi.fn(async () => undefined),
  notifyDeletionStarted: vi.fn(async () => undefined),
  notifyDeletionFinished: vi.fn(async () => undefined),
}));
vi.mock("@/modules/subscriptions/subscription.notify", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/subscriptions/subscription.notify")>();
  return { ...real, announceSubscriptionWarning: vi.fn(async () => true) };
});
// Il giro del cron non pulisce le esportazioni degli altri; il motore (che passa l'azienda) usa quella vera.
vi.mock("@/modules/exports/export.job", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/exports/export.job")>();
  return {
    ...real,
    cleanupExports: vi.fn(async (args: Parameters<typeof real.cleanupExports>[0]) =>
      args?.organizationId ? real.cleanupExports(args) : { expiredJobs: 0, failedJobs: 0, droppedDatabases: 0 },
    ),
  };
});
const scope = vi.hoisted(() => ({ orgs: new Set<string>(), storage: null as unknown }));
vi.mock("@/lib/storage", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/storage")>();
  return { ...real, createStorageProvider: () => scope.storage as ReturnType<typeof real.createStorageProvider> };
});
vi.mock("@/modules/subscriptions/subscription.repository", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/subscriptions/subscription.repository")>();
  const mine = <T extends { organizationId: string }>(rows: T[]) => rows.filter((r) => scope.orgs.has(r.organizationId));
  return {
    ...real,
    listSubscriptionsWithPlan: async () => mine(await real.listSubscriptionsWithPlan()),
    listScheduledDeletions: async () => mine(await real.listScheduledDeletions()),
    listDueDeletions: async (now: Date) => mine(await real.listDueDeletions(now)),
  };
});

import type { AuthUser } from "@/lib/access-control/core";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { announceSubscriptionWarning } from "@/modules/subscriptions/subscription.notify";
import { runCronTick } from "@/modules/subscriptions/subscription.cron";
import { createTestOrganization } from "@/tests/integration/organizations";
import * as notify from "./org-deletion.notify";
import { requestOrganizationDeletion } from "./org-deletion.service";

const tag = `zfcr${Date.now().toString(36)}`;
const orgId = `${tag}-a`;
const DAY = 24 * 3600 * 1000;
const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;
const savedEnv: Record<string, string | undefined> = {};
let root = "";
let storage: LocalFileStorageProvider;
let userId = "";
let saved: { deletionRunEnabled: boolean; deletionRunEnabledSince: Date | null } | null = null;

const setSettings = (data: { deletionRunEnabled: boolean; deletionRunEnabledSince: Date | null }) =>
  platformDb.platformSettings.upsert({ where: { id: "platform" }, create: { id: "platform", ...data }, update: data });
const stepOf = (r: Awaited<ReturnType<typeof runCronTick>>, name: string) => r.steps.find((s) => s.name === name)!;
const mineCalls = () => vi.mocked(announceSubscriptionWarning).mock.calls.filter((c) => c[0].organizationId === orgId);

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: "2525", SMTP_SECURE: "false", SMTP_USER: "u", SMTP_PASSWORD: "p", MAIL_FROM: "noreply@qursor.it", APP_URL: "https://app.example.it" });
  const s = await platformDb.platformSettings.findUnique({ where: { id: "platform" } });
  saved = { deletionRunEnabled: s?.deletionRunEnabled ?? false, deletionRunEnabledSince: s?.deletionRunEnabledSince ?? null };
  root = await mkdtemp(path.join(tmpdir(), "org-flowcron-"));
  storage = new LocalFileStorageProvider(root);
  scope.storage = storage;
});

afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: orgId } });
  // Il ruolo di piattaforma non cancella il registro: lo fa il proprietario.
  const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await owner.connect();
  await owner.query(`DELETE FROM "PlatformAuditLog" WHERE "organizationId" = $1`, [orgId]);
  await owner.end();
  await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: orgId } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: orgId } });
  await platformDb.membership.deleteMany({ where: { organizationId: orgId } });
  await platformDb.subscription.deleteMany({ where: { organizationId: orgId } });
  await platformDb.organization.deleteMany({ where: { id: orgId } }).catch(() => undefined);
  if (userId) await platformDb.user.deleteMany({ where: { id: userId } });
  if (saved) await setSettings(saved);
  await rm(root, { recursive: true, force: true });
});

describe("cancellazione dal cron", () => {
  it("(h) con l'esecuzione spenta niente lotti e niente avvisi; poi la cancellazione vera con l'avviso finale valido", { timeout: 200_000 }, async () => {
    await createTestOrganization({ data: { id: orgId, name: orgId } });
    scope.orgs.add(orgId);
    await platformDb.subscription.update({ where: { organizationId: orgId }, data: { status: "active" } });
    const owner = await platformDb.user.create({ data: { name: "Owner", email: `${tag}-o@test.local` } });
    userId = owner.id;
    await platformDb.membership.create({ data: { organizationId: orgId, userId, role: "owner" } });
    await storage.put(`org/${orgId}/f.txt`, Buffer.from("x"));
    const actor = { id: userId, role: "owner", isActive: true, via: "ui" } as AuthUser;

    // Richiesta con l'interruttore acceso, poi scadenza forzata e interruttore spento.
    await setSettings({ deletionRunEnabled: true, deletionRunEnabledSince: new Date(Date.now() - 10 * DAY) });
    await withOrganization(orgId, () => requestOrganizationDeletion(actor, { confirmName: orgId }, { confirm: async () => undefined }));
    await platformDb.organizationDeletion.update({ where: { organizationId: orgId }, data: { scheduledFor: new Date(Date.now() - 3 * DAY) } });
    await setSettings({ deletionRunEnabled: false, deletionRunEnabledSince: null });
    vi.mocked(notify.notifyDeletionStarted).mockClear();
    vi.mocked(announceSubscriptionWarning).mockClear();

    const off = await runCronTick(new Date());
    expect(stepOf(off, "avvisi-cancellazione").detail).toContain("esecuzione spenta: nessun avviso");
    expect(stepOf(off, "cancellazioni").detail).toContain("esecuzione spenta: 1 richieste in attesa");
    expect(mineCalls()).toHaveLength(0);
    expect(notify.notifyDeletionStarted).not.toHaveBeenCalled();
    expect(notify.notifyDeletionFinished).not.toHaveBeenCalled();
    expect((await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: orgId } })).state).toBe("scheduled");
    expect((await storage.get(`org/${orgId}/f.txt`)).toString()).toBe("x");

    // Acceso, senza avviso finale valido: parte l'avviso (accodato) ma la cancellazione aspetta.
    await setSettings({ deletionRunEnabled: true, deletionRunEnabledSince: new Date(Date.now() - 10 * DAY) });
    const waiting = await runCronTick(new Date());
    expect(mineCalls().length).toBeGreaterThan(0);
    expect(stepOf(waiting, "cancellazioni").detail).toContain("in attesa dell'avviso finale");
    expect((await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: orgId } })).state).toBe("scheduled");
    expect(notify.notifyDeletionStarted).not.toHaveBeenCalled();

    // Avviso finale di 2 giorni fa, dopo l'accensione: il cron cancella, giro dopo giro, fino a done.
    await platformDb.subscription.update({
      where: { organizationId: orgId },
      data: { lastDeletionWarningDays: 1, deletionWarnedAt: new Date(Date.now() - 2 * DAY) },
    });
    let state = "scheduled";
    for (let i = 0; i < 30 && state !== "done"; i++) {
      await runCronTick(new Date());
      state = (await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: orgId } })).state;
    }
    expect(state).toBe("done");
    expect(notify.notifyDeletionStarted).toHaveBeenCalledWith({ organizationId: orgId });
    expect(await platformDb.organization.count({ where: { id: orgId } })).toBe(0);
    const keys: string[] = [];
    for await (const k of storage.listKeys(`org/${orgId}/`)) keys.push(k);
    expect(keys).toEqual([]);
  });
});
