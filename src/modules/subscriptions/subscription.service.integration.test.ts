import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { getEntitlements, invalidateEntitlements } from "./subscription.entitlements";
import {
  createTrialSubscription,
  createUnlimitedActiveSubscription,
  setOrganizationOverrides,
  setSubscriptionStatus,
  updatePlanLimits,
  updatePlatformSettings,
} from "./subscription.service";

/**
 * Servizio per B5 e `getEntitlements` sul database vero: ogni scrittura si vede subito
 * (cache invalidata), i valori speciali (`unlimited`, `null`) arrivano come -1 e NULL.
 */
const hasRoles = Boolean(process.env.DATABASE_URL_APP?.trim() && process.env.DATABASE_URL_PLATFORM?.trim());
const actor = { id: "zinteg-admin", email: "zinteg-admin@example.com", name: "Admin" } as PlatformAdminActor;
let orgA = "";
let orgB = "";
let teamPlanId = "";
let originalTeam: { storageLimitBytes: bigint | null; userLimit: number | null; provisional: boolean };

beforeAll(async () => {
  orgA = (await platformDb.organization.create({ data: { name: "ZIntegTest SubSvc A" } })).id;
  orgB = (await platformDb.organization.create({ data: { name: "ZIntegTest SubSvc B" } })).id;
  const team = await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } });
  teamPlanId = team.id;
  originalTeam = {
    storageLimitBytes: team.storageLimitBytes,
    userLimit: team.userLimit,
    provisional: team.provisional,
  };
  await createTrialSubscription(orgA);
  await createTrialSubscription(orgB);
}, 60_000);

afterAll(async () => {
  await platformDb.plan.update({ where: { id: teamPlanId }, data: originalTeam });
  invalidateEntitlements();
  await platformDb.auditLog.deleteMany({ where: { entityType: "Subscription", entityId: { in: await subIds() } } });
  await platformDb.subscription.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
  await platformDb.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
  await disconnectDb();
}, 60_000);

async function subIds() {
  const rows = await platformDb.subscription.findMany({ where: { organizationId: { in: [orgA, orgB] } }, select: { id: true } });
  return rows.map((r) => r.id);
}

describe("createTrialSubscription", () => {
  it("prova nella fascia team, per i giorni di PlatformSettings, senza override", async () => {
    const now = new Date("2026-10-07T12:00:00Z");
    const sub = await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: orgA }, include: { plan: true } });
    expect(sub.status).toBe("trial");
    expect(sub.plan.key).toBe("team");
    expect(sub.storageLimitBytesOverride).toBeNull();
    const days = (sub.trialEndsAt!.getTime() - sub.createdAt.getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(14.1);
    const e = await getEntitlements(orgA, now);
    expect(e.state).toBe("trial");
    expect(e.writable).toBe(true);
  });

  it("una fascia sconosciuta e' un errore", async () => {
    await expect(createTrialSubscription(orgA, "non-esiste")).rejects.toThrow("Fascia sconosciuta");
  });
});

describe("createUnlimitedActiveSubscription", () => {
  it("attivo senza date e senza limiti", async () => {
    const org = (await platformDb.organization.create({ data: { name: "ZIntegTest SubSvc Unl" } })).id;
    try {
      await createUnlimitedActiveSubscription(org);
      const e = await getEntitlements(org);
      expect(e.state).toBe("active");
      expect(e.limits).toEqual({ storageBytes: null, users: null });
      expect(e.limitSource.storageBytes).toBe("override");
    } finally {
      await platformDb.subscription.deleteMany({ where: { organizationId: org } });
      await platformDb.organization.delete({ where: { id: org } });
      invalidateEntitlements(org);
    }
  });
});

