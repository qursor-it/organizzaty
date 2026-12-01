import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Elenco e scheda delle aziende del pannello sul database vero: solo metadati, ricerca senza
 * jolly, paginazione stabile e una sola lettura dell'abbonamento per azienda di pagina.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.repository", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/subscriptions/subscription.repository")>();
  return { ...real, findSubscriptionWithPlan: vi.fn(real.findSubscriptionWithPlan) };
});

import * as subscriptionRepo from "@/modules/subscriptions/subscription.repository";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { invalidateStorageUsed } from "@/modules/subscriptions/subscription.storage";
import {
  findOrganizationWithoutSubscription,
  getOrganizationDetail,
  getRegistrationActivity,
  listOrganizations,
  listPlatformAudit,
} from "./platform.service";

const admin = { id: "admin-x", email: "admin@test.local", name: "Admin" } as unknown as PlatformAdminActor;
const TAG = `ZIntegTest Pannello ${randomUUID().slice(0, 8)}`;
const orgIds: string[] = [];
const userIds: string[] = [];
const ownerEmail = `owner-${randomUUID()}@test.local`;
const auditIds: string[] = [];

async function makeOrg(name: string, extra: { owner?: boolean } = {}) {
  const org = await createTestOrganization({ data: { name } });
  orgIds.push(org.id);
  if (extra.owner) {
    const id = `u-zinteg-pannello-${randomUUID()}`;
    userIds.push(id);
    await platformDb.user.create({
      data: { id, name: "Titolare", email: ownerEmail, lastLoginAt: new Date("2026-10-01T10:00:00Z") },
    });
    await platformDb.membership.create({ data: { organizationId: org.id, userId: id, role: Role.owner } });
  }
  return org;
}

let first = "";

beforeAll(async () => {
  first = (await makeOrg(`${TAG} Alfa`, { owner: true })).id;
  await makeOrg(`${TAG} 50% sconto`);
  await makeOrg(`${TAG} 50 per cento`);
  await makeOrg(`${TAG} a_b`);
  await makeOrg(`${TAG} axb`);
  for (let i = 0; i < 25; i++) await makeOrg(`${TAG} Massa ${String(i).padStart(2, "0")}`);
  const log = await platformDb.platformAuditLog.create({
    data: {
      action: "test.pannello",
      organizationId: first,
      entityType: "Organization",
      entityId: first,
      actorEmail: admin.email,
      before: { secret: "non deve uscire" },
    },
  });
  auditIds.push(log.id);
});

afterAll(async () => {
  // Il registro e' solo in aggiunta per hub_platform: le righe di prova restano (con azienda cancellata).
  await platformDb.membership.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
});

beforeEach(() => {
  vi.mocked(subscriptionRepo.findSubscriptionWithPlan).mockClear();
});

