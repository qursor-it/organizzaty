import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Aziende in prova nate dalla registrazione: niente utenti con password propria ne' cambi di
 * email di un utente, ne' dal servizio (interfaccia) ne' dalle rotte /api/v1/users. Le aziende
 * `platform` e quelle non piu' in prova restano come prima. Il database e' quello vero.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));

import { requireUser } from "@/lib/auth";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { createUserWithPassword, isTrialUserRestricted, updateUser } from "@/modules/users/user.service";
import { PATCH } from "./[id]/route";
import { POST } from "./route";

const tag = randomUUID().slice(0, 8);
const orgIds: string[] = [];
const userIds: string[] = [];
let trialOrg = "";
let platformOrg = "";
let activeOrg = "";
let n = 0;

const emailOf = () => `prova-${tag}-${n++}@test.local`;

async function seedOwner(organizationId: string): Promise<Awaited<ReturnType<typeof requireUser>>> {
  const id = `u-zinteg-trial-${randomUUID()}`;
  await platformDb.user.create({
    data: { id, name: "Owner", email: `${id}@test.local`, memberships: { create: { organizationId, role: Role.owner } } },
  });
  userIds.push(id);
  return {
    id,
    name: "Owner",
    email: `${id}@test.local`,
    role: Role.owner,
    isActive: true,
    isServiceAccount: false,
    organizationId,
    moduleAccess: {},
  };
}

async function seedMember(organizationId: string): Promise<{ id: string; email: string }> {
  const id = `u-zinteg-trial-${randomUUID()}`;
  const email = `${id}@test.local`;
  await platformDb.user.create({ data: { id, name: "Collega", email, memberships: { create: { organizationId, role: Role.member } } } });
  userIds.push(id);
  return { id, email };
}

const body = (over: Record<string, unknown> = {}) => ({ name: "Nuovo", email: emailOf(), password: "Password-Lunga-123", role: "member", ...over });
const json = (method: string, payload: unknown) =>
  new Request("http://test/api/v1/users", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });

beforeAll(async () => {
  trialOrg = (await createTestOrganization({ data: { name: `ZIntegTest Prova ${tag}`, signupSource: "self_registration" } })).id;
  platformOrg = (await createTestOrganization({ data: { name: `ZIntegTest Platform ${tag}`, signupSource: "platform" } })).id;
  activeOrg = (await createTestOrganization({ data: { name: `ZIntegTest Attiva ${tag}`, signupSource: "self_registration" } })).id;
  orgIds.push(trialOrg, platformOrg, activeOrg);
  await platformDb.subscription.update({ where: { organizationId: trialOrg }, data: { status: "trial", trialEndsAt: new Date(Date.now() + 14 * 86_400_000) } });
  invalidateEntitlements(trialOrg);
});

afterEach(() => vi.mocked(requireUser).mockReset());

afterAll(async () => {
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.user.deleteMany({ where: { OR: [{ id: { in: userIds } }, { email: { startsWith: `prova-${tag}-` } }] } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
});

describe("azienda in prova nata dalla registrazione", () => {
  it("servizio: niente creazione con password, nessun utente nasce", async () => {
    const owner = await seedOwner(trialOrg);
    const input = body();
    await expect(withOrganization(trialOrg, () => createUserWithPassword(owner, input))).rejects.toThrow(
      "Nelle aziende in prova i colleghi si aggiungono con un invito",
    );
    expect(await platformDb.user.count({ where: { email: input.email } })).toBe(0);
    expect(await withOrganization(trialOrg, () => isTrialUserRestricted())).toBe(true);
  });

  it("servizio: il cambio di email e' rifiutato, nome e ruolo si salvano", async () => {
    const owner = await seedOwner(trialOrg);
    const member = await seedMember(trialOrg);
    const base = { userId: member.id, name: "Collega Nuovo", role: Role.admin, isActive: true };
    await expect(withOrganization(trialOrg, () => updateUser(owner, { ...base, email: emailOf() }))).rejects.toThrow(
      "Nelle aziende in prova l'email di un utente non si cambia da qui",
    );
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: member.id } })).email).toBe(member.email);
    await expect(withOrganization(trialOrg, () => updateUser(owner, { ...base, email: member.email }))).resolves.toMatchObject({
      name: "Collega Nuovo",
    });
  });

  it("API v1: POST /users risponde 403 e non crea; PATCH con email nuova risponde 403", async () => {
    const owner = await seedOwner(trialOrg);
    const member = await seedMember(trialOrg);
    vi.mocked(requireUser).mockResolvedValue(owner);
    const input = body();
    const created = await withOrganization(trialOrg, () => POST(json("POST", input) as never));
    expect(created.status).toBe(403);
    expect((await created.json()).error.message).toBe("Nelle aziende in prova i colleghi si aggiungono con un invito");
    expect(await platformDb.user.count({ where: { email: input.email } })).toBe(0);

    const changed = await withOrganization(trialOrg, () =>
      PATCH(json("PATCH", { name: "X", email: emailOf(), role: "member", isActive: true }) as never, { params: Promise.resolve({ id: member.id }) }),
    );
    expect(changed.status).toBe(403);
    expect((await changed.json()).error.message).toBe("Nelle aziende in prova l'email di un utente non si cambia da qui");
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: member.id } })).email).toBe(member.email);
  });

  it("l'azienda platform non cambia: crea e cambia email", async () => {
    const owner = await seedOwner(platformOrg);
    const member = await seedMember(platformOrg);
    const input = body();
    await expect(withOrganization(platformOrg, () => createUserWithPassword(owner, input))).resolves.toMatchObject({ email: input.email });
    const nuova = emailOf();
    await expect(
      withOrganization(platformOrg, () => updateUser(owner, { userId: member.id, name: "Collega", email: nuova, role: Role.member, isActive: true })),
    ).resolves.toMatchObject({ email: nuova });
    expect(await withOrganization(platformOrg, () => isTrialUserRestricted())).toBe(false);
  });

  it("passata da prova ad attiva la regola cade subito, senza cache", async () => {
    const owner = await seedOwner(activeOrg);
    await platformDb.subscription.update({ where: { organizationId: activeOrg }, data: { status: "trial", trialEndsAt: new Date(Date.now() + 14 * 86_400_000) } });
    invalidateEntitlements(activeOrg);
    await expect(withOrganization(activeOrg, () => createUserWithPassword(owner, body()))).rejects.toThrow("in prova");
    await platformDb.subscription.update({ where: { organizationId: activeOrg }, data: { status: "active" } });
    invalidateEntitlements(activeOrg);
    await expect(withOrganization(activeOrg, () => createUserWithPassword(owner, body()))).resolves.toBeDefined();
  });
});
