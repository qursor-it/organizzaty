import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { platformDb, prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { reserveTaskCodeSequence } from "@/modules/settings/settings.repository";
import { createTestOrganization, deleteTestOrganization } from "@/tests/integration/organizations";

/** La serie TASK-n è di ogni azienda: niente sequence globale. */
let other: string | null = null;
const taskIds: string[] = [];

afterEach(async () => {
  await platformDb.task.deleteMany({ where: { id: { in: taskIds.splice(0) } } });
  if (other) {
    await platformDb.organizationSettings.deleteMany({ where: { organizationId: other } });
    await deleteTestOrganization({ where: { id: other } });
  }
  other = null;
});

describe("reserveTaskCodeSequence", () => {
  it("numeri consecutivi nella stessa azienda, e un'azienda nuova parte da 1", async () => {
    const a = await reserveTaskCodeSequence();
    expect(await reserveTaskCodeSequence()).toBe(a + 1);

    other = (await createTestOrganization({ data: { name: "ZIntegTest Altra", settings: { create: {} } } })).id;
    const created = other;
    expect(await withOrganization(created, () => reserveTaskCodeSequence(prisma, created))).toBe(1);
  });

  it("lo stesso codice in due aziende è ammesso", async () => {
    other = (await createTestOrganization({ data: { name: "ZIntegTest Altra", settings: { create: {} } } })).id;
    const code = `ZTEST-${Date.now()}`;
    const a = await prisma.task.create({ data: { title: "a", code, organizationId: DEFAULT_ORGANIZATION_ID } });
    const b = await platformDb.task.create({ data: { title: "b", code, organizationId: other } });
    taskIds.push(a.id, b.id);
    expect(a.code).toBe(b.code);
  });
});
