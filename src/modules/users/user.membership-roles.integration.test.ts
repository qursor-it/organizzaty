import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { toModuleAccessMap } from "@/lib/access-control/core";
import { findActiveMember } from "@/lib/auth/member";
import { platformDb } from "@/lib/db";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import { hasModuleAccess, type AuthUser } from "@/lib/permissions";
import { changeRole, listUsers, setActive, updateModuleAccess, updateProfile } from "./user.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Il ruolo è della membership, quindi vale solo nell'azienda in cui si lavora:
 * il passe-partout dell'owner di A non esiste in B, e da B non si tocca
 * nessuno di A (A3, task 1).
 */

const orgIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userProfile.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function azienda(nome: string): Promise<string> {
  const o = await createTestOrganization({ data: { name: `ZIntegTest Ruoli ${nome}` } });
  orgIds.push(o.id);
  return o.id;
}

async function membro(organizationId: string, nome: string, role: Role): Promise<string> {
  const u = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${nome}`,
      email: `zinteg.ruoli.${nome.toLowerCase()}.${randomUUID()}@test.local`,
      memberships: { create: { organizationId, role } },
      profile: { create: {} },
    },
  });
  userIds.push(u.id);
  return u.id;
}

const attore = (id: string, role: Role): AuthUser => ({ id, role, isActive: true });

describe("ruoli per membership", () => {
  it("l'owner di A, member in B, non ha il passe-partout in B", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const persona = await membro(a, "Doppio", Role.owner);
    await platformDb.membership.create({ data: { organizationId: b, userId: persona, role: Role.member } });

    const inA = await findActiveMember(platformDb, persona, a);
    const inB = await findActiveMember(platformDb, persona, b);
    const comeAttore = (m: NonNullable<typeof inA>): AuthUser => ({
      id: m.id,
      role: m.role,
      isActive: true,
      moduleAccess: toModuleAccessMap(m.moduleAccess),
    });

    expect(hasModuleAccess(comeAttore(inA!), "users", "manage")).toBe(true);
    expect(hasModuleAccess(comeAttore(inB!), "users", "manage")).toBe(false);
    // Default del member sulle fatture: nessun accesso.
    expect(hasModuleAccess(comeAttore(inB!), "invoices", "read")).toBe(false);
  });

  it("da B non si cambia ruolo, permessi o stato di una persona di A, e non si legge nell'elenco", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const ownerB = await membro(b, "OwnerB", Role.owner);
    const adminB = await membro(b, "AdminB", Role.admin);
    const personaA = await membro(a, "PersonaA", Role.member);

    await withOrganization(b, async () => {
      const owner = attore(ownerB, Role.owner);
      await expect(changeRole(owner, { userId: personaA, role: "admin" })).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        updateModuleAccess(owner, { userId: personaA, grants: [{ module: "tasks", level: "read" }] }),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(setActive(owner, { userId: personaA, isActive: false })).rejects.toBeInstanceOf(NotFoundError);
      // Profilo e firma sono della persona, non dell'azienda: l'estensione non li filtra, lo deve fare il service.
      await expect(
        updateProfile(attore(adminB, Role.admin), personaA, { firstName: "Intruso" }),
      ).rejects.toBeInstanceOf(NotFoundError);

      const ids = (await listUsers(owner)).map((u) => u.id);
      expect(ids).toContain(ownerB);
      expect(ids).not.toContain(personaA);
    });

    const dopo = await platformDb.membership.findFirstOrThrow({ where: { userId: personaA } });
    expect(dopo.role).toBe(Role.member);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: personaA } })).isActive).toBe(true);
    expect((await platformDb.userProfile.findUniqueOrThrow({ where: { userId: personaA } })).firstName).toBeNull();
  });

  it("l'ultimo owner attivo non si retrocede né si disattiva; con un secondo owner sì", async () => {
    const b = await azienda("B");
    const owner1 = await membro(b, "Owner1", Role.owner);

    await withOrganization(b, async () => {
      const attoreOwner = attore(owner1, Role.owner);
      await expect(changeRole(attoreOwner, { userId: owner1, role: "admin" })).rejects.toBeInstanceOf(ConflictError);
      await expect(setActive(attoreOwner, { userId: owner1, isActive: false })).rejects.toBeInstanceOf(ConflictError);

      const owner2 = await membro(b, "Owner2", Role.owner);
      const retrocesso = await changeRole(attoreOwner, { userId: owner1, role: "admin" });
      expect(retrocesso.role).toBe(Role.admin);
      // Ora l'unico owner è owner2: è lui a non poter essere retrocesso.
      await expect(changeRole(attore(owner2, Role.owner), { userId: owner2, role: "member" })).rejects.toBeInstanceOf(
        ConflictError,
      );
    });
  });
});
