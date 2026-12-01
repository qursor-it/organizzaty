import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { platformDb, prisma } from "@/lib/db";
import { NotFoundError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import { getClient } from "@/modules/clients/client.service";
import { generateApiToken, resolveApiUser } from "./api-token";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Un token vale per una sola azienda (A4, task 5). `resolveApiUser` cerca la
 * membership nell'azienda del token, e la richiesta gira in quell'azienda: una
 * risorsa di B è un 404 per un token di A, e un token di A intestato a una
 * persona che è solo di B non si risolve.
 */
const orgIds: string[] = [];
const userIds: string[] = [];
const clientIds: string[] = [];

afterEach(async () => {
  await platformDb.apiToken.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.client.deleteMany({ where: { id: { in: clientIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
  clientIds.length = 0;
});

async function azienda(nome: string) {
  const org = await createTestOrganization({ data: { name: `ZIntegTest Token ${nome}` } });
  orgIds.push(org.id);
  return org.id;
}

async function owner(organizationId: string, nome: string) {
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${nome}`,
      email: `zinteg.tok.${nome.toLowerCase()}.${randomUUID()}@test.local`,
      memberships: { create: { organizationId, role: Role.owner } },
    },
  });
  userIds.push(user.id);
  return user.id;
}

async function token(organizationId: string, userId: string) {
  const { token, tokenHash } = generateApiToken("api");
  await platformDb.apiToken.create({ data: { organizationId, userId, name: "zinteg", tokenHash, kind: "api" } });
  return token;
}

describe("token API tra aziende", () => {
  it("un token di A non legge un cliente di B: NotFound, e legge il suo", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const ownerA = await owner(a, "OwnerA");
    const clienteA = await withOrganization(a, () => prisma.client.create({ data: { name: "ZIntegTest Cliente A" } }));
    const clienteB = await withOrganization(b, () => prisma.client.create({ data: { name: "ZIntegTest Cliente B" } }));
    clientIds.push(clienteA.id, clienteB.id);

    const attore = await resolveApiUser(`Bearer ${await token(a, ownerA)}`);

    expect(attore).toMatchObject({ id: ownerA, organizationId: a });
    await withOrganization(attore!.organizationId, async () => {
      await expect(getClient(attore!, clienteB.id)).rejects.toBeInstanceOf(NotFoundError);
      expect((await getClient(attore!, clienteA.id)).id).toBe(clienteA.id);
    });
  });

  it("un token di A intestato a una persona che è solo di B non si risolve", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const ownerB = await owner(b, "OwnerB");

    expect(await resolveApiUser(`Bearer ${await token(a, ownerB)}`)).toBeNull();
  });

  it("una persona in due aziende con il token di B agisce in B, non in A", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const doppio = await owner(a, "Doppio");
    await platformDb.membership.create({ data: { organizationId: b, userId: doppio, role: Role.member } });

    const attore = await resolveApiUser(`Bearer ${await token(b, doppio)}`);

    expect(attore).toMatchObject({ id: doppio, organizationId: b, role: Role.member });
  });
});
