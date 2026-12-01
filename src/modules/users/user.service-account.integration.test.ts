import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { resolveMcpTokenUser } from "@/lib/auth/api-token";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { serviceAccountEmailFor } from "@/lib/service-account";
import { createConnectorToken } from "@/modules/api-tokens/apitoken.service";
import { updateSettings } from "@/modules/settings/settings.service";
import { createServiceAccount, getServiceAccount } from "./user.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Un service account per azienda (A4, task 3). Qui il database è vero e le
 * aziende sono due: l'account di A non è quello di B, il token del connettore di
 * B vale solo in B, e accendere il connettore crea l'account se lo accende l'owner.
 */
const orgIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  await platformDb.apiToken.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.userModuleAccess.deleteMany({ where: { membership: { organizationId: { in: orgIds } } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function azienda(nome: string) {
  const org = await createTestOrganization({ data: { name: `ZIntegTest SA ${nome}` } });
  orgIds.push(org.id);
  return org.id;
}

async function persona(organizationId: string, nome: string, role: Role): Promise<AuthUser> {
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${nome}`,
      email: `zinteg.sa.${nome.toLowerCase()}.${randomUUID()}@test.local`,
      memberships: { create: { organizationId, role } },
    },
  });
  userIds.push(user.id);
  return { id: user.id, role, isActive: true };
}

describe("service account per azienda", () => {
  it("ogni azienda ha il suo account, con la sua email, e la seconda non si scontra con la prima", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const ownerA = await persona(a, "OwnerA", Role.owner);
    const ownerB = await persona(b, "OwnerB", Role.owner);

    const accountA = await withOrganization(a, () => createServiceAccount(ownerA));
    const accountB = await withOrganization(b, () => createServiceAccount(ownerB));
    userIds.push(accountA.id, accountB.id);

    expect(accountA.id).not.toBe(accountB.id);
    expect(accountA.email).toBe(serviceAccountEmailFor(a));
    expect(accountB.email).toBe(serviceAccountEmailFor(b));
    expect((await withOrganization(a, () => getServiceAccount(ownerA)))?.id).toBe(accountA.id);
    expect((await withOrganization(b, () => getServiceAccount(ownerB)))?.id).toBe(accountB.id);
  });

  it("l'account di A non è visibile da B, e crearlo in B è idempotente", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const ownerA = await persona(a, "OwnerA", Role.owner);
    const ownerB = await persona(b, "OwnerB", Role.owner);
    const accountA = await withOrganization(a, () => createServiceAccount(ownerA));
    userIds.push(accountA.id);

    expect(await withOrganization(b, () => getServiceAccount(ownerB))).toBeNull();

    const primo = await withOrganization(b, () => createServiceAccount(ownerB));
    const secondo = await withOrganization(b, () => createServiceAccount(ownerB));
    userIds.push(primo.id);
    expect(secondo.id).toBe(primo.id);
    expect(primo.id).not.toBe(accountA.id);

    // I permessi di B stanno sulla membership di B: quella di A non si è toccata.
    const righe = await platformDb.userModuleAccess.count({ where: { membership: { organizationId: a, userId: accountA.id } } });
    const righeB = await platformDb.userModuleAccess.count({ where: { membership: { organizationId: b, userId: primo.id } } });
    expect(righe).toBeGreaterThan(0);
    expect(righeB).toBe(righe);
  });

  it("il token del connettore di B intesta l'account di B e vale solo in B; se l'account manca lo crea", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const ownerB = await persona(b, "OwnerB", Role.owner);
    await persona(a, "OwnerA", Role.owner);

    // Come dalle Impostazioni: l'azienda non ha ancora l'account, e il primo token lo crea.
    expect(await withOrganization(b, () => getServiceAccount(ownerB))).toBeNull();
    const { token } = await withOrganization(b, () => createConnectorToken(ownerB, { name: "zinteg", expiresInDays: 30 }));
    expect((await withOrganization(b, () => getServiceAccount(ownerB)))?.email).toBe(serviceAccountEmailFor(b));
    const risolto = await resolveMcpTokenUser(token);

    expect(risolto).toMatchObject({ organizationId: b, email: serviceAccountEmailFor(b) });
    userIds.push(risolto!.id);
    expect(await platformDb.apiToken.count({ where: { organizationId: a } })).toBe(0);
  });

  it("accendere il connettore da owner crea l'account; da admin no, e non è un errore", async () => {
    const b = await azienda("B");
    const ownerB = await persona(b, "OwnerB", Role.owner);
    const adminB = await persona(b, "AdminB", Role.admin);

    await withOrganization(b, () => updateSettings(adminB, { mcpEnabled: true }));
    expect(await withOrganization(b, () => getServiceAccount(ownerB))).toBeNull();

    await withOrganization(b, () => updateSettings(ownerB, { mcpEnabled: false }));
    await withOrganization(b, () => updateSettings(ownerB, { mcpEnabled: true }));
    const account = await withOrganization(b, () => getServiceAccount(ownerB));
    expect(account?.email).toBe(serviceAccountEmailFor(b));
    userIds.push(account!.id);
  });
});
