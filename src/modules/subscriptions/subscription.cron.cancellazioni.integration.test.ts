import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { invalidateEntitlements } from "./subscription.entitlements";

/**
 * Il passo `cancellazioni` del cron sul database vero. Le liste si filtrano sulle aziende create qui e il motore e'
 * una finta che registra le chiamate (il motore ha i suoi test): qui si prova chi parte, in che ordine e con quale tempo.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
vi.mock("@/modules/email-accounts/email-account.service", () => ({ syncAllAccounts: vi.fn(async () => []) }));
vi.mock("@/modules/exports/export.job", () => ({
  cleanupExports: vi.fn(async () => ({ expiredJobs: 0, failedJobs: 0, droppedDatabases: 0 })),
}));
vi.mock("./subscription.cron.cleanup", () => ({
  runPendingStorageOps: async () => ({ detail: "prova" }),
  runPendingUserErasures: async () => ({ detail: "prova" }),
  runLegalProofPrune: async () => ({ detail: "prova" }),
  observeAccountsWithoutOrganization: async () => ({ detail: "prova" }),
}));
const scope = vi.hoisted(() => ({
  orgs: new Set<string>(),
  throwFor: new Set<string>(),
  /** Eseguita subito dopo la fotografia delle aziende (passo `aziende`). */
  afterSnapshot: null as null | (() => Promise<void>),
  /** Dopo la prima chiamata al motore l'orologio salta oltre il budget. */
  late: false,
}));
vi.mock("@/modules/org-deletion/org-deletion.engine", () => ({
  runOrganizationDeletion: vi.fn(async (org: string) => {
    scope.late = true;
    if (scope.throwFor.has(org)) throw new Error("motore guasto");
    return { outcome: "done", detail: "prova" };
  }),
}));
vi.mock("./subscription.repository", async (importOriginal) => {
  const real = await importOriginal<typeof import("./subscription.repository")>();
  const mine = <T extends { organizationId: string }>(rows: T[]) => rows.filter((r) => scope.orgs.has(r.organizationId));
  return {
    ...real,
    listSubscriptionsWithPlan: async () => {
      const rows = mine(await real.listSubscriptionsWithPlan());
      await scope.afterSnapshot?.();
      return rows;
    },
    listScheduledDeletions: async () => mine(await real.listScheduledDeletions()),
    listDueDeletions: async (now: Date) => mine(await real.listDueDeletions(now)),
  };
});

import { runOrganizationDeletion } from "@/modules/org-deletion/org-deletion.engine";
import { lockedNoticeSince, runCronTick } from "./subscription.cron";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const ids = { OLD: "", NEW: "", NONOTICE: "", STALE: "", STARTED: "", LOCKED: "", LOCKED3: "", EARLY: "", AGED: "", YOUNG: "", SUSP: "" };
const LOCK_KEYS = ["LOCKED", "LOCKED3", "EARLY", "AGED", "YOUNG", "SUSP"] as const;
const base = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (ms: number) => new Date(base.getTime() + ms);
let saved: { deletionRunEnabled: boolean; deletionRunEnabledSince: Date | null; autoDeleteLocked: boolean; autoDeleteLockedSince: Date | null; lockedDeleteDays: number } | null = null;

const setSettings = (data: Record<string, unknown>) => platformDb.platformSettings.update({ where: { id: "platform" }, data });
const cancellazioni = async (now: Date) => (await runCronTick(now)).steps.find((s) => s.name === "cancellazioni")!;
const calls = () => vi.mocked(runOrganizationDeletion).mock.calls.map((c) => c[0]);

