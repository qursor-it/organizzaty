import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { platformDb } from "@/lib/db";
import { createTestOrganization, deleteTestOrganization } from "@/tests/integration/organizations";
import * as userRepo from "./user.repository";

const userIds: string[] = [];
const orgIds: string[] = [];

afterEach(async () => {
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  userIds.length = 0;
  for (const id of orgIds.splice(0)) {
    await platformDb.organizationSettings.deleteMany({ where: { organizationId: id } });
    await deleteTestOrganization({ where: { id } });
  }
});

async function utente(name: string, opts: { member: boolean; isActive?: boolean }) {
  const user = await platformDb.user.create({
    data: {
      name,
      email: `names.${randomUUID()}@test.local`,
      isActive: opts.isActive ?? true,
      ...(opts.member
        ? { memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: "member" } } }
        : {}),
    },
  });
  userIds.push(user.id);
  return user;
}

describe("resolveUserNames", () => {
  it("membro attivo e membro disattivato: nome; non membro: assente", async () => {
    const attivo = await utente("Attiva Rossi", { member: true });
    const disattivo = await utente("Disattivo Bianchi", { member: true, isActive: false });
    const fuori = await utente("Fuori Azienda", { member: false });

    const names = await userRepo.resolveUserNames([attivo.id, disattivo.id, fuori.id, "inesistente"]);

    expect(names.get(attivo.id)).toBe("Attiva Rossi");
    expect(names.get(disattivo.id)).toBe("Disattivo Bianchi");
    expect(names.has(fuori.id)).toBe(false);
    expect(names.has("inesistente")).toBe(false);
  });

  it("un utente membro di un'altra azienda e' assente", async () => {
    const other = await createTestOrganization({ data: { name: "ZIntegTest Names B", settings: { create: {} } } });
    orgIds.push(other.id);
    const mio = await utente("Mio Membro", { member: true });
    const estraneo = await platformDb.user.create({
      data: {
        name: "Membro Altrove",
        email: `names.${randomUUID()}@test.local`,
        memberships: { create: { organizationId: other.id, role: "member" } },
      },
    });
    userIds.push(estraneo.id);

    const names = await userRepo.resolveUserNames([mio.id, estraneo.id]);

    expect(names.get(mio.id)).toBe("Mio Membro");
    expect(names.has(estraneo.id)).toBe(false);
  });

  it("nessun id: mappa vuota", async () => {
    expect((await userRepo.resolveUserNames([])).size).toBe(0);
  });
});