describe("setOrganizationOverrides", () => {
  it("un valore vince sulla fascia e si vede subito", async () => {
    const prima = await getEntitlements(orgA);
    expect(prima.limitSource.users).toBe("plan");
    await setOrganizationOverrides(orgA, { users: 42 });
    const dopo = await getEntitlements(orgA);
    expect(dopo.limits.users).toBe(42);
    expect(dopo.limitSource).toMatchObject({ users: "override", storageBytes: "plan" });
  });

  it("unlimited salva -1 e il limite diventa null", async () => {
    await setOrganizationOverrides(orgA, { storageBytes: "unlimited" });
    const row = await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: orgA } });
    expect(row.storageLimitBytesOverride).toBe(BigInt(-1));
    const e = await getEntitlements(orgA);
    expect(e.limits.storageBytes).toBeNull();
    expect(e.limitSource.storageBytes).toBe("override");
  });

  it("null torna alla fascia", async () => {
    await setOrganizationOverrides(orgA, { storageBytes: null, users: null });
    const row = await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: orgA } });
    expect(row.storageLimitBytesOverride).toBeNull();
    expect(row.userLimitOverride).toBeNull();
    const e = await getEntitlements(orgA);
    expect(e.limitSource).toEqual({ storageBytes: "plan", users: "plan" });
  });

  it("due aziende non si influenzano", async () => {
    await setOrganizationOverrides(orgA, { users: 5 });
    expect((await getEntitlements(orgA)).limits.users).toBe(5);
    expect((await getEntitlements(orgB)).limitSource.users).toBe("plan");
    await setOrganizationOverrides(orgA, { users: null });
  });

  it("scrive una riga di audit nel contesto dell'azienda e la stessa nel registro di piattaforma", async () => {
    await setOrganizationOverrides(orgB, { users: 9 }, { userId: null, platformActor: actor });
    const sub = await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: orgB } });
    const rows = await platformDb.auditLog.findMany({
      where: { entityType: "Subscription", entityId: sub.id, action: "subscription.overrides_changed" },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].organizationId).toBe(orgB);
    expect(rows[0].after).toMatchObject({ userLimitOverride: 9 });
    const platformRows = await platformDb.platformAuditLog.findMany({
      where: { organizationId: orgB, entityId: sub.id, action: "subscription.overrides_changed" },
    });
    expect(platformRows).toHaveLength(1);
    expect(platformRows[0].actorUserId).toBe(actor.id);
    expect(platformRows[0].actorEmail).toBe(actor.email);
    expect(platformRows[0].before).toEqual(rows[0].before);
    expect(platformRows[0].after).toEqual(rows[0].after);
    await setOrganizationOverrides(orgB, { users: null });
  });

  it("un'azienda senza abbonamento e' un errore", async () => {
    await expect(setOrganizationOverrides("non-esiste", { users: 1 })).rejects.toThrow("Abbonamento mancante");
  });
});

describe("setSubscriptionStatus", () => {
  it("cambia stato e date, e lo stato calcolato si aggiorna subito", async () => {
    const ieri = new Date(Date.now() - 86_400_000);
    await setSubscriptionStatus(orgA, { status: "trial", trialEndsAt: ieri });
    const bloccata = await getEntitlements(orgA);
    expect(bloccata.state).toBe("locked");
    expect(bloccata.writable).toBe(false);
    expect(bloccata.lockedSince?.getTime()).toBe(ieri.getTime());

    await setSubscriptionStatus(orgA, { status: "active", currentPeriodEndsAt: null });
    expect((await getEntitlements(orgA)).state).toBe("active");

    await setSubscriptionStatus(orgA, { status: "suspended" });
    expect((await getEntitlements(orgA)).state).toBe("suspended");
    // L'altra azienda non cambia.
    expect((await getEntitlements(orgB)).state).toBe("trial");
  });

  it("cambia fascia con planId e scrive l'audit", async () => {
    const business = await platformDb.plan.findUniqueOrThrow({ where: { key: "business" } });
    await setSubscriptionStatus(orgA, { status: "active", planId: business.id });
    expect((await getEntitlements(orgA)).planKey).toBe("business");
    const sub = await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: orgA } });
    const rows = await platformDb.auditLog.findMany({
      where: { entityType: "Subscription", entityId: sub.id, action: "subscription.status_changed" },
    });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.organizationId === orgA)).toBe(true);
    const platformRows = await platformDb.platformAuditLog.findMany({
      where: { organizationId: orgA, entityId: sub.id, action: "subscription.status_changed" },
    });
    expect(platformRows).toHaveLength(rows.length);
    expect(platformRows.every((r) => r.actorUserId === null)).toBe(true);
    await setSubscriptionStatus(orgA, { planId: teamPlanId });
  });
});

describe("updatePlanLimits", () => {
  it("cambia i valori della fascia, spegne provisional e le aziende lo vedono subito", async () => {
    await getEntitlements(orgB);
    await updatePlanLimits(teamPlanId, { storageLimitBytes: 123456789, userLimit: null });
    const plan = await platformDb.plan.findUniqueOrThrow({ where: { id: teamPlanId } });
    expect(plan.storageLimitBytes).toBe(BigInt(123456789));
    expect(plan.provisional).toBe(false);
    const e = await getEntitlements(orgB);
    expect(e.limits).toEqual({ storageBytes: 123456789, users: null });
    expect(e.provisional).toBe(false);
  });
});

