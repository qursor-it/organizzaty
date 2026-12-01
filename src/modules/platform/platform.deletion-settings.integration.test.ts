import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/** Impostazioni delle cancellazioni (C2, 8a) sul database vero: accensione, ore di accensione, registro, anteprima. */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
const mail = vi.hoisted(() => ({ ready: true }));
vi.mock("@/modules/org-deletion/org-deletion.notices", () => ({ deletionNoticesReady: () => mail.ready }));

import { lockedConversionDue } from "@/modules/subscriptions/subscription.cron";
import { previewDeletions } from "@/modules/subscriptions/subscription.deletion-preview";
import { findSubscriptionWithPlan } from "@/modules/subscriptions/subscription.repository";
import { getPlatformSettings, savePlatformSettings } from "./platform.service";

const admin = { id: `zinteg-${randomUUID()}`, email: "zinteg-canc@test.local", name: "Admin" } as unknown as PlatformAdminActor;
const REASON = "Prova delle impostazioni di cancellazione";
const DAY = 86_400_000;
let saved: Record<string, unknown> = {};
let lockedOrg = "";
let youngOrg = "";

const row = () => platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
const audit = (reason: string) => platformDb.platformAuditLog.findMany({ where: { action: "deletion.settings_changed", actorUserId: admin.id, reason }, orderBy: { createdAt: "asc" } });

beforeAll(async () => {
  const s = await row();
  saved = {
    deletionGraceDays: s.deletionGraceDays,
    lockedDeleteDays: s.lockedDeleteDays,
    legalAcceptanceRetentionMonths: s.legalAcceptanceRetentionMonths,
    deletionRunEnabled: s.deletionRunEnabled,
    deletionRunEnabledSince: s.deletionRunEnabledSince,
    autoDeleteLocked: s.autoDeleteLocked,
    autoDeleteLockedSince: s.autoDeleteLockedSince,
  };
  lockedOrg = (await createTestOrganization({ data: { name: "ZIntegTest Canc8a Locked" } })).id;
  youngOrg = (await createTestOrganization({ data: { name: "ZIntegTest Canc8a Young" } })).id;
  const warnedAt = new Date(Date.now() - 30 * 3_600_000);
  await platformDb.subscription.update({
    where: { organizationId: lockedOrg },
    data: { status: "trial", trialEndsAt: new Date(Date.now() - 70 * DAY), lastDeletionWarningDays: 1, deletionWarnedAt: warnedAt },
  });
  await platformDb.subscription.update({
    where: { organizationId: youngOrg },
    data: { status: "trial", trialEndsAt: new Date(Date.now() - 10 * DAY), lastDeletionWarningDays: 1, deletionWarnedAt: warnedAt },
  });
}, 60_000);

beforeEach(async () => {
  mail.ready = true;
  await platformDb.platformSettings.update({
    where: { id: "platform" },
    data: { deletionRunEnabled: false, deletionRunEnabledSince: null, autoDeleteLocked: false, autoDeleteLockedSince: null, lockedDeleteDays: 60 },
  });
});

afterAll(async () => {
  await platformDb.platformSettings.update({ where: { id: "platform" }, data: saved as never });
  await deleteTestOrganizations({ where: { id: { in: [lockedOrg, youngOrg] } } });
  await disconnectDb();
}, 60_000);

describe("impostazioni delle cancellazioni", () => {
  it("l'accensione fallisce senza SMTP o APP_URL e non scrive niente ne' registro", async () => {
    mail.ready = false;
    await expect(savePlatformSettings(admin, { deletionRunEnabled: true }, `${REASON} senza posta`)).rejects.toThrow(/SMTP/);
    await expect(savePlatformSettings(admin, { autoDeleteLocked: true }, `${REASON} senza posta`)).rejects.toThrow(/SMTP/);
    const s = await row();
    expect(s.deletionRunEnabled).toBe(false);
    expect(s.deletionRunEnabledSince).toBeNull();
    expect(s.autoDeleteLockedSince).toBeNull();
    expect(await audit(`${REASON} senza posta`)).toHaveLength(0);
  });

  it("scrive l'ora solo nel passaggio da falso a vero e spegnere e' sempre possibile (anche senza posta)", async () => {
    await savePlatformSettings(admin, { deletionRunEnabled: true, autoDeleteLocked: true }, REASON);
    const first = await row();
    expect(first.deletionRunEnabledSince).toBeInstanceOf(Date);
    expect(first.autoDeleteLockedSince).toBeInstanceOf(Date);
    await new Promise((r) => setTimeout(r, 20));
    await savePlatformSettings(admin, { deletionRunEnabled: true, deletionGraceDays: 14 }, REASON);
    const again = await row();
    expect(again.deletionRunEnabledSince!.getTime()).toBe(first.deletionRunEnabledSince!.getTime());
    mail.ready = false;
    await savePlatformSettings(admin, { deletionRunEnabled: false, autoDeleteLocked: false }, REASON);
    const off = await row();
    expect(off.deletionRunEnabled).toBe(false);
    expect(off.autoDeleteLocked).toBe(false);
    expect(off.deletionRunEnabledSince!.getTime()).toBe(first.deletionRunEnabledSince!.getTime());
    expect((await getPlatformSettings(admin))?.deletionGraceDays).toBe(14);
  });

  it("registra deletion.settings_changed con motivo e valori, senza email di non amministratori", async () => {
    const reason = `${REASON} ${randomUUID()}`;
    await savePlatformSettings(admin, { deletionGraceDays: 21 }, reason);
    const rows = await audit(reason);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason, entityType: "PlatformSettings" });
    expect(JSON.stringify(rows[0]!.after)).toContain('"deletionGraceDays":21');
    expect(JSON.stringify(rows[0]!.before)).not.toContain("@");
    expect(JSON.stringify(rows[0]!.after)).not.toContain("@");
  });

  it("rifiuta ripensamento sotto 7 giorni e blocco sotto 30", async () => {
    await expect(savePlatformSettings(admin, { deletionGraceDays: 6 }, REASON)).rejects.toThrow();
    await expect(savePlatformSettings(admin, { lockedDeleteDays: 29 }, REASON)).rejects.toThrow();
  });
});

