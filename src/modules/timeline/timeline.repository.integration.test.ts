import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { prisma, platformDb } from "@/lib/db";
import * as timelineRepo from "./timeline.repository";

/**
 * `listForEntities` su PostgreSQL reale: l'`OR` sulle coppie (tipo, id) non si
 * verifica con Prisma mockato, e il punto delicato è proprio che un id uguale
 * con un tipo diverso NON entri. Gli id sono casuali, così il database di
 * sviluppo non interferisce; tutto ciò che il test crea sparisce alla fine.
 */

const eventIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  await prisma.timelineEvent.deleteMany({ where: { id: { in: eventIds } } });
  await prisma.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  eventIds.length = 0;
  userIds.length = 0;
});

async function evento(entityType: string, entityId: string, occurredAt: string, createdById?: string) {
  const e = await prisma.timelineEvent.create({
    data: {
      entityType,
      entityId,
      type: "test_event",
      title: `${entityType} ${occurredAt}`,
      occurredAt: new Date(occurredAt),
      createdById: createdById ?? null,
    },
  });
  eventIds.push(e.id);
  return e;
}

describe("timelineRepo.listForEntities", () => {
  it("prende solo le coppie (tipo, id) richieste, dalla più recente, con il nome autore", async () => {
    const user = await platformDb.user.create({
      data: {
        name: "Autrice Timeline",
        email: `timeline.${randomUUID()}@test.local`,
        // Il nome autore si risolve solo per chi è membro dell'azienda corrente.
        memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: "member" } },
      },
    });
    userIds.push(user.id);
    const invoiceId = randomUUID();
    const paymentId = randomUUID();

    await evento("Invoice", invoiceId, "2001-03-01T10:00:00Z", user.id);
    await evento("Payment", paymentId, "2001-03-05T10:00:00Z");
    // Stesso id della fattura ma altro tipo: non deve entrare.
    await evento("Quote", invoiceId, "2001-03-03T10:00:00Z");
    await evento("Invoice", randomUUID(), "2001-03-04T10:00:00Z");

    const events = await timelineRepo.listForEntities([
      { entityType: "Invoice", entityId: invoiceId },
      { entityType: "Payment", entityId: paymentId },
    ]);

    expect(events.map((e) => [e.entityType, e.entityId])).toEqual([
      ["Payment", paymentId],
      ["Invoice", invoiceId],
    ]);
    expect(events[1].createdByName).toBe("Autrice Timeline");
  });

  it("senza riferimenti non interroga nulla", async () => {
    await expect(timelineRepo.listForEntities([])).resolves.toEqual([]);
  });
});
