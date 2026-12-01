import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";

/**
 * Fasce e impostazioni di piattaforma sul database vero: la modifica e la riga di registro stanno
 * nella stessa transazione, `getEntitlements` vede subito il valore nuovo, Qursor tiene i suoi moduli.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const auditControl = vi.hoisted(() => ({ fail: false }));
vi.mock("@/modules/platform/platform-audit", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/platform/platform-audit")>();
  return {
    ...real,
    recordPlatformAudit: vi.fn(async (...args: Parameters<typeof real.recordPlatformAudit>) => {
      if (auditControl.fail) throw new Error("audit rotto");
      return real.recordPlatformAudit(...args);
    }),
  };
});

import { getEntitlements, invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { createTrialSubscription, setDefaultPlan, updatePlanModules } from "@/modules/subscriptions/subscription.service";
import { getPlatformSettings, listPlans, savePlan, savePlatformSettings } from "./platform.service";

const admin = { id: `zinteg-${randomUUID()}`, email: "zinteg-piani@test.local", name: "Admin" } as unknown as PlatformAdminActor;
const REASON = "Revisione dei prezzi per il test";
const SUFFIX = randomUUID().slice(0, 8);
const planKeys: string[] = [];
const orgIds: string[] = [];
let planId = "";
let planKey = "";
let originalSettings: { trialDays: number; lockedDeleteDays: number; defaultPlanKey: string };
let originalTeamModules: { modules: string[]; allModules: boolean; provisional: boolean };

const plan = () => platformDb.plan.findUniqueOrThrow({ where: { id: planId } });
const auditRows = (action: string, entityId: string) =>
  platformDb.platformAuditLog.findMany({ where: { action, entityId, actorUserId: admin.id }, orderBy: { createdAt: "asc" } });

async function makeOrg(name: string, key?: string) {
  const org = await platformDb.organization.create({ data: { name: `ZIntegTest Piani ${name} ${SUFFIX}` } });
  orgIds.push(org.id);
  await createTrialSubscription(org.id, key);
  invalidateEntitlements(org.id);
  return org.id;
}

beforeAll(async () => {
  const s = await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
  originalSettings = { trialDays: s.trialDays, lockedDeleteDays: s.lockedDeleteDays, defaultPlanKey: s.defaultPlanKey };
  const team = await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } });
  originalTeamModules = { modules: team.modules, allModules: team.allModules, provisional: team.provisional };
});

beforeEach(async () => {
  auditControl.fail = false;
  planKey = `zinteg-${randomUUID().slice(0, 8)}`;
  planKeys.push(planKey);
  planId = (
    await platformDb.plan.create({
      data: { key: planKey, name: "Prova", sortOrder: 99, storageLimitBytes: BigInt(1000), userLimit: 3, allModules: true },
    })
  ).id;
});

afterAll(async () => {
  await platformDb.platformSettings.update({ where: { id: "platform" }, data: originalSettings as never });
  await platformDb.plan.update({ where: { key: "team" }, data: originalTeamModules });
  await platformDb.subscription.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organization.deleteMany({ where: { id: { in: orgIds } } });
  await platformDb.plan.deleteMany({ where: { key: { in: planKeys } } });
  invalidateEntitlements();
  await disconnectDb();
}, 60_000);

describe("savePlan", () => {
  it("scrive nome, prezzo, limiti e moduli con una riga di registro e si vede subito su un'azienda della fascia", async () => {
    const org = await makeOrg("fascia", planKey);
    expect((await getEntitlements(org)).limits.users).toBe(3);

    await savePlan(
      admin,
      planId,
      {
        details: { name: "Studio", priceCents: 4900 },
        limits: { storageLimitBytes: 2_000_000, userLimit: 10 },
        modules: { modules: ["notes", "projects"] },
      },
      REASON,
    );

    const row = await plan();
    expect(row).toMatchObject({ name: "Studio", priceCents: 4900, userLimit: 10, allModules: false, provisional: false });
    expect(row.storageLimitBytes).toBe(BigInt(2_000_000));
    expect(row.modules).toEqual(["notes", "projects"]);

    const e = await getEntitlements(org);
    expect(e.planName).toBe("Studio");
    expect(e.limits).toEqual({ storageBytes: 2_000_000, users: 10 });
    expect(e.modules).toEqual(["notes", "projects"]);
    expect(e.provisional).toBe(false);

    const rows = await auditRows("plan.changed", planId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: REASON, entityType: "Plan", actorEmail: admin.email });
    expect(JSON.stringify(rows[0]!.before)).toContain('"userLimit":3');
    expect(JSON.stringify(rows[0]!.after)).toContain('"name":"Studio"');
  });

  it("una fascia provvisoria torna non provvisoria alla prima modifica", async () => {
    await platformDb.plan.update({ where: { id: planId }, data: { provisional: true } });
    await savePlan(admin, planId, { details: { name: "Prova 2" } }, REASON);
    expect((await plan()).provisional).toBe(false);
  });

  it("rifiuta limiti negativi, nome vuoto e motivo corto senza toccare nulla ne' scrivere il registro", async () => {
    await expect(savePlan(admin, planId, { limits: { userLimit: -1 } }, REASON)).rejects.toThrow();
    await expect(savePlan(admin, planId, { limits: { storageLimitBytes: -5 } }, REASON)).rejects.toThrow();
    await expect(savePlan(admin, planId, { details: { name: "  " } }, REASON)).rejects.toThrow();
    await expect(savePlan(admin, planId, { details: { name: "X" } }, "corto")).rejects.toThrow("almeno 10");
    expect(await plan()).toMatchObject({ name: "Prova", userLimit: 3 });
    expect(await auditRows("plan.changed", planId)).toHaveLength(0);
  });

  it("se il registro non si scrive la fascia non cambia", async () => {
    auditControl.fail = true;
    await expect(savePlan(admin, planId, { details: { name: "Mai" }, limits: { userLimit: 99 } }, REASON)).rejects.toThrow("audit rotto");
    expect(await plan()).toMatchObject({ name: "Prova", userLimit: 3 });
  });

  it("fascia sconosciuta rifiutata", async () => {
    await expect(savePlan(admin, "non-esiste", { details: { name: "X" } }, REASON)).rejects.toThrow("Fascia sconosciuta");
  });

  it("Qursor con la fascia team ristretta a notes mantiene tutti i moduli (override `*`)", async () => {
    const team = await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } });
    await updatePlanModules(admin, team.id, { modules: ["notes"] }, REASON);
    invalidateEntitlements();
    const qursor = await getEntitlements("default-organization");
    expect(qursor.modules).toBeNull();
    const rows = await auditRows("plan.modules_changed", team.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reason).toBe(REASON);

    const other = await makeOrg("team", "team");
    expect((await getEntitlements(other)).modules).toEqual(["notes"]);
  });

  it("listPlans riporta valori e numero di aziende", async () => {
    await makeOrg("elenco", planKey);
    const found = (await listPlans(admin)).find((p) => p.id === planId);
    expect(found).toMatchObject({ key: planKey, userLimit: 3, storageLimitBytes: 1000, organizations: 1 });
  });
});

describe("impostazioni e fascia di prova", () => {
  it("setDefaultPlan rifiuta una chiave inesistente e non scrive il registro", async () => {
    await expect(setDefaultPlan(admin, "non-esiste", REASON)).rejects.toThrow("Fascia sconosciuta");
    expect((await getPlatformSettings(admin))?.defaultPlanKey).toBe(originalSettings.defaultPlanKey);
  });

  it("una nuova azienda creata dopo il cambio nasce nella fascia nuova", async () => {
    await setDefaultPlan(admin, planKey, REASON);
    expect((await getPlatformSettings(admin))?.defaultPlanKey).toBe(planKey);
    const org = await makeOrg("nuova");
    expect((await getEntitlements(org)).planKey).toBe(planKey);
    expect(await auditRows("platform_settings.default_plan_changed", "platform")).toHaveLength(1);
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { defaultPlanKey: originalSettings.defaultPlanKey } });
  });

  it("savePlatformSettings scrive giorni e fascia con una riga di registro", async () => {
    await savePlatformSettings(admin, { trialDays: 21, lockedDeleteDays: 90, defaultPlanKey: planKey }, REASON);
    const s = await getPlatformSettings(admin);
    expect(s).toMatchObject({ trialDays: 21, lockedDeleteDays: 90, defaultPlanKey: planKey });
    const rows = await platformDb.platformAuditLog.findMany({
      where: { action: "platform_settings.changed", actorUserId: admin.id },
      orderBy: { createdAt: "desc" },
    });
    expect(rows[0]).toMatchObject({ reason: REASON });
    expect(JSON.stringify(rows[0]!.after)).toContain('"trialDays":21');
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: originalSettings as never });
  });

  it("restano validati come in B3: prova e blocco da 1, fascia esistente", async () => {
    await expect(savePlatformSettings(admin, { trialDays: 0 }, REASON)).rejects.toThrow();
    await expect(savePlatformSettings(admin, { lockedDeleteDays: 5000 }, REASON)).rejects.toThrow();
    await expect(savePlatformSettings(admin, { defaultPlanKey: "non-esiste" }, REASON)).rejects.toThrow("Fascia sconosciuta");
    await expect(savePlatformSettings(admin, { trialDays: 10 }, "corto")).rejects.toThrow("almeno 10");
    const s = await getPlatformSettings(admin);
    expect(s?.trialDays).toBe(originalSettings.trialDays);
  });
});
