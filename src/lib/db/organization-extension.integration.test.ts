import { afterEach, describe, expect, it } from "vitest";
import { batch, platformDb, prisma, transaction } from "@/lib/db";
import { CrossOrganizationError } from "@/lib/db/organization-scope";
import { withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganization } from "@/tests/integration/organizations";

/** Due aziende di prova e le righe create, cancellate alla fine col client di piattaforma. */
const orgIds: string[] = [];
const userEmails: string[] = [];
async function org() {
  const o = await createTestOrganization({ data: { name: "ZIntegTest Ext" } });
  orgIds.push(o.id);
  return o.id;
}
afterEach(async () => {
  for (const email of userEmails.splice(0)) {
    await platformDb.membership.deleteMany({ where: { user: { email } } });
    await platformDb.user.deleteMany({ where: { email } });
  }
  for (const id of orgIds.splice(0)) {
    await platformDb.invoiceLine.deleteMany({ where: { organizationId: id } });
    await platformDb.invoice.deleteMany({ where: { organizationId: id } });
    await platformDb.client.deleteMany({ where: { organizationId: id } });
    await platformDb.tag.deleteMany({ where: { organizationId: id } });
    await deleteTestOrganization({ where: { id } });
  }
});

describe("estensione dell'azienda", () => {
  it("lettura e modifica vedono solo l'azienda del contesto", async () => {
    const [a, b] = [await org(), await org()];
    const tagA = await withOrganization(a, () => prisma.tag.create({ data: { name: "zinteg-ext" } }));
    expect(tagA.organizationId).toBe(a);

    await withOrganization(b, async () => {
      expect(await prisma.tag.findMany({ where: { id: tagA.id } })).toEqual([]);
      expect(await prisma.tag.findUnique({ where: { id: tagA.id } })).toBeNull();
      expect((await prisma.tag.updateMany({ where: { id: tagA.id }, data: { color: "x" } })).count).toBe(0);
      expect((await prisma.tag.deleteMany({ where: { id: tagA.id } })).count).toBe(0);
      await expect(prisma.tag.findMany({ where: { organizationId: a } })).rejects.toBeInstanceOf(CrossOrganizationError);
    });
  });

  it("una creazione annidata prende l'azienda del contesto anche nelle righe figlie", async () => {
    const b = await org();
    await withOrganization(b, async () => {
      const client = await prisma.client.create({ data: { name: "ZIntegTest Ext" } });
      const invoice = await prisma.invoice.create({
        data: {
          clientId: client.id,
          issuedByUserId: "zinteg-ext",
          numberingScope: "zinteg-ext",
          number: `ZEXT-${Date.now()}`,
          issuerTaxRegime: "forfettario",
          lines: { create: [{ title: "riga", description: "riga", quantity: 1, unitPrice: 1, lineTotal: 1 }] },
        },
        include: { lines: true },
      });
      expect(invoice.lines.map((l) => l.organizationId)).toEqual([b]);
    });
  });

  it("un modello senza azienda che crea righe annidate prende l'azienda del contesto", async () => {
    const b = await org();
    const email = `zinteg-ext-${Date.now()}@example.test`;
    userEmails.push(email);
    await withOrganization(b, async () => {
      const create = () =>
        prisma.user.create({
          data: { name: "ZIntegTest Ext", email, memberships: { create: { role: "member" } } },
          include: { memberships: true },
        });
      if (process.env.DATABASE_URL_APP?.trim()) {
        // Con il ruolo app la policy su "User" non ha INSERT: la creazione di utenti passa da platformDb.
        await expect(create()).rejects.toThrow(/row-level security/);
        return;
      }
      const user = await create();
      expect(user.memberships.map((m) => m.organizationId)).toEqual([b]);
    });
  });

  it("dentro transaction() niente transazioni proprie: un errore annulla tutto", async () => {
    const a = await org();
    await withOrganization(a, async () => {
      await expect(
        transaction(async (tx) => {
          await tx.tag.create({ data: { name: "zinteg-rollback" } });
          throw new Error("annulla");
        }),
      ).rejects.toThrow("annulla");
      expect(await prisma.tag.count({ where: { name: "zinteg-rollback" } })).toBe(0);
    });
  });

  it("dentro transaction() una query sul client globale ha il suo set_config sulla sua connessione", async () => {
    const b = await org();
    await withOrganization(b, async () => {
      // Il cliente esiste prima: il client globale gira su un'altra connessione e non vede righe non ancora confermate.
      const client = await prisma.client.create({ data: { name: "ZIntegTest Ext" } });
      const invoice = await transaction(async (tx) => {
        const viaTx = await tx.client.create({ data: { name: "ZIntegTest Ext tx" } });
        expect(viaTx.organizationId).toBe(b);
        return prisma.invoice.create({
          data: {
            clientId: client.id,
            issuedByUserId: "zinteg-ext",
            numberingScope: "zinteg-ext",
            number: `ZEXT-GL-${Date.now()}`,
            issuerTaxRegime: "forfettario",
            lines: { create: [{ title: "riga", quantity: 1, unitPrice: 1, lineTotal: 1 }] },
          },
          include: { lines: true },
        });
      });
      expect(invoice.organizationId).toBe(b);
      expect(invoice.lines.map((l) => l.organizationId)).toEqual([b]);
    });
  });

  it("batch() imposta l'azienda per tutte le operazioni", async () => {
    const a = await org();
    const [t1, t2] = await withOrganization(a, () =>
      batch([prisma.tag.create({ data: { name: "zinteg-b1" } }), prisma.tag.create({ data: { name: "zinteg-b2" } })]),
    );
    expect([t1.organizationId, t2.organizationId]).toEqual([a, a]);
  });
});
