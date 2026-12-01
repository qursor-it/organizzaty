import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import * as searchRepo from "./search.repository";
import { createTestOrganization, deleteTestOrganization } from "@/tests/integration/organizations";

/**
 * `searchCommunications` è SQL grezzo: l'estensione dell'azienda non lo vede,
 * il filtro è esplicito. Stesso testo in due aziende: dentro B si trova solo B.
 */

const orgIds: string[] = [];
afterEach(async () => {
  for (const id of orgIds.splice(0)) {
    await platformDb.communication.deleteMany({ where: { organizationId: id } });
    await platformDb.client.deleteMany({ where: { organizationId: id } });
    await deleteTestOrganization({ where: { id } });
  }
});

async function azienda(nome: string, parola: string) {
  const o = await createTestOrganization({ data: { name: `ZIntegTest Ricerca ${nome}` } });
  orgIds.push(o.id);
  const client = await platformDb.client.create({
    data: { organizationId: o.id, name: `Cliente ${nome}` },
  });
  await platformDb.communication.create({
    data: {
      organizationId: o.id,
      clientId: client.id,
      kind: "email",
      direction: "inbound",
      subject: `Oggetto ${nome}`,
      body: parola,
      occurredAt: new Date("2001-02-03T10:00:00Z"),
    },
  });
  return { id: o.id, clientId: client.id };
}

describe("searchCommunications per azienda", () => {
  it("dentro B trova solo la comunicazione di B", async () => {
    const parola = "zintegricerca";
    const a = await azienda("A", parola);
    const b = await azienda("B", parola);

    const inB = await withOrganization(b.id, () => searchRepo.searchCommunications(parola, 10));
    expect(inB.map((h) => h.id)).toEqual([b.clientId]);

    const inA = await withOrganization(a.id, () => searchRepo.searchCommunications(parola, 10));
    expect(inA.map((h) => h.id)).toEqual([a.clientId]);
  });
});