describe("anteprima di cosa cancellerebbe il giro", () => {
  it("coincide con le regole del cron (lockedConversionDue) e non include la default-organization", async () => {
    await savePlatformSettings(admin, { deletionRunEnabled: true, autoDeleteLocked: true }, REASON);
    // L'avviso e' di 30 ore fa: le accensioni vanno messe prima.
    const before = new Date(Date.now() - 3 * DAY);
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { deletionRunEnabledSince: before, autoDeleteLockedSince: before } });
    const settings = await row();
    const now = new Date();
    const preview = await previewDeletions(now);
    const mine = preview.lockedExpired.filter((i) => [lockedOrg, youngOrg].includes(i.organizationId));
    expect(mine.map((i) => i.organizationId)).toEqual([lockedOrg]);
    const sub = (await findSubscriptionWithPlan(lockedOrg))!;
    expect(mine[0]!.ready).toBe(lockedConversionDue(sub, settings, now));
    expect(mine[0]!.ready).toBe(true);
    expect(preview.lockedExpired.some((i) => i.organizationId === "default-organization")).toBe(false);
  });

  it("con gli interruttori spenti l'azienda e' candidata ma non pronta", async () => {
    const preview = await previewDeletions(new Date());
    const item = preview.lockedExpired.find((i) => i.organizationId === lockedOrg);
    expect(item).toEqual({ organizationId: lockedOrg, name: "ZIntegTest Canc8a Locked", ready: false });
  });
});

describe("anteprima delle richieste scadute (requestStartGate)", () => {
  it("una richiesta scaduta con avviso finale valido e' pronta, senza avviso e' in attesa", async () => {
    const waitOrg = (await createTestOrganization({ data: { name: "ZIntegTest Canc8a Wait" } })).id;
    try {
      const past = new Date(Date.now() - DAY);
      for (const [org, warned] of [[youngOrg, new Date(Date.now() - 30 * 3_600_000)], [waitOrg, null]] as const) {
        await platformDb.subscription.update({
          where: { organizationId: org },
          data: { status: "deleting", lastDeletionWarningDays: warned ? 1 : null, deletionWarnedAt: warned },
        });
        await platformDb.organizationDeletion.create({
          data: { organizationId: org, origin: "owner", requestedAt: new Date(Date.now() - 40 * DAY), scheduledFor: past, previousStatus: "active", state: "scheduled" },
        });
      }
      await savePlatformSettings(admin, { deletionRunEnabled: true }, REASON);
      await platformDb.platformSettings.update({ where: { id: "platform" }, data: { deletionRunEnabledSince: new Date(Date.now() - 3 * DAY) } });
      const preview = await previewDeletions(new Date());
      const by = (id: string) => preview.dueRequests.find((i) => i.organizationId === id);
      expect(by(youngOrg)).toMatchObject({ organizationId: youngOrg, ready: true });
      expect(by(waitOrg)).toMatchObject({ organizationId: waitOrg, ready: false });
    } finally {
      await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { in: [youngOrg, waitOrg] } } });
      await platformDb.subscription.update({ where: { organizationId: youngOrg }, data: { status: "trial" } });
      await deleteTestOrganizations({ where: { id: waitOrg } });
    }
  });
});

describe("richieste riapplicate dopo un ripristino", () => {
  it("origin restore e' pronta anche senza avviso finale", async () => {
    const org = (await createTestOrganization({ data: { name: "ZIntegTest Canc17a Restore" } })).id;
    try {
      await platformDb.subscription.update({ where: { organizationId: org }, data: { status: "deleting" } });
      await platformDb.organizationDeletion.create({
        data: { organizationId: org, origin: "restore", requestedAt: new Date(), scheduledFor: new Date(Date.now() - DAY), previousStatus: "active", state: "scheduled" },
      });
      await savePlatformSettings(admin, { deletionRunEnabled: true }, REASON);
      await platformDb.platformSettings.update({ where: { id: "platform" }, data: { deletionRunEnabledSince: new Date(Date.now() - 3 * DAY) } });
      const item = (await previewDeletions(new Date())).dueRequests.find((i) => i.organizationId === org);
      expect(item).toMatchObject({ organizationId: org, ready: true });
    } finally {
      await platformDb.organizationDeletion.deleteMany({ where: { organizationId: org } });
      await deleteTestOrganizations({ where: { id: org } });
    }
  });
});

describe("riga bloccata (M1)", () => {
  it("accendere e spegnere in parallelo non lascia l'ora vecchia: lo stato finale e' coerente con l'ora", async () => {
    await savePlatformSettings(admin, { deletionRunEnabled: true }, REASON);
    const old = new Date(Date.now() - 5 * DAY);
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { deletionRunEnabledSince: old } });
    await Promise.allSettled([
      savePlatformSettings(admin, { deletionRunEnabled: false }, REASON),
      savePlatformSettings(admin, { deletionRunEnabled: true }, REASON),
    ]);
    const s = await row();
    // Se alla fine e' acceso, l'accensione ha visto lo spegnimento: l'ora e' nuova. Se e' spento, l'ora non importa.
    if (s.deletionRunEnabled) expect(s.deletionRunEnabledSince!.getTime()).toBeGreaterThan(old.getTime());
  });
});
