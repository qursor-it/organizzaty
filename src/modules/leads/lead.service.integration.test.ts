import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { convertLead } from "./lead.service";

/**
 * Integration test: markConverted (lead.repository.ts) è una write guardata
 * (`updateMany` su `convertedClientId: null`) dentro la transazione di
 * convertLead — una doppia conversione concorrente sullo stesso lead deve
 * produrre un solo Client, mai un client orfano da una tx rollbackata a metà.
 *
 * DB condiviso: si creano solo le righe necessarie e si cancellano per id.
 */

let userId: string | undefined;
let leadId: string | undefined;
let clientIds: string[] = [];

afterEach(async () => {
  const entityIds = [leadId, ...clientIds].filter((x): x is string => !!x);
  if (entityIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  }
  if (leadId) await prisma.lead.deleteMany({ where: { id: leadId } });
  if (clientIds.length) await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  if (userId) await platformDb.user.deleteMany({ where: { id: userId } });
  userId = leadId = undefined;
  clientIds = [];
});

async function createOwner() {
  const user = await platformDb.user.create({
    data: {
      name: "ZIntegTest Owner Lead",
      email: `zinteg-lead-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
    },
  });
  userId = user.id;
  return user;
}

async function createLead(companyName: string) {
  const lead = await prisma.lead.create({
    data: { name: companyName, companyName },
  });
  leadId = lead.id;
  return lead;
}

describe("convertLead — write guardata su markConverted", () => {
  it("doppia conversione concorrente sullo stesso lead: un solo client, la seconda lancia Conflict", async () => {
    const user = await createOwner();
    const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };
    const companyName = `ZIntegTest Cliente Lead ${Date.now()}`;
    const lead = await createLead(companyName);

    const results = await Promise.allSettled([
      convertLead(actor, lead.id),
      convertLead(actor, lead.id),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);

    const clients = await prisma.client.findMany({ where: { name: companyName } });
    expect(clients).toHaveLength(1);
    clientIds = clients.map((c) => c.id);

    const leadAfter = await prisma.lead.findUnique({ where: { id: lead.id } });
    expect(leadAfter?.convertedClientId).toBe(clients[0].id);
    expect(leadAfter?.status).toBe("won");
  });
});
