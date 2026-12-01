import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { createUserWithPassword, updateUser } from "./user.service";

/**
 * Le regole sui nomi (una riga, niente caratteri di controllo, niente indirizzi web) valgono per i nomi
 * che finiscono nelle email degli inviti: quello di chi invita (creazione con password e modifica
 * dell'utente). Il rifiuto avviene prima di toccare il database. Azienda dedicata, mai quella di default.
 */
const tag = randomUUID().slice(0, 8);
let orgId = "";
let actor: AuthUser;
const userIds: string[] = [];

beforeAll(async () => {
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest Nomi ${tag}` } })).id;
  const id = `u-zinteg-nomi-${tag}`;
  await platformDb.user.create({
    data: { id, name: "Anna Owner", email: `${id}@test.local`, memberships: { create: { organizationId: orgId, role: Role.owner } } },
  });
  userIds.push(id);
  actor = { id, role: Role.owner, isActive: true };
}, 60_000);

afterAll(async () => {
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: orgId } });
  await deleteTestOrganizations({ where: { id: { in: [orgId] } } });
  await disconnectDb();
}, 60_000);

const MESSAGE = /caratteri non ammessi|indirizzi web/;
const BAD = [
  ["a capo", "Mario\nRossi"],
  ["carattere di controllo", "Mario\u0007Rossi"],
  ["http", "Visita http://truffa.example"],
  ["www", "www.truffa.example"],
] as const;

describe("nomi di chi invita", () => {
  it.each(BAD)("modifica del nome dell'utente: %s rifiutato", async (_l, name) => {
    const input = { userId: actor.id, name, email: `u-zinteg-nomi-${tag}@test.local`, role: Role.owner, isActive: true };
    await expect(withOrganization(orgId, () => updateUser(actor, input))).rejects.toThrow(MESSAGE);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: actor.id } })).name).toBe("Anna Owner");
  });

  it.each(BAD)("creazione con password: %s rifiutato", async (_l, name) => {
    const email = `nuovo-${tag}@test.local`;
    await expect(
      withOrganization(orgId, () => createUserWithPassword(actor, { name, email, password: "password-lunga-1", role: Role.member })),
    ).rejects.toThrow(MESSAGE);
    expect(await platformDb.user.count({ where: { email } })).toBe(0);
  });

  it("un nome gia' salvato fuori regola, se non cambia, non blocca il salvataggio", async () => {
    const id = `u-zinteg-nomi-old-${tag}`;
    const email = `${id}@test.local`;
    await platformDb.user.create({
      data: { id, name: "Studio.it", email, memberships: { create: { organizationId: orgId, role: Role.member } } },
    });
    userIds.push(id);
    const input = { userId: id, name: "Studio.it", email, role: Role.admin, isActive: false };
    await expect(withOrganization(orgId, () => updateUser(actor, input))).resolves.toMatchObject({ role: Role.admin, isActive: false });
    // Cambiarlo in un altro nome fuori regola invece si rifiuta.
    await expect(withOrganization(orgId, () => updateUser(actor, { ...input, name: "Altro@studio.it" }))).rejects.toThrow(MESSAGE);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id } })).name).toBe("Studio.it");
  });
});
