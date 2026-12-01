import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import { getProfile, reserveInvoiceSequence, upsertProfile } from "./user.repository";

/**
 * Il profilo che vedono i chiamanti è uno solo, ma i dati che dipendono
 * dall'azienda stanno sulla membership e quelli della persona sul profilo.
 */
const userIds: string[] = [];

afterEach(async () => {
  await platformDb.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
});

async function member() {
  const u = await platformDb.user.create({
    data: {
      name: "ZIntegTest Profilo",
      email: `zinteg-profilo-${Date.now()}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.member } },
      profile: { create: {} },
    },
  });
  userIds.push(u.id);
  return u;
}

describe("profilo diviso tra persona e membership", () => {
  it("scrive ogni campo dove sta e lo rilegge intero", async () => {
    const u = await member();
    await upsertProfile(u.id, { displayName: "Rossi", vatNumber: "IT123", invoicePrefix: "MR" });

    expect(await getProfile(u.id)).toMatchObject({ displayName: "Rossi", vatNumber: "IT123", invoicePrefix: "MR" });
    expect(await prisma.membership.findFirstOrThrow({ where: { userId: u.id } })).toMatchObject({
      vatNumber: "IT123",
      invoicePrefix: "MR",
    });
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: u.id } })).toMatchObject({
      displayName: "Rossi",
    });
  });

  it("il numero della fattura viene dal contatore della membership", async () => {
    const u = await member();
    const year = new Date().getFullYear();
    await prisma.membership.updateMany({
      where: { userId: u.id },
      data: { invoicePrefix: "MR", invoiceCurrentYear: year, invoiceNextSequence: 7 },
    });

    expect(await reserveInvoiceSequence(u.id, year)).toEqual({ prefix: "MR", year, sequence: 7 });
    expect((await prisma.membership.findFirstOrThrow({ where: { userId: u.id } })).invoiceNextSequence).toBe(8);
  });
});