describe("validazione dei valori (M3)", () => {
  it("un override -5 o un decimale e' rifiutato e non scrive niente", async () => {
    await expect(setOrganizationOverrides(orgA, { users: -5 })).rejects.toThrow();
    await expect(setOrganizationOverrides(orgA, { storageBytes: 1.5 })).rejects.toThrow();
    const sub = await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: orgA } });
    expect(sub.userLimitOverride).toBeNull();
    expect(sub.storageLimitBytesOverride).toBeNull();
  });

  it("-1 negli override vale 'nessun limite'", async () => {
    await setOrganizationOverrides(orgA, { users: -1 });
    expect((await getEntitlements(orgA)).limits.users).toBeNull();
    await setOrganizationOverrides(orgA, { users: null });
  });

  it("una fascia con valori negativi e' rifiutata e non cambia", async () => {
    const before = await platformDb.plan.findUniqueOrThrow({ where: { id: teamPlanId } });
    await expect(updatePlanLimits(teamPlanId, { userLimit: -1 })).rejects.toThrow();
    await expect(updatePlanLimits(teamPlanId, { storageLimitBytes: -100 })).rejects.toThrow();
    const after = await platformDb.plan.findUniqueOrThrow({ where: { id: teamPlanId } });
    expect(after.userLimit).toBe(before.userLimit);
    expect(after.storageLimitBytes).toBe(before.storageLimitBytes);
  });

  it("updatePlanLimits scrive solo in PlatformAuditLog, non nel registro dell'azienda di Qursor", async () => {
    const prima = await platformDb.platformAuditLog.count({
      where: { entityType: "Plan", entityId: teamPlanId, action: "plan.limits_changed" },
    });
    await updatePlanLimits(teamPlanId, { userLimit: 25 }, { platformActor: actor });
    const rows = await platformDb.platformAuditLog.findMany({
      where: { entityType: "Plan", entityId: teamPlanId, action: "plan.limits_changed" },
      orderBy: { createdAt: "asc" },
    });
    expect(rows).toHaveLength(prima + 1);
    expect(rows.at(-1)!.actorUserId).toBe(actor.id);
    expect(rows.at(-1)!.organizationId).toBeNull();
    expect(rows.at(-1)!.after).toMatchObject({ userLimit: 25, provisional: false });
    expect(await platformDb.auditLog.count({ where: { entityType: "Plan", entityId: teamPlanId } })).toBe(0);
  });
});

describe.skipIf(!hasRoles)("registro di piattaforma append-only", () => {
  it("un UPDATE o un DELETE da codice su platformDb fallisce con permission denied", async () => {
    const row = await platformDb.platformAuditLog.create({
      data: { action: "test.append_only", entityType: "ZIntegTest", entityId: "append-only" },
    });
    await expect(platformDb.platformAuditLog.update({ where: { id: row.id }, data: { reason: "x" } })).rejects.toThrow(/permission denied/);
    await expect(platformDb.platformAuditLog.delete({ where: { id: row.id } })).rejects.toThrow(/permission denied/);
  });
});

describe("updatePlatformSettings", () => {
  let original: { trialDays: number; lockedDeleteDays: number };
  beforeAll(async () => {
    original = await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
  });
  afterAll(async () => {
    await platformDb.platformSettings.update({
      where: { id: "platform" },
      data: { trialDays: original.trialDays, lockedDeleteDays: original.lockedDeleteDays },
    });
    invalidateEntitlements();
  });

  it("cambia i valori e scrive l'audit", async () => {
    await updatePlatformSettings({ trialDays: 21, lockedDeleteDays: 90 });
    const row = await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
    expect(row.trialDays).toBe(21);
    expect(row.lockedDeleteDays).toBe(90);
    const audit = await platformDb.platformAuditLog.findMany({
      where: { entityType: "PlatformSettings", action: "platform_settings.changed" },
      orderBy: { createdAt: "asc" },
    });
    expect(audit.at(-1)!.after).toMatchObject({ trialDays: 21, lockedDeleteDays: 90 });
    expect(audit.at(-1)!.before).toMatchObject({ trialDays: original.trialDays });
    expect(await platformDb.auditLog.count({ where: { entityType: "PlatformSettings" } })).toBe(0);
  });

  it("rifiuta giorni non validi senza scrivere", async () => {
    const before = await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
    await expect(updatePlatformSettings({ trialDays: 0 })).rejects.toThrow();
    await expect(updatePlatformSettings({ lockedDeleteDays: 2.5 })).rejects.toThrow();
    const after = await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
    expect(after.trialDays).toBe(before.trialDays);
  });
});
