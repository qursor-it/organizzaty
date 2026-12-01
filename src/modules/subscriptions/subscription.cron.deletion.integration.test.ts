import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import { flushMailQueue } from "@/modules/mailer/mail-queue";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { invalidateEntitlements } from "./subscription.entitlements";
import { setSubscriptionStatus } from "./subscription.service";

/**
 * Il passo `avvisi-cancellazione` del cron sul database vero. Si guardano solo le aziende create qui;
 * le impostazioni di piattaforma si rimettono come erano. Il tempo e' quello passato a `runCronTick`.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
vi.mock("@/modules/email-accounts/email-account.service", () => ({ syncAllAccounts: vi.fn(async () => []) }));
vi.mock("@/modules/exports/export.job", () => ({
  cleanupExports: vi.fn(async () => ({ expiredJobs: 0, failedJobs: 0, droppedDatabases: 0 })),
}));

const fault = vi.hoisted(() => ({ all: false, audience: null as string | null }));
vi.mock("./subscription.notify", async (importOriginal) => {
  const real = await importOriginal<typeof import("./subscription.notify")>();
  return {
    ...real,
    announceSubscriptionWarning: vi.fn(async (input: Parameters<typeof real.announceSubscriptionWarning>[0]) => {
      if (fault.all || (fault.audience && input.audience === fault.audience)) throw new Error("invio guasto");
      return real.announceSubscriptionWarning(input);
    }),
  };
});

// Il giro lavora solo sulle aziende create qui (le liste si filtrano) e il passo `cancellazioni` non esegue niente: qui si provano gli avvisi.
const scope = vi.hoisted(() => ({ orgs: new Set<string>() }));
vi.mock("./subscription.repository", async (importOriginal) => {
  const real = await importOriginal<typeof import("./subscription.repository")>();
  const mine = <T extends { organizationId: string }>(rows: T[]) => rows.filter((r) => scope.orgs.has(r.organizationId));
  return {
    ...real,
    listSubscriptionsWithPlan: async () => mine(await real.listSubscriptionsWithPlan()),
    listScheduledDeletions: async () => mine(await real.listScheduledDeletions()),
    listDueDeletions: async () => [],
  };
});
vi.mock("./subscription.cron.cleanup", () => ({
  runPendingStorageOps: async () => ({ detail: "prova" }),
  runPendingUserErasures: async () => ({ detail: "prova" }),
  runLegalProofPrune: async () => ({ detail: "prova" }),
  observeAccountsWithoutOrganization: async () => ({ detail: "prova" }),
}));
vi.mock("@/modules/org-deletion/org-deletion.engine", () => ({ runOrganizationDeletion: vi.fn(async () => ({ outcome: "skipped", detail: "prova" })) }));
vi.mock("@/modules/org-deletion/org-deletion.repository", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/org-deletion/org-deletion.repository")>();
  return { ...real, writeRequest: vi.fn(async () => ({ ok: false, reason: "status_not_allowed" })) };
});

import { finalNoticeValid, runCronTick } from "./subscription.cron";
import { claimDeletionNotice } from "./subscription.repository";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const ownerId = "u-zinteg-del-owner";
const memberId = "u-zinteg-del-member";
const ids = { L1: "", L2: "", L3: "", L4: "", S: "", R: "", N: "" };
const mine = () => Object.values(ids);
const base = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (ms: number) => new Date(base.getTime() + ms);
let mailDir = "";
let smtp: Awaited<ReturnType<typeof startSmtpStub>> | null = null;
let savedSettings: { deletionRunEnabled: boolean; deletionRunEnabledSince: Date | null; autoDeleteLocked: boolean; autoDeleteLockedSince: Date | null; lockedDeleteDays: number } | null = null;
const savedEnv = { ...process.env };

const setSettings = (data: { deletionRunEnabled?: boolean; deletionRunEnabledSince?: Date | null; autoDeleteLocked?: boolean; autoDeleteLockedSince?: Date | null }) =>
  platformDb.platformSettings.update({ where: { id: "platform" }, data });
const row = (org: string) => platformDb.subscription.findUniqueOrThrow({ where: { organizationId: org } });
const notices = (org: string) =>
  platformDb.notification.findMany({ where: { organizationId: org, type: "subscription_warning", entityId: { contains: ":deletion:" } } });
const clearNotices = async () => {
  await platformDb.notification.deleteMany({ where: { organizationId: { in: mine() } } });
  await platformDb.subscription.updateMany({ where: { organizationId: { in: mine() } }, data: { lastDeletionWarningDays: null, deletionWarnedAt: null } });
};
const state = async (org: string) => {
  const r = await row(org);
  return { days: r.lastDeletionWarningDays, warnedAt: r.deletionWarnedAt };
};
const EMPTY = { days: null, warnedAt: null };

beforeAll(async () => {
  mailDir = await mkdtemp(path.join(tmpdir(), "qb-cron-del-mail-"));
  smtp = await startSmtpStub({ dir: mailDir });
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: "false",
    SMTP_USER: "u",
    SMTP_PASSWORD: "p",
    MAIL_FROM: "noreply@qursor.it",
    APP_URL: "https://app.example.test",
  });
  const s = await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
  savedSettings = {
    deletionRunEnabled: s.deletionRunEnabled,
    deletionRunEnabledSince: s.deletionRunEnabledSince,
    autoDeleteLocked: s.autoDeleteLocked,
    autoDeleteLockedSince: s.autoDeleteLockedSince,
    lockedDeleteDays: s.lockedDeleteDays,
  };
  await platformDb.platformSettings.update({ where: { id: "platform" }, data: { lockedDeleteDays: 60 } });
  for (const k of Object.keys(ids) as (keyof typeof ids)[]) {
    ids[k] = (await createTestOrganization({ data: { name: `ZIntegTest Del ${k}` } })).id;
    scope.orgs.add(ids[k]);
  }
  const trialEnded = (org: string, daysAgo: number, status: "trial" | "suspended" = "trial") =>
    platformDb.subscription.update({ where: { organizationId: org }, data: { status, trialEndsAt: at(-daysAgo * DAY) } });
  await trialEnded(ids.L1, 70);
  await trialEnded(ids.L2, 63);
  await trialEnded(ids.L3, 70);
  await trialEnded(ids.L4, 58);
  await trialEnded(ids.S, 70, "suspended");
  await trialEnded(ids.N, 70);
  await platformDb.subscription.update({ where: { organizationId: ids.R }, data: { status: "deleting" } });
  await platformDb.organizationDeletion.create({
    data: { organizationId: ids.R, origin: "owner", requestedAt: base, scheduledFor: at(2.5 * DAY), previousStatus: "active", state: "scheduled" },
  });
  for (const id of mine()) invalidateEntitlements(id);
  for (const id of [ownerId, memberId]) {
    await platformDb.user.upsert({ where: { id }, create: { id, name: id, email: `${id}@test.local` }, update: {} });
  }
  for (const org of [ids.L1, ids.L2, ids.L3, ids.L4, ids.S, ids.R]) {
    await platformDb.membership.create({ data: { organizationId: org, userId: ownerId, role: Role.owner } });
  }
  for (const org of [ids.L1, ids.R]) await platformDb.membership.create({ data: { organizationId: org, userId: memberId, role: Role.member } });
}, 60_000);

// Ogni caso riparte da solo: stato, notifiche e impostazioni delle aziende del test, senza dipendere dall'ordine.
// `runCronTick` lavora su tutto il database delle prove, ma le asserzioni guardano solo queste aziende.
beforeEach(async () => {
  fault.all = false;
  fault.audience = null;
  await clearNotices();
  await platformDb.subscription.update({ where: { organizationId: ids.L3 }, data: { lastDeletionWarningDays: 1, deletionWarnedAt: at(-30 * DAY) } });
  await setSettings({ deletionRunEnabled: true, deletionRunEnabledSince: at(-3 * DAY), autoDeleteLocked: true, autoDeleteLockedSince: at(-1 * HOUR) });
});

afterAll(async () => {
  if (savedSettings) await platformDb.platformSettings.update({ where: { id: "platform" }, data: savedSettings });
  await platformDb.notification.deleteMany({ where: { organizationId: { in: mine() } } });
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { in: mine() } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: mine() } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: [ownerId, memberId] } } });
  await platformDb.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
  await deleteTestOrganizations({ where: { id: { in: mine() } } });
  await flushMailQueue();
  await smtp?.close();
  for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"]) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await rm(mailDir, { recursive: true, force: true });
  await disconnectDb();
}, 60_000);

describe("avvisi-cancellazione", () => {
  it("e' il passo dopo aziende-bloccate", async () => {
    await setSettings({ deletionRunEnabled: false });
    const names = (await runCronTick(base)).steps.map((s) => s.name);
    expect(names.indexOf("avvisi-cancellazione")).toBe(names.indexOf("aziende-bloccate") + 1);
  });

  it("con esecuzione spenta, o con autoDeleteLocked spento, nessun avviso per i blocchi nemmeno con aziende oltre i 60 giorni", async () => {
    await clearNotices();
    await setSettings({ deletionRunEnabled: false, autoDeleteLocked: true, autoDeleteLockedSince: at(-1 * DAY) });
    await runCronTick(base);
    for (const org of mine()) expect(await notices(org)).toHaveLength(0);
    for (const org of mine()) expect(await state(org)).toEqual(EMPTY);
    await setSettings({ deletionRunEnabled: true, autoDeleteLocked: false });
    await runCronTick(base);
    for (const org of [ids.L1, ids.L2, ids.L3, ids.L4, ids.S, ids.N]) {
      expect(await notices(org)).toHaveLength(0);
      expect(await state(org)).toEqual(EMPTY);
    }
    // La richiesta e' un'altra cosa: con l'esecuzione accesa la sua data e' vera anche con autoDeleteLocked spento.
    expect((await state(ids.R)).days).toBe(3);
    await clearNotices();
  });

  it("accensione con aziende oltre i 60 giorni: avviso finale a tutte (anche con uno vecchio di 30 giorni), sospese mai", async () => {
    await runCronTick(base);
    for (const org of [ids.L1, ids.L2, ids.L3]) {
      expect(await state(org)).toEqual({ days: 1, warnedAt: base });
      expect(finalNoticeValid(await state(org), at(-1 * HOUR), base)).toBe(false);
    }
    expect(await state(ids.L4)).toEqual({ days: 3, warnedAt: base });
    expect(await state(ids.R)).toEqual({ days: 3, warnedAt: base });
    expect(await state(ids.S)).toEqual(EMPTY);
    expect(await notices(ids.S)).toHaveLength(0);
    // Owner e membri.
    const l1 = await notices(ids.L1);
    expect(l1.map((n) => n.userId).sort()).toEqual([memberId, ownerId].sort());
    expect((await notices(ids.R)).map((n) => n.userId).sort()).toEqual([memberId, ownerId].sort());
    expect(l1.every((n) => n.title.includes("domani"))).toBe(true);
    // Nessuna riga in piu' al giro dopo.
    await runCronTick(base);
    expect(await notices(ids.L1)).toHaveLength(2);
    expect(await state(ids.L1)).toEqual({ days: 1, warnedAt: base });
  });

  it("finestra: a 19 ore non vale, a 21 ore vale, dopo 8 giorni un avviso nuovo e non la cancellazione", async () => {
    const since = at(-1 * HOUR);
    await runCronTick(base);
    await runCronTick(at(19 * HOUR));
    expect(finalNoticeValid(await state(ids.L1), since, at(19 * HOUR))).toBe(false);
    expect((await state(ids.L1)).warnedAt).toEqual(base);
    await runCronTick(at(21 * HOUR));
    for (const org of [ids.L1, ids.L2, ids.L3]) {
      expect((await state(org)).warnedAt).toEqual(base);
      expect(finalNoticeValid(await state(org), since, at(21 * HOUR))).toBe(true);
    }
    const later = at(8 * DAY);
    await runCronTick(later);
    for (const org of [ids.L1, ids.L2, ids.L3]) {
      expect((await state(org)).warnedAt).toEqual(later);
      expect(finalNoticeValid(await state(org), since, later)).toBe(false);
    }
  });

  it("spegnere e riaccendere autoDeleteLocked sposta Since e invalida gli avvisi precedenti", async () => {
    const since = at(8 * DAY + HOUR);
    await runCronTick(base);
    await setSettings({ autoDeleteLocked: true, autoDeleteLockedSince: since });
    const now = at(8 * DAY + 2 * HOUR);
    await runCronTick(now);
    expect((await state(ids.L1)).warnedAt).toEqual(now);
    expect(finalNoticeValid(await state(ids.L1), since, at(8 * DAY + 23 * HOUR))).toBe(true);
  });

  it("senza posta o APP_URL non scrive niente", async () => {
    await clearNotices();
    delete process.env.APP_URL;
    const noUrl = (await runCronTick(base)).steps.find((x) => x.name === "avvisi-cancellazione");
    expect(noUrl?.ok).toBe(false);
    expect(noUrl?.detail).toMatch(/posta o APP_URL/);
    for (const org of [ids.L1, ids.L2, ids.L4, ids.N, ids.R]) expect(await state(org)).toEqual(EMPTY);
    process.env.APP_URL = "https://app.example.test";
    const host = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    const noMail = (await runCronTick(base)).steps.find((x) => x.name === "avvisi-cancellazione");
    expect(noMail?.ok).toBe(false);
    for (const org of [ids.L1, ids.L2, ids.L4, ids.N, ids.R]) expect(await state(org)).toEqual(EMPTY);
    process.env.SMTP_HOST = host;
  });

  it("un'azienda senza destinatari non scrive: la soglia torna libera", async () => {
    await runCronTick(base);
    expect(await state(ids.N)).toEqual(EMPTY);
    expect((await state(ids.L1)).days).toBe(1);
  });

  it("un claim senza accodamento lascia l'ora nulla: nessun avviso finale valido, e il giro dopo lo rimanda", async () => {
    const before = await state(ids.L2);
    expect(await claimDeletionNotice(ids.L2, 1, before)).toBe(true);
    const claimed = await state(ids.L2);
    expect(claimed).toEqual({ days: 1, warnedAt: null });
    expect(finalNoticeValid(claimed, at(-1 * HOUR), at(30 * HOUR))).toBe(false);
    await runCronTick(at(30 * HOUR));
    expect((await state(ids.L2)).warnedAt).toEqual(at(30 * HOUR));
  });

  it("un invio che lancia rilascia la soglia e non scrive l'ora", async () => {
    fault.all = true;
    const r = await runCronTick(base);
    const s = r.steps.find((x) => x.name === "avvisi-cancellazione");
    expect(s?.ok).toBe(false);
    expect(s?.detail).toContain("invio guasto");
    for (const org of [ids.L1, ids.L2, ids.R]) expect(await state(org)).toEqual(EMPTY);
    expect(await state(ids.L3)).toEqual({ days: 1, warnedAt: at(-30 * DAY) });
  });

  it("se gli owner sono stati avvisati e i membri no, l'avviso e' partito e resta scritto", async () => {
    fault.audience = "members";
    await runCronTick(base);
    expect(await state(ids.L1)).toEqual({ days: 1, warnedAt: base });
    expect((await notices(ids.L1)).map((n) => n.userId)).toEqual([ownerId]);
  });

  it("l'avviso di una richiesta dice la data e l'annullo, mai 'riattiva il piano'", async () => {
    await runCronTick(base);
    const owner = (await notices(ids.R)).find((n) => n.userId === ownerId);
    expect(owner?.title).toMatch(/verrà cancellata il \d{1,2}\/\d{1,2}\/\d{4}, come richiesto/);
    expect(owner?.snippet).not.toMatch(/piano|bloccata/i);
    expect(owner?.url).toBe("/bloccato");
    const blocco = (await notices(ids.L2)).find((n) => n.userId === ownerId);
    expect(blocco?.snippet).toMatch(/riattiva il piano/);
  });

  it("l'avviso finale di una richiesta scaduta non mostra una data passata", async () => {
    await platformDb.organizationDeletion.update({ where: { organizationId: ids.R }, data: { scheduledFor: at(-1 * DAY) } });
    try {
      await runCronTick(base);
    } finally {
      await platformDb.organizationDeletion.update({ where: { organizationId: ids.R }, data: { scheduledFor: at(2.5 * DAY) } });
    }
    const owner = (await notices(ids.R)).find((n) => n.userId === ownerId);
    expect(owner?.title).toBe("L'azienda verrà cancellata domani, come richiesto");
  });

  it("dopo la riaccensione dell'esecuzione un blocco avvisato prima riceve un nuovo avviso finale", async () => {
    await setSettings({ autoDeleteLockedSince: at(-3 * DAY), deletionRunEnabledSince: at(-10 * HOUR) });
    await platformDb.subscription.update({ where: { organizationId: ids.L2 }, data: { lastDeletionWarningDays: 1, deletionWarnedAt: at(-30 * HOUR) } });
    await runCronTick(base);
    expect((await state(ids.L2)).warnedAt).toEqual(base);
  });

  it("senza deletionRunEnabledSince nessun avviso alle richieste", async () => {
    await setSettings({ deletionRunEnabledSince: null });
    await runCronTick(base);
    expect((await notices(ids.R)).length).toBe(0);
  });

  it("la richiesta della piattaforma non dice 'come richiesto'", async () => {
    await platformDb.organizationDeletion.update({ where: { organizationId: ids.R }, data: { origin: "platform" } });
    try {
      await runCronTick(base);
    } finally {
      await platformDb.organizationDeletion.update({ where: { organizationId: ids.R }, data: { origin: "owner" } });
    }
    const owner = (await notices(ids.R)).find((n) => n.userId === ownerId);
    expect(owner?.title).toMatch(/verrà cancellata il \d{1,2}\/\d{1,2}\/\d{4}$/);
  });

  it("con autoDeleteLocked acceso e autoDeleteLockedSince nulla non parte nessun avviso di blocco", async () => {
    await setSettings({ autoDeleteLocked: true, autoDeleteLockedSince: null });
    await runCronTick(base);
    for (const org of [ids.L1, ids.L2, ids.L4]) expect((await notices(org)).length).toBe(0);
  });

  it("la default-organization non e' mai tra i bersagli", async () => {
    const def = await platformDb.subscription.findUnique({ where: { organizationId: "default-organization" } });
    await runCronTick(base);
    const after = await platformDb.subscription.findUnique({ where: { organizationId: "default-organization" } });
    expect(after?.lastDeletionWarningDays ?? null).toBe(def?.lastDeletionWarningDays ?? null);
    expect(after?.deletionWarnedAt ?? null).toEqual(def?.deletionWarnedAt ?? null);
  });

  it("attivare o riattivare un'azienda azzera le soglie", async () => {
    await setSubscriptionStatus(ids.L1, { status: "active", currentPeriodEndsAt: null, trialEndsAt: null });
    expect(await state(ids.L1)).toEqual(EMPTY);
    await platformDb.subscription.update({ where: { organizationId: ids.S }, data: { lastDeletionWarningDays: 3, deletionWarnedAt: base } });
    await setSubscriptionStatus(ids.S, { status: "trial" });
    expect(await state(ids.S)).toEqual(EMPTY);
  });
});
