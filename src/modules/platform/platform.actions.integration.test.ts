import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import { OrganizationLockedError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";

/**
 * Azioni del pannello sulla scheda dell'azienda, sul database vero: ogni azione lascia la sua riga
 * di registro nella stessa transazione, `getEntitlements` vede subito il valore nuovo.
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

import { assertOrganizationWritable } from "@/modules/subscriptions/subscription.guard";
import { getEntitlements, invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { createTrialSubscription } from "@/modules/subscriptions/subscription.service";
import {
  activateOrganization,
  changePlan,
  extendTrial,
  reactivateOrganization,
  setOrganizationLimits,
  setSubscriptionNote,
  suspendOrganization,
} from "./platform.service";

const DAY = 86_400_000;
const actor = (): PlatformAdminActor => ({ id: `zinteg-${randomUUID()}`, email: "zinteg-pannello@test.local", name: "Admin" }) as unknown as PlatformAdminActor;
const admin = actor();
const REASON = "Richiesta del cliente per il test";
const orgIds: string[] = [];
let NAME = "";
let orgId = "";

const sub = () => platformDb.subscription.findUniqueOrThrow({ where: { organizationId: orgId } });
const rows = (action?: string) =>
  platformDb.platformAuditLog.findMany({ where: { organizationId: orgId, ...(action ? { action } : {}) }, orderBy: { createdAt: "asc" } });

// Il registro e' append-only anche per hub_platform: ogni test ha la sua azienda, le righe restano.
beforeEach(async () => {
  auditControl.fail = false;
  NAME = `ZIntegTest Azioni ${randomUUID().slice(0, 8)}`;
  orgId = (await platformDb.organization.create({ data: { name: NAME } })).id;
  orgIds.push(orgId);
  await createTrialSubscription(orgId);
  invalidateEntitlements(orgId);
});

afterAll(async () => {
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.subscription.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organization.deleteMany({ where: { id: { in: orgIds } } });
  await disconnectDb();
}, 60_000);

describe("azioni del pannello", () => {
  it("changePlan cambia la fascia, scrive la riga e rifiuta una fascia inesistente", async () => {
    const plans = await platformDb.plan.findMany({ select: { key: true } });
    const other = plans.map((p) => p.key).find((k) => k !== "team")!;
    await changePlan(admin, orgId, other);
    expect((await getEntitlements(orgId)).planKey).toBe(other);
    const [row] = await rows("subscription.plan_changed");
    expect(row).toMatchObject({ actorUserId: admin.id, actorEmail: admin.email, organizationId: orgId, entityType: "Subscription" });
    expect(row!.before).toBeTruthy();
    expect(row!.after).toBeTruthy();
    await expect(changePlan(admin, orgId, "non-esiste")).rejects.toThrow("Fascia sconosciuta");
    await changePlan(admin, orgId, other);
    expect(await rows("subscription.plan_changed")).toHaveLength(1);
  });

  it("extendTrial parte da oggi o dalla scadenza futura, 1-60 giorni, motivo di almeno 10 caratteri", async () => {
    const now = new Date("2026-10-12T10:00:00Z");
    const end = new Date(now.getTime() + 3 * DAY);
    await platformDb.subscription.update({ where: { organizationId: orgId }, data: { trialEndsAt: end } });
    await extendTrial(admin, orgId, { days: 5 }, REASON, now);
    expect((await sub()).trialEndsAt!.getTime()).toBe(end.getTime() + 5 * DAY);
    await platformDb.subscription.update({ where: { organizationId: orgId }, data: { trialEndsAt: new Date(now.getTime() - DAY) } });
    await extendTrial(admin, orgId, { days: 2 }, REASON, now);
    expect((await sub()).trialEndsAt!.getTime()).toBe(now.getTime() + 2 * DAY);
    const [, second] = await rows("subscription.trial_extended");
    expect(second!.reason).toBe(REASON);
    await expect(extendTrial(admin, orgId, { days: 0 }, REASON)).rejects.toThrow();
    await expect(extendTrial(admin, orgId, { days: -3 }, REASON)).rejects.toThrow();
    await expect(extendTrial(admin, orgId, { days: 61 }, REASON)).rejects.toThrow();
    await expect(extendTrial(admin, orgId, { days: 3 }, "corto")).rejects.toThrow("almeno 10");
    expect(await rows("subscription.trial_extended")).toHaveLength(2);
  });

  it("activateOrganization porta da prova ad attiva; una data passata e un'azienda gia' attiva sono rifiutate", async () => {
    await expect(activateOrganization(admin, orgId, { periodEndsAt: new Date(Date.now() - DAY) }, REASON)).rejects.toThrow("futura");
    const periodEndsAt = new Date(Date.now() + 30 * DAY);
    await activateOrganization(admin, orgId, { periodEndsAt }, REASON);
    const s = await sub();
    expect(s.status).toBe("active");
    expect(s.currentPeriodEndsAt!.getTime()).toBe(periodEndsAt.getTime());
    expect((await getEntitlements(orgId)).state).toBe("active");
    expect(await rows("subscription.activated")).toHaveLength(1);
    await expect(activateOrganization(admin, orgId, { periodEndsAt: null }, REASON)).rejects.toThrow("in prova");
  });

  it("sospendi chiede il nome, blocca le scritture e una seconda sospensione e' un no-op senza riga doppia", async () => {
    await expect(suspendOrganization(admin, orgId, REASON, "altro nome")).rejects.toThrow("nome");
    await suspendOrganization(admin, orgId, REASON, NAME);
    expect((await sub()).status).toBe("suspended");
    expect((await getEntitlements(orgId)).state).toBe("suspended");
    await expect(withOrganization(orgId, () => assertOrganizationWritable(orgId))).rejects.toBeInstanceOf(OrganizationLockedError);
    await suspendOrganization(admin, orgId, REASON, NAME);
    expect(await rows("subscription.suspended")).toHaveLength(1);
    // Riga del registro del cliente: una sola.
    expect(await platformDb.auditLog.count({ where: { organizationId: orgId, action: "subscription.status_changed" } })).toBe(1);
  });

  it("riattiva: con un periodo valido torna active, altrimenti trial con la scadenza di prima; scaduta = locked", async () => {
    const now = new Date();
    await platformDb.subscription.update({
      where: { organizationId: orgId },
      data: { status: "suspended", currentPeriodEndsAt: new Date(now.getTime() + 10 * DAY) },
    });
    expect((await reactivateOrganization(admin, orgId, REASON, now)).state).toBe("active");
    expect((await sub()).status).toBe("active");

    const trialEnd = new Date(now.getTime() + 4 * DAY);
    await platformDb.subscription.update({
      where: { organizationId: orgId },
      data: { status: "suspended", currentPeriodEndsAt: null, trialEndsAt: trialEnd },
    });
    expect((await reactivateOrganization(admin, orgId, REASON, now)).state).toBe("trial");
    expect((await sub()).trialEndsAt!.getTime()).toBe(trialEnd.getTime());

    await platformDb.subscription.update({
      where: { organizationId: orgId },
      data: { status: "suspended", trialEndsAt: new Date(now.getTime() - DAY) },
    });
    expect((await reactivateOrganization(admin, orgId, REASON, now)).state).toBe("locked");
    await expect(reactivateOrganization(admin, orgId, REASON, now)).rejects.toThrow("non e' sospesa");
    expect(await rows("subscription.reactivated")).toHaveLength(3);
  });

  it("setOrganizationLimits scrive limiti e moduli, convalida i moduli e segnala gli utenti oltre il limite", async () => {
    const result = await setOrganizationLimits(
      admin,
      orgId,
      { storageBytes: 5 * 1024 ** 3, users: 1, modules: ["clients", "leads"] },
      REASON,
    );
    expect(result.usersOverLimit).toBeNull();
    const e = await getEntitlements(orgId);
    expect(e.limits).toMatchObject({ storageBytes: 5 * 1024 ** 3, users: 1 });
    expect(e.modules).toEqual(["clients", "leads"]);
    const [row] = await rows("subscription.overrides_changed");
    expect(row!.reason).toBe(REASON);
    expect(row!.after).toMatchObject({ userLimitOverride: 1, modulesOverride: ["clients", "leads"] });

    await setOrganizationLimits(admin, orgId, { modules: "all" }, REASON);
    expect((await sub()).modulesOverride).toEqual(["*"]);
    expect((await getEntitlements(orgId)).modules).toBeNull();
    await setOrganizationLimits(admin, orgId, { modules: null }, REASON);
    expect((await sub()).modulesOverride).toEqual([]);

    // Stessi valori: nessuna riga in piu'.
    const before = (await rows("subscription.overrides_changed")).length;
    await setOrganizationLimits(admin, orgId, { modules: null }, REASON);
    expect(await rows("subscription.overrides_changed")).toHaveLength(before);

    await expect(setOrganizationLimits(admin, orgId, { modules: ["inesistente"] as never }, REASON)).rejects.toThrow();
    await expect(setOrganizationLimits(admin, orgId, { users: -5 }, REASON)).rejects.toThrow();
    await expect(setOrganizationLimits(admin, orgId, { users: 3 }, "corto")).rejects.toThrow("almeno 10");
  });

  it("setSubscriptionNote salva e toglie la nota, solo nel registro di piattaforma", async () => {
    await setSubscriptionNote(admin, orgId, "  Cliente storico  ");
    expect((await sub()).note).toBe("Cliente storico");
    await setSubscriptionNote(admin, orgId, "");
    expect((await sub()).note).toBeNull();
    expect(await rows("subscription.note_changed")).toHaveLength(2);
    expect(await platformDb.auditLog.count({ where: { organizationId: orgId } })).toBe(0);
  });

  it("modifica e riga di registro sono atomiche: se l'audit fallisce la modifica non resta", async () => {
    auditControl.fail = true;
    await expect(suspendOrganization(admin, orgId, REASON, NAME)).rejects.toThrow("audit rotto");
    expect((await sub()).status).toBe("trial");
    await expect(setSubscriptionNote(admin, orgId, "nota")).rejects.toThrow("audit rotto");
    expect((await sub()).note).toBeNull();
    expect(await rows()).toHaveLength(0);
  });

  it("il tipo con marchio impedisce di agire senza un amministratore del pannello", async () => {
    // @ts-expect-error un oggetto qualunque non e' un PlatformAdminActor
    const attempt = changePlan({ id: "x", email: "x@test.local", name: "x" }, orgId, "team");
    await attempt.catch(() => undefined);
  });

  it("limita a 60 azioni al minuto per amministratore", async () => {
    const busy = actor();
    for (let i = 0; i < 60; i++) await changePlan(busy, orgId, "team");
    await expect(changePlan(busy, orgId, "team")).rejects.toThrow("Troppe azioni");
  }, 60_000);
});
