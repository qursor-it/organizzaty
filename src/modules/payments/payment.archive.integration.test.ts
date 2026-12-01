import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import * as moneyRepo from "@/modules/money/money.repository";
import { archivePayment, registerInvoicePayment } from "./payment.service";

/**
 * Integration test: archivePayment toglie dal conto le entrate generate
 * dall'incasso, scrive l'audit e ricalcola la fattura (BOARD-53). Prima
 * soft-deletava solo il pagamento: il saldo restava gonfiato e non c'era
 * nessun AuditLog.
 *
 * DB condiviso: si creano solo le righe necessarie e si cancellano per id.
 */

const created = {
  userIds: [] as string[],
  accountIds: [] as string[],
  clientIds: [] as string[],
  invoiceIds: [] as string[],
  paymentIds: [] as string[],
};

afterEach(async () => {
  const movements = await prisma.moneyMovement.findMany({
    where: { paymentId: { in: created.paymentIds } },
    select: { id: true },
  });
  const entityIds = [...created.paymentIds, ...created.invoiceIds, ...movements.map((m) => m.id)];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  await prisma.timelineEvent.deleteMany({ where: { clientId: { in: created.clientIds } } });
  await prisma.moneyMovement.deleteMany({ where: { paymentId: { in: created.paymentIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: created.paymentIds } } });
  await prisma.invoice.deleteMany({ where: { id: { in: created.invoiceIds } } });
  await prisma.client.deleteMany({ where: { id: { in: created.clientIds } } });
  await prisma.moneyAccount.deleteMany({ where: { id: { in: created.accountIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: created.userIds } } });
  for (const key of Object.keys(created) as (keyof typeof created)[]) created[key] = [];
});

async function balanceOf(accountId: string): Promise<number> {
  const account = await moneyRepo.findAccountById(accountId);
  return moneyRepo.computeBalance(account!);
}

describe("archivePayment — movimenti, fattura e audit (BOARD-53)", () => {
  it("archiviare un incasso ricevuto riporta il saldo, riapre la fattura e scrive l'audit", async () => {
    const user = await platformDb.user.create({
      data: {
        name: "ZIntegTest Owner Archivio",
        email: `zinteg-arc-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
        memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
      },
    });
    created.userIds.push(user.id);
    const owner: AuthUser = { id: user.id, role: Role.owner, isActive: true };

    const account = await prisma.moneyAccount.create({
      data: { name: `ZIntegTest Conto ${Math.random()}`, initialBalance: 1000 },
    });
    created.accountIds.push(account.id);
    const client = await prisma.client.create({ data: { name: "ZIntegTest Cliente Archivio" } });
    created.clientIds.push(client.id);
    const invoice = await prisma.invoice.create({
      data: {
        clientId: client.id,
        issuedByUserId: user.id,
        number: `ZINTEG-${Date.now()}`,
        numberingScope: user.id,
        status: "issued",
        issuerTaxRegime: "ordinario",
        totalAmount: 244,
      },
    });
    created.invoiceIds.push(invoice.id);

    const payment = await registerInvoicePayment(owner, invoice.id, {
      amount: 244,
      toAccountId: account.id,
    });
    created.paymentIds.push(payment.id);
    expect(await balanceOf(account.id)).toBe(1244);
    const paid = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(paid.status).toBe("paid");
    expect(paid.paidAmount.toNumber()).toBe(244);

    // Un secondo movimento agganciato all'incasso solo dal lato del movimento
    // (come gli accantonamenti fiscali): deve sparire anche lui.
    const extra = await prisma.moneyMovement.create({
      data: { fromAccountId: account.id, amount: 50, paymentId: payment.id },
    });
    expect(await balanceOf(account.id)).toBe(1194);

    await archivePayment(owner, payment.id);

    expect(await balanceOf(account.id)).toBe(1000);
    expect(await prisma.moneyMovement.count({ where: { paymentId: payment.id, deletedAt: null } })).toBe(0);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).deletedAt).not.toBeNull();

    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.status).toBe("issued");
    expect(after.paidAmount.toNumber()).toBe(0);

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: payment.id, action: "payment.deleted" },
    });
    expect(audit?.userId).toBe(user.id);
    expect(audit?.before).toMatchObject({ amount: 244, currency: "EUR", invoiceId: invoice.id });
    const removed = (audit?.after as { removedMovementIds: string[] }).removedMovementIds;
    expect([...removed].sort()).toEqual([payment.moneyMovementId!, extra.id].sort());
    expect(
      await prisma.auditLog.count({
        where: { action: "money_movement.deleted", entityId: { in: removed } },
      }),
    ).toBe(2);
  });
});
