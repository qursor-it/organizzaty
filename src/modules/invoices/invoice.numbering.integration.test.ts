import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { platformDb, transaction } from "@/lib/db";
import { ValidationError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import * as settingsRepo from "@/modules/settings/settings.repository";
import * as userRepo from "@/modules/users/user.repository";
import { createInvoice, duplicateInvoice } from "./invoice.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * La numerazione sotto concorrenza, in entrambe le modalità (A3, task 4).
 * Ogni test ha le sue aziende: i numeri dell'azienda di sviluppo non c'entrano.
 */

const year = new Date().getFullYear();
const orgIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  const where = { organizationId: { in: orgIds } };
  await platformDb.auditLog.deleteMany({ where });
  await platformDb.timelineEvent.deleteMany({ where });
  await platformDb.invoiceLine.deleteMany({ where });
  await platformDb.invoice.deleteMany({ where });
  await platformDb.client.deleteMany({ where });
  await platformDb.organizationSettings.deleteMany({ where });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function azienda(mode: "professionista" | "azienda") {
  const org = await createTestOrganization({ data: { name: `ZIntegTest Numeri ${mode}` } });
  orgIds.push(org.id);
  await platformDb.organizationSettings.create({
    data: {
      organizationId: org.id,
      invoicingMode: mode,
      invoiceDefaultPrefix: "ZA",
      companyLegalName: "ZIntegTest Srl",
      companyVatNumber: "IT01234567890",
    },
  });
  const client = await platformDb.client.create({ data: { organizationId: org.id, name: "ZIntegTest Cliente" } });
  return { orgId: org.id, clientId: client.id };
}

async function persona(
  orgId: string,
  prefix: string | null,
  counter?: { year: number; next: number },
): Promise<AuthUser> {
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${prefix ?? "Persona"}`,
      email: `zinteg.numeri.${randomUUID()}@test.local`,
      memberships: {
        create: {
          organizationId: orgId,
          role: Role.owner,
          invoicePrefix: prefix,
          invoiceCurrentYear: counter?.year,
          invoiceNextSequence: counter?.next ?? 1,
        },
      },
    },
  });
  userIds.push(user.id);
  return { id: user.id, role: Role.owner, isActive: true };
}

const input = (clientId: string) => ({ clientId, lines: [{ title: "Riga", quantity: 1, unitPrice: 100 }] });
const serie = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}-${year}-${String(i + 1).padStart(3, "0")}`);

describe("numerazione delle fatture sotto concorrenza", () => {
  it("professionista: 12 fatture insieme dello stesso emittente, numeri consecutivi senza duplicati né buchi", async () => {
    const { orgId, clientId } = await azienda("professionista");
    const mario = await persona(orgId, "ZP");
    await withOrganization(orgId, async () => {
      const create = await Promise.all(Array.from({ length: 12 }, () => createInvoice(mario, input(clientId))));
      expect(create.map((i) => i.number).sort()).toEqual(serie("ZP", 12));
      expect(new Set(create.map((i) => i.numberingScope))).toEqual(new Set([mario.id]));
    });
    const m = await platformDb.membership.findFirstOrThrow({ where: { userId: mario.id } });
    expect(m.invoiceNextSequence).toBe(13);
  });

  it("professionista: due emittenti hanno serie separate, e lo stesso numero è ammesso", async () => {
    const { orgId, clientId } = await azienda("professionista");
    const mario = await persona(orgId, "ZP");
    const lucia = await persona(orgId, "ZP");
    await withOrganization(orgId, async () => {
      const create = await Promise.all([
        ...Array.from({ length: 6 }, () => createInvoice(mario, input(clientId))),
        ...Array.from({ length: 6 }, () => createInvoice(lucia, input(clientId))),
      ]);
      const di = (a: AuthUser) => create.filter((i) => i.issuedByUserId === a.id).map((i) => i.number).sort();
      expect(di(mario)).toEqual(serie("ZP", 6));
      expect(di(lucia)).toEqual(serie("ZP", 6));
    });
  });

  it("azienda: due persone che emettono insieme condividono una sola serie (e nessun deadlock)", async () => {
    const { orgId, clientId } = await azienda("azienda");
    const mario = await persona(orgId, "ZP");
    const lucia = await persona(orgId, "ZP");
    await withOrganization(orgId, async () => {
      const create = await Promise.all([
        ...Array.from({ length: 6 }, () => createInvoice(mario, input(clientId))),
        ...Array.from({ length: 6 }, () => createInvoice(lucia, input(clientId))),
      ]);
      expect(create.map((i) => i.number).sort()).toEqual(serie("ZA", 12));
      expect(new Set(create.map((i) => i.numberingScope))).toEqual(new Set(["organization"]));
      // Chi l'ha creata resta come responsabile.
      expect(create.filter((i) => i.issuedByUserId === mario.id)).toHaveLength(6);
    });
    const s = await platformDb.organizationSettings.findUniqueOrThrow({ where: { organizationId: orgId } });
    expect(s.invoiceNextSequence).toBe(13);
    expect(s.invoiceCurrentYear).toBe(year);
  });

  it("lo stesso numero in due aziende diverse è ammesso", async () => {
    const a = await azienda("azienda");
    const b = await azienda("azienda");
    const ua = await persona(a.orgId, null);
    const ub = await persona(b.orgId, null);
    const fa = await withOrganization(a.orgId, () => createInvoice(ua, input(a.clientId)));
    const fb = await withOrganization(b.orgId, () => createInvoice(ub, input(b.clientId)));
    expect(fa.number).toBe(`ZA-${year}-001`);
    expect(fb.number).toBe(`ZA-${year}-001`);
  });

  it("cambio d'anno: la sequenza riparte da 1, anche con più richieste insieme", async () => {
    const { orgId, clientId } = await azienda("professionista");
    const mario = await persona(orgId, "ZP", { year: year - 1, next: 57 });
    await withOrganization(orgId, async () => {
      const create = await Promise.all(Array.from({ length: 5 }, () => createInvoice(mario, input(clientId))));
      expect(create.map((i) => i.number).sort()).toEqual(serie("ZP", 5));
    });
    const m = await platformDb.membership.findFirstOrThrow({ where: { userId: mario.id } });
    expect([m.invoiceCurrentYear, m.invoiceNextSequence]).toEqual([year, 6]);
  });

  it("l'emittente deve essere membro dell'azienda", async () => {
    const a = await azienda("professionista");
    const b = await azienda("professionista");
    const ua = await persona(a.orgId, "ZP");
    const ub = await persona(b.orgId, "ZP");
    await withOrganization(a.orgId, async () => {
      await expect(createInvoice(ua, { ...input(a.clientId), issuedByUserId: ub.id })).rejects.toBeInstanceOf(
        ValidationError,
      );
    });
  });

  it("un rollback restituisce il numero, in entrambe le modalità", async () => {
    const prof = await azienda("professionista");
    const mario = await persona(prof.orgId, "ZP");
    await withOrganization(prof.orgId, async () => {
      await transaction(async (tx) => {
        await userRepo.reserveInvoiceSequence(mario.id, year, tx);
        throw new Error("rollback voluto");
      }).catch(() => undefined);
      expect((await createInvoice(mario, input(prof.clientId))).number).toBe(`ZP-${year}-001`);
    });

    const az = await azienda("azienda");
    const lucia = await persona(az.orgId, null);
    await withOrganization(az.orgId, async () => {
      await transaction(async (tx) => {
        await settingsRepo.reserveInvoiceSequence(year, tx);
        throw new Error("rollback voluto");
      }).catch(() => undefined);
      expect((await createInvoice(lucia, input(az.clientId))).number).toBe(`ZA-${year}-001`);
    });
  });

  it("la riserva tiene la riga fino al commit: la seconda aspetta la prima e prende il numero dopo", async () => {
    const { orgId } = await azienda("professionista");
    const mario = await persona(orgId, "ZP");
    await withOrganization(orgId, async () => {
      let conferma!: () => void;
      const attesa = new Promise<void>((r) => (conferma = r));
      let riservato!: (v: number) => void;
      const primoNumero = new Promise<number>((r) => (riservato = r));

      const prima = transaction(async (tx) => {
        riservato((await userRepo.reserveInvoiceSequence(mario.id, year, tx)).sequence);
        await attesa; // tiene la transazione aperta
      });
      expect(await primoNumero).toBe(1);

      let secondaFinita = false;
      const seconda = transaction((tx) => userRepo.reserveInvoiceSequence(mario.id, year, tx)).then((r) => {
        secondaFinita = true;
        return r.sequence;
      });
      await new Promise((r) => setTimeout(r, 400));
      expect(secondaFinita).toBe(false);

      conferma();
      await prima;
      expect(await seconda).toBe(2);
    });
  });

  it("una fattura nata in professionista, duplicata dopo il passaggio ad azienda, segue la nuova modalità", async () => {
    const { orgId, clientId } = await azienda("professionista");
    const mario = await persona(orgId, "ZP");
    await withOrganization(orgId, async () => {
      const vecchia = await createInvoice(mario, input(clientId));
      expect(vecchia.numberingScope).toBe(mario.id);
      expect(vecchia.number).toBe(`ZP-${year}-001`);

      // L'azienda passa alla modalità azienda, con un regime suo.
      await platformDb.organizationSettings.update({
        where: { organizationId: orgId },
        data: { invoicingMode: "azienda", companyTaxRegime: "forfettario", companyContributoPrevidenzialeRate: 4 },
      });

      const copia = await duplicateInvoice(mario, vecchia.id);
      expect(copia.numberingScope).toBe("organization");
      expect(copia.number).toBe(`ZA-${year}-001`);
      expect(copia.issuedByUserId).toBe(mario.id);
      expect(copia.issuerTaxRegime).toBe("forfettario");
      expect(copia.taxRate).toBe(0);
      expect(copia.contributoPrevidenzialeRate).toBe(4);
      // L'originale resta com'era.
      expect((await platformDb.invoice.findUniqueOrThrow({ where: { id: vecchia.id } })).numberingScope).toBe(mario.id);
    });
    const s = await platformDb.organizationSettings.findUniqueOrThrow({ where: { organizationId: orgId } });
    expect(s.invoiceNextSequence).toBe(2);
    // Il contatore della membership non è stato toccato dalla copia.
    const m = await platformDb.membership.findFirstOrThrow({ where: { userId: mario.id } });
    expect(m.invoiceNextSequence).toBe(2);
  });
});