describe("elenco delle aziende", () => {
  it("espone solo metadati e consumi, nessun altro campo", async () => {
    const { rows } = await listOrganizations(admin, { search: `${TAG} Alfa`, page: 1 });
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(Object.keys(row).sort()).toEqual(
      [
        "createdAt",
        "id",
        "lastLoginAt",
        "name",
        "ownerEmail",
        "ownerName",
        "planKey",
        "planName",
        "state",
        "storageLimitBytes",
        "signupSource",
        "storageUsedBytes",
        "trialEndsAt",
        "users",
      ].sort(),
    );
    expect(row).toMatchObject({
      id: first,
      ownerEmail,
      ownerName: "Titolare",
      state: "active",
      users: 1,
      storageUsedBytes: 0,
    });
    expect(row.lastLoginAt?.toISOString()).toBe("2026-10-01T10:00:00.000Z");
  });

  it("l'origine: pannello per le aziende normali, filtro per origine", async () => {
    // Nome diverso da TAG: le altre prove contano le aziende di TAG (paginazione).
    const origin = `ZIntegTest Origine ${randomUUID().slice(0, 8)}`;
    const reg = await makeOrg(`${origin} registrata`);
    const pan = await makeOrg(`${origin} pannello`);
    await platformDb.organization.update({ where: { id: reg.id }, data: { signupSource: "self_registration" } });
    const all = await listOrganizations(admin, { search: origin, page: 1 });
    expect(all.rows.find((r) => r.id === reg.id)?.signupSource).toBe("self_registration");
    expect(all.rows.find((r) => r.id === pan.id)?.signupSource).toBe("platform");

    const only = await listOrganizations(admin, { search: origin, signupSource: "self_registration", page: 1 });
    expect(only.rows.map((r) => r.id)).toEqual([reg.id]);
    expect(only.total).toBe(1);
    const panel = await listOrganizations(admin, { search: origin, signupSource: "platform", page: 1 });
    expect(panel.rows.map((r) => r.id)).toEqual([pan.id]);

    const detail = await getOrganizationDetail(admin, reg.id);
    expect(detail?.organization.signupSource).toBe("self_registration");
  });

  it("cerca anche per email dell'owner", async () => {
    const { rows } = await listOrganizations(admin, { search: ownerEmail.slice(0, 12), page: 1 });
    expect(rows.map((r) => r.id)).toContain(first);
  });

  it("un'azienda senza abbonamento non fa cadere l'elenco: la riga si salta e si scrive l'errore", async () => {
    const orfana = await platformDb.organization.create({ data: { name: `${TAG} Orfana` } });
    const errore = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { rows } = await listOrganizations(admin, { search: `${TAG}`, page: 1 });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.map((r) => r.id)).not.toContain(orfana.id);
      expect(errore).toHaveBeenCalledWith(expect.stringContaining(orfana.id));
      // La scheda non si costruisce, ma la pagina puo' dire perche'.
      expect(await getOrganizationDetail(admin, orfana.id)).toBeNull();
      expect(await findOrganizationWithoutSubscription(admin, orfana.id)).toEqual({ id: orfana.id, name: `${TAG} Orfana` });
      expect(await findOrganizationWithoutSubscription(admin, first)).toBeNull();
    } finally {
      errore.mockRestore();
      await platformDb.organization.delete({ where: { id: orfana.id } });
    }
  });

  it("% e _ non sono jolly", async () => {
    const pct = await listOrganizations(admin, { search: `${TAG} 50%`, page: 1 });
    expect(pct.rows.map((r) => r.name)).toEqual([`${TAG} 50% sconto`]);
    const under = await listOrganizations(admin, { search: `${TAG} a_b`, page: 1 });
    expect(under.rows.map((r) => r.name)).toEqual([`${TAG} a_b`]);
    const only = await listOrganizations(admin, { search: "%", page: 1 });
    expect(only.rows.every((r) => r.name.includes("%") || r.ownerEmail?.includes("%"))).toBe(true);
  });

  it("filtra per stato e per fascia", async () => {
    const active = await listOrganizations(admin, { search: TAG, state: "active", page: 1 });
    expect(active.total).toBe(30);
    const locked = await listOrganizations(admin, { search: TAG, state: "locked", page: 1 });
    expect(locked.total).toBe(0);
    const plan = active.rows[0]!.planKey;
    const sameKey = await listOrganizations(admin, { search: TAG, planKey: plan, page: 1 });
    expect(sameKey.total).toBe(30);
    const otherKey = await listOrganizations(admin, { search: TAG, planKey: "non-esiste", page: 1 });
    expect(otherKey.total).toBe(0);
  });

  it("la paginazione e' stabile e senza sovrapposizioni", async () => {
    const q = { search: TAG, page: 1 };
    const p1 = await listOrganizations(admin, q);
    const p2 = await listOrganizations(admin, { ...q, page: 2 });
    const again = await listOrganizations(admin, q);
    expect(p1.total).toBe(30);
    expect(p1.rows).toHaveLength(25);
    expect(p2.rows).toHaveLength(5);
    expect(again.rows.map((r) => r.id)).toEqual(p1.rows.map((r) => r.id));
    const ids = [...p1.rows, ...p2.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(30);
  });

  it("l'ordine per ultimo accesso mette per prima l'azienda con l'accesso", async () => {
    const { rows } = await listOrganizations(admin, { search: TAG, order: "lastLogin", page: 1 });
    expect(rows[0]!.id).toBe(first);
  });

  it("legge l'abbonamento al piu' una volta per azienda di pagina, e zero con la cache", async () => {
    for (const id of orgIds) {
      invalidateEntitlements(id);
      invalidateStorageUsed(id);
    }
    vi.mocked(subscriptionRepo.findSubscriptionWithPlan).mockClear();
    const { rows } = await listOrganizations(admin, { search: TAG, page: 1 });
    expect(vi.mocked(subscriptionRepo.findSubscriptionWithPlan).mock.calls.length).toBeLessThanOrEqual(rows.length);
    vi.mocked(subscriptionRepo.findSubscriptionWithPlan).mockClear();
    await listOrganizations(admin, { search: TAG, page: 1 });
    expect(vi.mocked(subscriptionRepo.findSubscriptionWithPlan)).not.toHaveBeenCalled();
  });
});

