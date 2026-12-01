import { afterAll, describe, expect, it } from "vitest";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * CollabDoc ha organizationId (fase B1): una riga creata sotto un'azienda non si
 * legge ne' si cancella sotto un'altra. Con DATABASE_URL_APP il filtro e' anche
 * quello di Postgres (RLS); senza, e' l'estensione di db.ts.
 */
const state = Buffer.from([1, 2, 3]);

afterAll(async () => {
  await disconnectDb();
});

async function twoOrgs() {
  const a = await createTestOrganization({ data: { name: "ZIntegTest CollabDoc A" } });
  const b = await createTestOrganization({ data: { name: "ZIntegTest CollabDoc B" } });
  return { a, b };
}

async function cleanup(names: string[], orgIds: string[]) {
  await platformDb.collabDoc.deleteMany({ where: { name: { in: names } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
}

describe("CollabDoc per azienda", () => {
  it("una riga creata sotto A non si legge ne' si cancella sotto B", async () => {
    const { a, b } = await twoOrgs();
    const name = `note:zinteg-collab-iso-${Date.now()}`;
    try {
      const created = await withOrganization(a.id, () => prisma.collabDoc.create({ data: { name, state } }));
      expect(created.organizationId).toBe(a.id);

      expect(await withOrganization(b.id, () => prisma.collabDoc.findUnique({ where: { name } }))).toBeNull();
      expect(await withOrganization(b.id, () => prisma.collabDoc.findMany({ where: { name } }))).toEqual([]);
      const deleted = await withOrganization(b.id, () => prisma.collabDoc.deleteMany({ where: { name } }));
      expect(deleted.count).toBe(0);

      expect(await withOrganization(a.id, () => prisma.collabDoc.findUnique({ where: { name } }))).not.toBeNull();
    } finally {
      await cleanup([name], [a.id, b.id]);
    }
  });

  it("l'upsert sotto contesto crea la riga con l'azienda e poi la aggiorna", async () => {
    const { a, b } = await twoOrgs();
    const name = `note:zinteg-collab-upsert-${Date.now()}`;
    try {
      const upsert = () =>
        withOrganization(a.id, () =>
          prisma.collabDoc.upsert({
            where: { name },
            create: { name, state },
            update: { state, version: { increment: 1 } },
          }),
        );
      const first = await upsert();
      expect(first.organizationId).toBe(a.id);
      expect((await upsert()).version).toBe(1);
      expect(await platformDb.collabDoc.count({ where: { name } })).toBe(1);
      // Con un'altra azienda lo stesso name non si riscrive di nascosto.
      await expect(
        withOrganization(b.id, () => prisma.collabDoc.upsert({ where: { name }, create: { name, state }, update: { state } })),
      ).rejects.toThrow();
    } finally {
      await cleanup([name], [a.id, b.id]);
    }
  });
});
