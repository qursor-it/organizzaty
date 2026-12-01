import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { platformDb, prisma } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "./organization";
import { createTestOrganization, deleteTestOrganization } from "@/tests/integration/organizations";

/**
 * Le righe nuove senza azienda esplicita vanno all'azienda di default (ponte
 * di A1), e i vincoli di dominio valgono dentro l'azienda, non tra aziende.
 */
const tagIds: string[] = [];
let other: string | null = null;

afterEach(async () => {
  await platformDb.tag.deleteMany({ where: { id: { in: tagIds.splice(0) } } });
  if (other) await deleteTestOrganization({ where: { id: other } });
  other = null;
});

describe("organizationId", () => {
  it("una riga creata senza azienda è dell'azienda di default", async () => {
    const tag = await prisma.tag.create({ data: { name: `zinteg-tag-${Date.now()}` } });
    tagIds.push(tag.id);
    expect(tag.organizationId).toBe(DEFAULT_ORGANIZATION_ID);
  });

  it("lo stesso nome di tag: ammesso in due aziende, rifiutato nella stessa", async () => {
    const name = `zinteg-tag-${Date.now()}`;
    other = (await createTestOrganization({ data: { name: "ZIntegTest Altra" } })).id;
    const a = await prisma.tag.create({ data: { name } });
    const b = await platformDb.tag.create({ data: { name, organizationId: other } });
    tagIds.push(a.id, b.id);

    await expect(prisma.tag.create({ data: { name } })).rejects.toMatchObject({ code: "P2002" });
  });
});