beforeAll(async () => {
  const s = await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
  saved = {
    deletionRunEnabled: s.deletionRunEnabled,
    deletionRunEnabledSince: s.deletionRunEnabledSince,
    autoDeleteLocked: s.autoDeleteLocked,
    autoDeleteLockedSince: s.autoDeleteLockedSince,
    lockedDeleteDays: s.lockedDeleteDays,
  };
  await setSettings({ lockedDeleteDays: 60 });
  for (const k of Object.keys(ids) as (keyof typeof ids)[]) {
    ids[k] = (await createTestOrganization({ data: { name: `ZIntegTest Canc ${k}` } })).id;
    scope.orgs.add(ids[k]);
  }
  const request = async (org: string, scheduledFor: Date, notice: { days: number; warnedAt: Date } | null, startedAt: Date | null = null) => {
    await platformDb.subscription.update({
      where: { organizationId: org },
      data: { status: "deleting", lastDeletionWarningDays: notice?.days ?? null, deletionWarnedAt: notice?.warnedAt ?? null },
    });
    await platformDb.organizationDeletion.create({
      data: { organizationId: org, origin: "owner", requestedAt: at(-40 * DAY), scheduledFor, previousStatus: "active", state: startedAt ? "running" : "scheduled", startedAt },
    });
  };
  const valid = { days: 1, warnedAt: at(-30 * HOUR) };
  await request(ids.OLD, at(-3 * DAY), valid);
  await request(ids.NEW, at(-1 * DAY), valid);
  await request(ids.NONOTICE, at(-2 * DAY), null);
  await request(ids.STALE, at(-2 * DAY), { days: 1, warnedAt: at(-10 * DAY) });
  await request(ids.STARTED, at(-12 * HOUR), null, at(-1 * HOUR));
  scope.orgs.add("default-organization");
  await resetLockFixtures();
}, 60_000);

/** I blocchi ripartono ogni volta dallo stesso stato: scaduti da 70 giorni (YOUNG da 30) con l'avviso indicato, nessuna richiesta. */
async function resetLockFixtures() {
  const fixtures: Record<(typeof LOCK_KEYS)[number], { days: number; warnedAt: Date; ended: number; status?: "suspended" }> = {
    LOCKED: { days: 1, warnedAt: at(-30 * HOUR), ended: 70 },
    LOCKED3: { days: 3, warnedAt: at(-30 * HOUR), ended: 70 },
    EARLY: { days: 1, warnedAt: at(-19 * HOUR), ended: 70 },
    AGED: { days: 1, warnedAt: at(-8 * DAY), ended: 70 },
    YOUNG: { days: 1, warnedAt: at(-30 * HOUR), ended: 30 },
    SUSP: { days: 1, warnedAt: at(-30 * HOUR), ended: 70, status: "suspended" },
  };
  for (const k of LOCK_KEYS) {
    const f = fixtures[k];
    await platformDb.organizationDeletion.deleteMany({ where: { organizationId: ids[k] } });
    await platformDb.subscription.update({
      where: { organizationId: ids[k] },
      data: { status: f.status ?? "trial", trialEndsAt: at(-f.ended * DAY), lastDeletionWarningDays: f.days, deletionWarnedAt: f.warnedAt },
    });
    invalidateEntitlements(ids[k]);
  }
  for (const id of Object.values(ids)) invalidateEntitlements(id);
}

beforeEach(async () => {
  vi.mocked(runOrganizationDeletion).mockClear();
  scope.throwFor.clear();
  scope.afterSnapshot = null;
  scope.late = false;
  await resetLockFixtures();
  await setSettings({ deletionRunEnabled: true, deletionRunEnabledSince: at(-3 * DAY), autoDeleteLocked: false, autoDeleteLockedSince: null });
});

let dateSpy: { mockRestore: () => void } | null = null;
afterEach(() => {
  dateSpy?.mockRestore();
  dateSpy = null;
});

afterAll(async () => {
  if (saved) await platformDb.platformSettings.update({ where: { id: "platform" }, data: saved });
  const mine = Object.values(ids);
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { in: mine } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: mine } } });
  await deleteTestOrganizations({ where: { id: { in: mine } } });
  await disconnectDb();
}, 60_000);

