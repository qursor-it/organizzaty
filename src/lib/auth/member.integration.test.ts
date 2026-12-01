import { afterEach, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { findActiveMember, organizationOfUser } from "./member";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Chi entra (sessione, token, collab) è un utente attivo CON una membership:
 * il ruolo e i permessi per modulo vengono da lì.
 */
const userIds: string[] = [];
const organizationIds: string[] = [];

async function user(data: { isActive?: boolean; role?: Role } = {}) {
  const u = await platformDb.user.create({
    data: {
      name: "ZIntegTest Member",
      email: `zinteg-member-${Date.now()}-${userIds.length}@test.local`,
      isActive: data.isActive ?? true,
      ...(data.role ? { memberships: { create: { role: data.role, organizationId: DEFAULT_ORGANIZATION_ID } } } : {}),
    },
  });
  userIds.push(u.id);
  return u;
}

afterEach(async () => {
  await platformDb.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: organizationIds } } });
  await deleteTestOrganizations({ where: { id: { in: organizationIds.splice(0) } } });
});

describe("findActiveMember", () => {
  it("ruolo e permessi per modulo dalla membership", async () => {
    const u = await user({ role: Role.admin });
    const membership = await platformDb.membership.findFirstOrThrow({ where: { userId: u.id } });
    await platformDb.userModuleAccess.create({ data: { membershipId: membership.id, organizationId: DEFAULT_ORGANIZATION_ID, module: "money", level: "read" } });

    expect(await findActiveMember(platformDb, u.id)).toMatchObject({
      id: u.id,
      role: Role.admin,
      moduleAccess: [{ module: "money", level: "read" }],
    });
  });

  it("senza membership, o disattivato: null; con un'azienda chiesta, solo quella", async () => {
    const senza = await user();
    const disattivato = await user({ role: Role.owner, isActive: false });
    expect(await findActiveMember(platformDb, senza.id)).toBeNull();
    expect(await findActiveMember(platformDb, disattivato.id)).toBeNull();

    const altra = await createTestOrganization({ data: { name: "ZIntegTest Altra" } });
    organizationIds.push(altra.id);
    const membro = await user({ role: Role.member });
    expect(await findActiveMember(platformDb, membro.id)).toMatchObject({ organizationId: DEFAULT_ORGANIZATION_ID });
    expect(await findActiveMember(platformDb, membro.id, altra.id)).toBeNull();
    expect(await organizationOfUser(membro.id)).toBe(DEFAULT_ORGANIZATION_ID);
    expect(await organizationOfUser(senza.id)).toBeNull();
  });

  it("porta i moduli spenti dell'azienda, scartando chiavi inesistenti e moduli core", async () => {
    const org = await createTestOrganization({ data: { name: "ZIntegTest Moduli" } });
    organizationIds.push(org.id);
    await platformDb.organizationSettings.create({ data: { organizationId: org.id, disabledModules: ["leads", "agent", "money"] } });
    const u = await user();
    await platformDb.membership.create({ data: { userId: u.id, organizationId: org.id, role: Role.owner } });

    expect((await findActiveMember(platformDb, u.id, org.id))?.disabledModules).toEqual(["leads"]);
  });
});
