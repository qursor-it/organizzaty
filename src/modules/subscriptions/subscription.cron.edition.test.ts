import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  listSubscriptionsWithPlan: vi.fn(),
  findPlatformSettings: vi.fn(),
  claimWarningThreshold: vi.fn(),
  releaseWarningThreshold: vi.fn(),
  claimDeletionNotice: vi.fn(),
  listScheduledDeletions: vi.fn(),
  listDueDeletions: vi.fn(),
  findSubscriptionWithPlan: vi.fn(),
  announceSubscriptionWarning: vi.fn(),
  deletionNoticesReady: vi.fn(),
  runOrganizationDeletion: vi.fn(),
  writeRequest: vi.fn(),
  cleanupExports: vi.fn(),
  expireImports: vi.fn(),
  syncAllAccounts: vi.fn(),
}));

vi.mock("@/lib/organization-context", () => ({ withOrganization: (_org: string, fn: () => unknown) => fn() }));
vi.mock("@/lib/auth/member", () => ({ findDisabledModules: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/rate-limit", () => ({ pruneRateLimit: vi.fn().mockResolvedValue(0) }));
vi.mock("@/modules/email-accounts/email-account.service", () => ({ syncAllAccounts: m.syncAllAccounts }));
vi.mock("@/modules/activities/activity.service", () => ({ sweepActivityReminders: vi.fn().mockResolvedValue(0) }));
vi.mock("@/modules/exports/export.job", () => ({ cleanupExports: m.cleanupExports }));
vi.mock("@/modules/imports/import.job", () => ({ expireImports: m.expireImports }));
vi.mock("./subscription.notify", () => ({ announceSubscriptionWarning: m.announceSubscriptionWarning }));
vi.mock("@/modules/org-deletion/org-deletion.notices", () => ({ deletionNoticesReady: m.deletionNoticesReady }));
vi.mock("@/modules/org-deletion/org-deletion.engine", () => ({ runOrganizationDeletion: m.runOrganizationDeletion }));
vi.mock("@/modules/org-deletion/org-deletion.repository", () => ({
  inTransaction: (fn: (tx: unknown) => unknown) => fn({}),
  writeRequest: m.writeRequest,
}));
vi.mock("@/modules/registration/registration.repository", () => ({ deleteExpiredPendingRegistrations: vi.fn().mockResolvedValue(0) }));
vi.mock("./subscription.cron.cleanup", () => ({
  observeAccountsWithoutOrganization: vi.fn().mockResolvedValue({ detail: "ok" }),
  runLegalProofPrune: vi.fn().mockResolvedValue({ detail: "ok" }),
  runPendingStorageOps: vi.fn().mockResolvedValue({ detail: "ok" }),
  runPendingUserErasures: vi.fn().mockResolvedValue({ detail: "ok" }),
}));
vi.mock("./subscription.repository", () => ({
  listSubscriptionsWithPlan: m.listSubscriptionsWithPlan,
  findPlatformSettings: m.findPlatformSettings,
  claimWarningThreshold: m.claimWarningThreshold,
  releaseWarningThreshold: m.releaseWarningThreshold,
  claimDeletionNotice: m.claimDeletionNotice,
  confirmDeletionNotice: vi.fn(),
  releaseDeletionNotice: vi.fn(),
  listScheduledDeletions: m.listScheduledDeletions,
  listDueDeletions: m.listDueDeletions,
  findSubscriptionWithPlan: m.findSubscriptionWithPlan,
}));

import { runCronTick } from "./subscription.cron";

const now = new Date("2026-10-28T12:00:00Z");
const HOSTED_ONLY = ["avvisi-prova", "aziende-bloccate", "avvisi-cancellazione", "cancellazioni"];
const saved = { hosted: process.env.ORGANIZZATY_HOSTED, sync: process.env.EMAIL_SYNC_DISABLED };

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.EMAIL_SYNC_DISABLED;
  // Una prova che scade tra 2 giorni e un'azienda bloccata da molto: se i passi dell'hosting girassero, toccherebbero i service.
  m.listSubscriptionsWithPlan.mockResolvedValue([
    { organizationId: "org-prova", status: "trial", currentPeriodEndsAt: null, trialEndsAt: new Date(now.getTime() + 2 * 86_400_000), lastWarningDays: null },
    { organizationId: "org-bloccata", status: "trial", currentPeriodEndsAt: null, trialEndsAt: new Date(now.getTime() - 90 * 86_400_000), lastWarningDays: null },
  ]);
  m.findPlatformSettings.mockResolvedValue({ lockedDeleteDays: 60, deletionRunEnabled: true, autoDeleteLocked: true, autoDeleteLockedSince: null, deletionRunEnabledSince: null });
  m.claimWarningThreshold.mockResolvedValue(true);
  m.listScheduledDeletions.mockResolvedValue([]);
  m.listDueDeletions.mockResolvedValue([]);
  m.deletionNoticesReady.mockReturnValue(true);
  m.cleanupExports.mockResolvedValue({ expiredJobs: 0, failedJobs: 0, droppedDatabases: 0 });
  m.expireImports.mockResolvedValue({ abortedUploads: 0, expiredArchives: 0 });
  m.syncAllAccounts.mockResolvedValue([]);
});
afterEach(() => {
  if (saved.hosted === undefined) delete process.env.ORGANIZZATY_HOSTED;
  else process.env.ORGANIZZATY_HOSTED = saved.hosted;
  if (saved.sync === undefined) delete process.env.EMAIL_SYNC_DISABLED;
  else process.env.EMAIL_SYNC_DISABLED = saved.sync;
});

describe("giro periodico per edizione", () => {
  it("installazione propria: girano i passi comuni, i passi dell'hosting risultano saltati e non toccano nulla", async () => {
    delete process.env.ORGANIZZATY_HOSTED;
    const { steps } = await runCronTick(now);
    const byName = new Map(steps.map((s) => [s.name, s]));
    for (const n of ["aziende", "export-scaduti", "importazioni", "sync-email", "promemoria-attivita"]) expect(byName.get(n)?.ok, n).toBe(true);
    expect(m.cleanupExports).toHaveBeenCalledTimes(1);
    expect(m.expireImports).toHaveBeenCalledTimes(1);
    expect(m.listSubscriptionsWithPlan).toHaveBeenCalledTimes(1);
    for (const n of HOSTED_ONLY) {
      expect(byName.get(n), n).toEqual({ name: n, ok: true, detail: "saltato: solo nel servizio ospitato" });
    }
    expect(m.findPlatformSettings).not.toHaveBeenCalled();
    expect(m.claimWarningThreshold).not.toHaveBeenCalled();
    expect(m.claimDeletionNotice).not.toHaveBeenCalled();
    expect(m.announceSubscriptionWarning).not.toHaveBeenCalled();
    expect(m.listScheduledDeletions).not.toHaveBeenCalled();
    expect(m.listDueDeletions).not.toHaveBeenCalled();
    expect(m.writeRequest).not.toHaveBeenCalled();
    expect(m.runOrganizationDeletion).not.toHaveBeenCalled();
  });

  it("servizio ospitato: i passi dell'hosting girano come prima", async () => {
    process.env.ORGANIZZATY_HOSTED = "true";
    const { steps } = await runCronTick(now);
    for (const n of HOSTED_ONLY) {
      const s = steps.find((x) => x.name === n);
      expect(s, n).toBeDefined();
      expect(s?.detail, n).not.toMatch(/solo nel servizio ospitato/);
    }
    expect(m.claimWarningThreshold).toHaveBeenCalledWith("org-prova", 3);
    expect(m.findPlatformSettings).toHaveBeenCalled();
    expect(m.listDueDeletions).toHaveBeenCalled();
    expect(m.cleanupExports).toHaveBeenCalledTimes(1);
  });
});