describe("cancellazioni", () => {
  it("con l'esecuzione spenta riporta le attese e non chiama il motore", async () => {
    await setSettings({ deletionRunEnabled: false });
    const s = await cancellazioni(base);
    expect(s.ok).toBe(true);
    expect(s.detail).toBe("esecuzione spenta: 5 richieste in attesa");
    expect(calls()).toEqual([]);
  });

  it("e' l'ultimo passo", async () => {
    const r = await runCronTick(base);
    expect(r.steps.at(-1)?.name).toBe("cancellazioni");
  });

  it("esegue solo chi ha l'avviso finale valido dopo l'accensione (o e' gia' partito), la piu' vecchia prima", async () => {
    const s = await cancellazioni(base);
    expect(calls()).toEqual([ids.OLD, ids.NEW, ids.STARTED]);
    expect(s.detail).toContain(`${ids.NONOTICE}: in attesa dell'avviso finale`);
    expect(s.detail).toContain(`${ids.STALE}: in attesa dell'avviso finale`);
  });

  it("una richiesta riapplicata dopo un ripristino (origin restore) scaduta e senza avviso parte lo stesso", async () => {
    await platformDb.organizationDeletion.update({ where: { organizationId: ids.NONOTICE }, data: { origin: "restore" } });
    try {
      const s = await cancellazioni(base);
      expect(calls()).toEqual([ids.OLD, ids.NONOTICE, ids.NEW, ids.STARTED]);
      expect(s.detail).not.toContain(`${ids.NONOTICE}: in attesa`);
    } finally {
      await platformDb.organizationDeletion.update({ where: { organizationId: ids.NONOTICE }, data: { origin: "owner" } });
    }
  });

  it("un avviso accodato prima dell'ultima accensione non basta", async () => {
    await setSettings({ deletionRunEnabledSince: at(-20 * HOUR) });
    await cancellazioni(base);
    expect(calls()).toEqual([ids.STARTED]);
  });

  it("passa al motore la deadline esatta: inizio del giro + 240 s", async () => {
    const t0 = Date.now();
    dateSpy = vi.spyOn(Date, "now").mockImplementation(() => t0);
    await cancellazioni(base);
    expect(vi.mocked(runOrganizationDeletion).mock.calls[0]![1]!.deadline).toBe(t0 + 240_000);
  });

  it("a tempo finito il giro si ferma e non chiama il motore sulle altre", async () => {
    const t0 = Date.now();
    dateSpy = vi.spyOn(Date, "now").mockImplementation(() => (scope.late ? t0 + 240_000 : t0));
    const s = await cancellazioni(base);
    expect(calls()).toEqual([ids.OLD]);
    expect(s.detail).toContain("tempo del giro finito");
  });

  it("con deletionRunEnabledSince nullo e l'esecuzione accesa le richieste non iniziate non partono (fallisce chiuso), quelle iniziate si", async () => {
    await setSettings({ deletionRunEnabledSince: null });
    const s = await cancellazioni(base);
    expect(calls()).toEqual([ids.STARTED]);
    expect(s.ok).toBe(false);
    expect(s.detail).toContain("deletionRunEnabledSince mancante");
  });

  it("un errore in un'azienda non ferma le altre", async () => {
    scope.throwFor.add(ids.OLD);
    const s = await cancellazioni(base);
    expect(s.ok).toBe(false);
    expect(s.detail).toContain(`${ids.OLD}: motore guasto`);
    expect(calls()).toEqual([ids.OLD, ids.NEW, ids.STARTED]);
  });

  describe("blocchi (passo a)", () => {
    const converted = async (k: (typeof LOCK_KEYS)[number]) => (await platformDb.organizationDeletion.findUnique({ where: { organizationId: ids[k] } })) !== null;

    it("un blocco oltre i giorni con l'avviso finale valido diventa una cancellazione locked_expiry; i cancelli chiusi no", async () => {
      await setSettings({ autoDeleteLocked: true, autoDeleteLockedSince: at(-2 * DAY) });
      await cancellazioni(base);
      const d = await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: ids.LOCKED } });
      expect(d).toMatchObject({ origin: "locked_expiry", state: "scheduled", requestedById: null });
      expect(d.scheduledFor).toEqual(base);
      expect((await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: ids.LOCKED } })).status).toBe("deleting");
      expect(calls()).toContain(ids.LOCKED);
      // avviso di 3 giorni, a 19 ore, di 8 giorni, blocco di soli 30 giorni, sospesa
      for (const k of ["LOCKED3", "EARLY", "AGED", "YOUNG", "SUSP"] as const) expect(await converted(k)).toBe(false);
      expect((await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: ids.SUSP } })).status).toBe("suspended");
      expect(await platformDb.organizationDeletion.findUnique({ where: { organizationId: "default-organization" } })).toBeNull();
    });

    it("un avviso accodato prima di autoDeleteLockedSince non basta", async () => {
      await setSettings({ autoDeleteLocked: true, autoDeleteLockedSince: at(-20 * HOUR) });
      await cancellazioni(base);
      expect(await converted("LOCKED")).toBe(false);
    });

    it("con autoDeleteLocked spento o autoDeleteLockedSince nullo non parte niente", async () => {
      await setSettings({ autoDeleteLocked: false, autoDeleteLockedSince: at(-2 * DAY) });
      await cancellazioni(base);
      await setSettings({ autoDeleteLocked: true, autoDeleteLockedSince: null });
      await cancellazioni(base);
      expect(await converted("LOCKED")).toBe(false);
    });

    it("con l'esecuzione accesa ma deletionRunEnabledSince nullo nessun blocco si converte", async () => {
      await setSettings({ autoDeleteLocked: true, autoDeleteLockedSince: at(-2 * DAY), deletionRunEnabledSince: null });
      await cancellazioni(base);
      expect(await converted("LOCKED")).toBe(false);
    });

    it("un avviso accodato prima della riaccensione dell'esecuzione non basta", async () => {
      await setSettings({ autoDeleteLocked: true, autoDeleteLockedSince: at(-3 * DAY), deletionRunEnabledSince: at(-20 * HOUR) });
      await cancellazioni(base);
      expect(await converted("LOCKED")).toBe(false);
      expect(lockedNoticeSince({ autoDeleteLockedSince: at(-3 * DAY), deletionRunEnabledSince: at(-20 * HOUR) })).toEqual(at(-20 * HOUR));
    });

    it("con l'esecuzione spenta non parte niente", async () => {
      await setSettings({ deletionRunEnabled: false, autoDeleteLocked: true, autoDeleteLockedSince: at(-2 * DAY) });
      await cancellazioni(base);
      expect(await converted("LOCKED")).toBe(false);
    });

    it("un blocco riattivato tra la fotografia delle aziende e il passo non si cancella", async () => {
      await setSettings({ autoDeleteLocked: true, autoDeleteLockedSince: at(-2 * DAY) });
      scope.afterSnapshot = async () => {
        await platformDb.subscription.update({
          where: { organizationId: ids.LOCKED },
          data: { status: "active", trialEndsAt: null, lastDeletionWarningDays: null, deletionWarnedAt: null },
        });
        scope.afterSnapshot = null;
      };
      await cancellazioni(base);
      expect(await converted("LOCKED")).toBe(false);
      expect(calls()).not.toContain(ids.LOCKED);
      expect((await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: ids.LOCKED } })).status).toBe("active");
    });

    it("una richiesta il cui avviso e' stato azzerato dopo la fotografia non parte", async () => {
      scope.afterSnapshot = async () => {
        await platformDb.subscription.update({ where: { organizationId: ids.OLD }, data: { lastDeletionWarningDays: null, deletionWarnedAt: null } });
        scope.afterSnapshot = null;
      };
      await cancellazioni(base);
      expect(calls()).not.toContain(ids.OLD);
      await platformDb.subscription.update({ where: { organizationId: ids.OLD }, data: { lastDeletionWarningDays: 1, deletionWarnedAt: at(-30 * HOUR) } });
    });
  });
});