describe("scheda e registro", () => {
  it("la scheda porta metadati, abbonamento, consumi e le righe del registro, senza before e after", async () => {
    const detail = await getOrganizationDetail(admin, first);
    expect(detail?.organization.name).toBe(`${TAG} Alfa`);
    expect(detail?.subscription.status).toBe("active");
    expect(detail?.audit.map((a) => a.action)).toContain("test.pannello");
    expect(JSON.stringify(detail)).not.toContain("non deve uscire");
  });

  it("un'azienda che non esiste da null", async () => {
    expect(await getOrganizationDetail(admin, "non-esiste")).toBeNull();
  });

  it("la pagina del registro non espone before e after", async () => {
    const { rows, total } = await listPlatformAudit(admin, 1);
    expect(total).toBeGreaterThan(0);
    for (const r of rows) expect(Object.keys(r)).not.toEqual(expect.arrayContaining(["before"]));
    expect(JSON.stringify(rows)).not.toContain("non deve uscire");
  });
});

describe("registrazioni nel pannello", () => {
  const tagReg = `zinteg-pannello-reg-${randomUUID().slice(0, 8)}`;
  const regOrgs: string[] = [];

  afterAll(async () => {
    await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: tagReg } } });
    await deleteTestOrganizations({ where: { id: { in: regOrgs } } });
  });

  it("conta le registrazioni in attesa, le aziende delle ultime 24 ore e legge l'ultima riga del tetto", async () => {
    const before = await getRegistrationActivity(admin);
    await platformDb.pendingRegistration.createMany({
      data: ["a", "b"].map((n) => ({
        email: `${tagReg}-${n}@test.local`,
        name: "Persona",
        organizationName: `ZIntegTest ${tagReg} ${n}`,
        invoicingMode: "azienda" as const,
        tokenHash: `${tagReg}-${n}`,
        expiresAt: new Date(Date.now() + 3_600_000),
        termsVersion: "1",
        privacyVersion: "1",
        acceptedAt: new Date(),
      })),
    });
    const recent = await createTestOrganization({ data: { name: `ZIntegTest ${tagReg} recente`, signupSource: "self_registration" } });
    const old = await createTestOrganization({
      data: { name: `ZIntegTest ${tagReg} vecchia`, signupSource: "self_registration", createdAt: new Date(Date.now() - 30 * 3_600_000) },
    });
    const panelOrg = await createTestOrganization({ data: { name: `ZIntegTest ${tagReg} pannello` } });
    const panelOrg2 = await createTestOrganization({ data: { name: `ZIntegTest ${tagReg} pannello 2` } });
    regOrgs.push(recent.id, old.id, panelOrg.id, panelOrg2.id);
    const row = await platformDb.platformAuditLog.create({
      data: { action: "registration.cap_reached", entityType: "PlatformSettings", entityId: "platform" },
    });
    const requestsRow = await platformDb.platformAuditLog.create({
      data: { action: "registration.requests_cap_reached", entityType: "PlatformSettings", entityId: "platform" },
    });

    const after = await getRegistrationActivity(admin);
    expect(after.pending).toBe(before.pending + 2);
    expect(after.recentOrganizations).toBe(before.recentOrganizations + 1);
    expect(after.lastCapReachedAt?.getTime()).toBeGreaterThanOrEqual(row.createdAt.getTime());
    expect(after.lastRequestsCapReachedAt?.getTime()).toBeGreaterThanOrEqual(requestsRow.createdAt.getTime());
    expect(Object.keys(after).sort()).toEqual(["lastCapReachedAt", "lastRequestsCapReachedAt", "pending", "recentOrganizations"]);
  });
});
