import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { platformDb, transaction } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import * as settingsRepo from "@/modules/settings/settings.repository";
import { changeInvoicingMode } from "./invoicing-mode.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

const orgIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.invoice.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.client.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function aziendaPronta() {
  const org = await createTestOrganization({ data: { name: "ZIntegTest Modalità" } });
  orgIds.push(org.id);
  await platformDb.organizationSettings.create({
    data: { organizationId: org.id, companyLegalName: "ZIntegTest Srl", companyVatNumber: "IT01234567890" },
  });
  const user = await platformDb.user.create({
    data: {
      name: "ZIntegTest Owner",
      email: `zinteg.modalita.${randomUUID()}@test.local`,
      memberships: { create: { organizationId: org.id, role: Role.owner } },
    },
  });
  userIds.push(user.id);
  const client = await platformDb.client.create({ data: { organizationId: org.id, name: "ZIntegTest Cliente" } });
  const owner: AuthUser = { id: user.id, role: Role.owner, isActive: true };
  return { orgId: org.id, owner, userId: user.id, clientId: client.id };
}

describe("cambio di modalità di fatturazione", () => {
  it("senza fatture quest'anno cambia e lascia l'audit; con una fattura creata quest'anno (anche cancellata) no", async () => {
    const { orgId, owner, userId, clientId } = await aziendaPronta();
    await withOrganization(orgId, async () => {
      expect((await changeInvoicingMode(owner, { mode: "azienda" })).invoicingMode).toBe("azienda");
      expect((await changeInvoicingMode(owner, { mode: "professionista" })).invoicingMode).toBe("professionista");
    });
    expect(await platformDb.auditLog.count({ where: { organizationId: orgId, action: "settings.invoicing_mode_changed" } })).toBe(2);

    // Una fattura cancellata (soft delete) occupa comunque il suo numero.
    await platformDb.invoice.create({
      data: {
        organizationId: orgId,
        clientId,
        issuedByUserId: userId,
        numberingScope: userId,
        number: "ZI-2026-001",
        issuerTaxRegime: "ordinario",
        deletedAt: new Date(),
      },
    });
    await withOrganization(orgId, async () => {
      await expect(changeInvoicingMode(owner, { mode: "azienda" })).rejects.toBeInstanceOf(ConflictError);
    });
    expect((await platformDb.organizationSettings.findUniqueOrThrow({ where: { organizationId: orgId } })).invoicingMode).toBe(
      "professionista",
    );
  });

  it("una fattura creata l'anno scorso non blocca il cambio", async () => {
    const { orgId, owner, userId, clientId } = await aziendaPronta();
    await platformDb.invoice.create({
      data: {
        organizationId: orgId,
        clientId,
        issuedByUserId: userId,
        numberingScope: userId,
        number: "ZI-2025-001",
        issuerTaxRegime: "ordinario",
        createdAt: new Date(new Date().getFullYear() - 1, 5, 1),
      },
    });
    await withOrganization(orgId, async () => {
      expect((await changeInvoicingMode(owner, { mode: "azienda" })).invoicingMode).toBe("azienda");
    });
  });

  it("il cambio aspetta una fattura in corso (lock condiviso) e poi vede che c'è", async () => {
    const { orgId, owner, userId, clientId } = await aziendaPronta();
    await withOrganization(orgId, async () => {
      let rilascia!: () => void;
      const fineFattura = new Promise<void>((resolve) => (rilascia = resolve));
      let lockPreso!: () => void;
      const preso = new Promise<void>((resolve) => (lockPreso = resolve));

      // La "fattura in corso": lock condiviso, poi la riga, poi commit quando lo diciamo noi.
      const fattura = transaction(async (tx) => {
        await settingsRepo.lockInvoicingMode(tx, "share");
        await tx.invoice.create({
          data: { clientId, issuedByUserId: userId, numberingScope: userId, number: "ZI-LOCK-001", issuerTaxRegime: "ordinario" },
        });
        lockPreso();
        await fineFattura;
      });
      await preso;

      let cambioFinito = false;
      const cambio = changeInvoicingMode(owner, { mode: "azienda" }).then(
        () => (cambioFinito = true),
        (error: unknown) => {
          cambioFinito = true;
          throw error;
        },
      );
      await new Promise((r) => setTimeout(r, 400));
      expect(cambioFinito).toBe(false); // sta aspettando la fattura

      rilascia();
      await fattura;
      // Ora la fattura è confermata: il cambio la vede e rifiuta.
      await expect(cambio).rejects.toBeInstanceOf(ConflictError);
    });
  });
});
