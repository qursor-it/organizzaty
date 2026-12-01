import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import * as dashboardRepo from "./dashboard.repository";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * I totali fiscali sono dell'azienda, in entrambe le modalità: sommano le
 * fatture di tutti gli emittenti e non quelle di un'altra azienda (A3, task 5).
 */

const orgIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  const where = { organizationId: { in: orgIds } };
  await platformDb.invoice.deleteMany({ where });
  await platformDb.client.deleteMany({ where });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function conFatture(nome: string, fatture: { importo: number; scope?: "persona" | "azienda" }[]) {
  const org = await createTestOrganization({ data: { name: `ZIntegTest Dash ${nome}` } });
  orgIds.push(org.id);
  const client = await platformDb.client.create({ data: { organizationId: org.id, name: "ZIntegTest Cliente" } });
  for (const [i, f] of fatture.entries()) {
    const u = await platformDb.user.create({
      data: {
        name: `ZIntegTest ${nome}${i}`,
        email: `zinteg.dash.${randomUUID()}@test.local`,
        memberships: { create: { organizationId: org.id, role: "member" } },
      },
    });
    userIds.push(u.id);
    await platformDb.invoice.create({
      data: {
        organizationId: org.id,
        clientId: client.id,
        issuedByUserId: u.id,
        numberingScope: f.scope === "azienda" ? "organization" : u.id,
        number: `ZD-${i + 1}`,
        status: "issued",
        issuerTaxRegime: "ordinario",
        totalAmount: f.importo,
        paidAmount: 0,
      },
    });
  }
  return org.id;
}

describe("totali fiscali della dashboard", () => {
  it("sommano le fatture di tutti gli emittenti dell'azienda, senza quelle di un'altra", async () => {
    const a = await conFatture("A", [{ importo: 100 }, { importo: 250 }]);
    const b = await conFatture("B", [{ importo: 1000 }]);
    expect((await withOrganization(a, () => dashboardRepo.economics())).outstanding).toBe(350);
    expect((await withOrganization(b, () => dashboardRepo.economics())).outstanding).toBe(1000);
  });

  it("lo stesso vale per le fatture emesse dall'azienda (ambito organization)", async () => {
    const a = await conFatture("C", [{ importo: 100, scope: "azienda" }, { importo: 50 }]);
    expect((await withOrganization(a, () => dashboardRepo.economics())).outstanding).toBe(150);
  });
});
