import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import * as moneyRepo from "@/modules/money/money.repository";
import {
  archivePayment,
  listPayments,
  markInvoicePaidWithPayment,
  registerInvoicePayment,
  updatePayment,
} from "./payment.service";

/**
 * Integration test dell'accantonamento tasse sugli incassi (BOARD-50): il
 * trasferimento verso il conto tasse nasce con l'incasso, nella stessa
 * transazione, agganciato al pagamento — quindi segue l'incasso quando
 * cambia l'importo e sparisce quando lo si archivia.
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
  const payments = await prisma.payment.findMany({
    where: { invoiceId: { in: created.invoiceIds } },
    select: { id: true },
  });
  const paymentIds = [...new Set([...created.paymentIds, ...payments.map((p) => p.id)])];
  const movements = await prisma.moneyMovement.findMany({
    where: { paymentId: { in: paymentIds } },
    select: { id: true },
  });
  const entityIds = [...paymentIds, ...created.invoiceIds, ...movements.map((m) => m.id)];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  await prisma.timelineEvent.deleteMany({ where: { clientId: { in: created.clientIds } } });
  await prisma.moneyMovement.deleteMany({ where: { paymentId: { in: paymentIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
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

/** Fattura da 1000 € con marca da bollo da 2 €, un conto di accredito (1000) e un conto tasse (200). */
async function scenario() {
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const user = await platformDb.user.create({
    data: {
      name: "ZIntegTest Owner Tasse",
      email: `zinteg-tax-${tag}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
    },
  });
  created.userIds.push(user.id);
  const owner: AuthUser = { id: user.id, role: Role.owner, isActive: true };

  const main = await prisma.moneyAccount.create({
    data: { name: `ZIntegTest Principale ${tag}`, initialBalance: 1000 },
  });
  const tax = await prisma.moneyAccount.create({
    data: { name: `ZIntegTest Tasse ${tag}`, initialBalance: 200 },
  });
  created.accountIds.push(main.id, tax.id);

  const client = await prisma.client.create({ data: { name: "ZIntegTest Cliente Tasse" } });
  created.clientIds.push(client.id);
  const invoice = await prisma.invoice.create({
    data: {
      clientId: client.id,
      issuedByUserId: user.id,
      number: `ZINTEG-TAX-${tag}`,
      numberingScope: user.id,
      status: "issued",
      issuerTaxRegime: "ordinario",
      totalAmount: 1000,
      marcaDaBolloApplied: true,
      marcaDaBolloAmount: 2,
    },
  });
  created.invoiceIds.push(invoice.id);
  return { owner, main: main.id, tax: tax.id, invoice };
}

describe("accantonamento tasse sugli incassi (BOARD-50)", () => {
  it("un acconto accantona la quota senza bollo; archiviarlo riporta i due conti com'erano", async () => {
    const { owner, main, tax, invoice } = await scenario();

    const payment = await registerInvoicePayment(owner, invoice.id, {
      amount: 400,
      toAccountId: main,
      taxPercent: 20,
      taxAccountId: tax,
    });
    created.paymentIds.push(payment.id);

    // 400 entrano; 20% di 400 × (1000 − 2) / 1000 = 79,84 passano al conto tasse.
    expect(await balanceOf(main)).toBe(1320.16);
    expect(await balanceOf(tax)).toBe(279.84);
    const movements = await prisma.moneyMovement.findMany({
      where: { paymentId: payment.id, deletedAt: null },
    });
    expect(movements).toHaveLength(2);
    const setAside = movements.find((m) => m.fromAccountId === main)!;
    expect(setAside).toMatchObject({
      toAccountId: tax,
      invoiceId: invoice.id,
      clientId: invoice.clientId,
      reason: `Accantonamento tasse 20% – ${invoice.number}`,
    });
    expect(
      await prisma.auditLog.count({ where: { entityId: setAside.id, action: "money_movement.created" } }),
    ).toBe(1);

    await archivePayment(owner, payment.id);

    expect(await balanceOf(main)).toBe(1000);
    expect(await balanceOf(tax)).toBe(200);
    expect(await prisma.moneyMovement.count({ where: { paymentId: payment.id, deletedAt: null } })).toBe(0);
  });

  it("l'elenco incassi mostra il conto di accredito, non il conto tasse dell'accantonamento", async () => {
    const { owner, main, tax, invoice } = await scenario();
    const payment = await registerInvoicePayment(owner, invoice.id, {
      amount: 400,
      toAccountId: main,
      taxPercent: 20,
      taxAccountId: tax,
    });
    created.paymentIds.push(payment.id);

    const { items } = await listPayments(owner, { invoiceId: invoice.id });
    const mainName = (await moneyRepo.findAccountById(main))!.name;
    expect(items.find((p) => p.id === payment.id)?.receivedAccountName).toBe(mainName);
  });

  it("cambiando l'importo dell'incasso l'accantonamento si ricalcola in proporzione", async () => {
    const { owner, main, tax, invoice } = await scenario();
    const payment = await registerInvoicePayment(owner, invoice.id, {
      amount: 400,
      toAccountId: main,
      taxPercent: 20,
      taxAccountId: tax,
      includeMarcaDaBollo: true,
    });
    created.paymentIds.push(payment.id);
    expect(await balanceOf(tax)).toBe(280);

    await updatePayment(owner, payment.id, { amount: 250 });

    // 80 × 250 / 400 = 50; il vecchio accantonamento è cancellato, non sommato.
    expect(await balanceOf(tax)).toBe(250);
    expect(await balanceOf(main)).toBe(1200);
    const active = await prisma.moneyMovement.findMany({ where: { paymentId: payment.id, deletedAt: null } });
    expect(active.map((m) => Number(m.amount)).sort((a, b) => a - b)).toEqual([50, 250]);
  });

  it("«Segna come pagata» salda la fattura e l'accantonamento (totale − bollo) è agganciato all'incasso", async () => {
    const { owner, main, tax, invoice } = await scenario();

    const payment = await markInvoicePaidWithPayment(owner, invoice.id, {
      createPayment: "1",
      toAccountId: main,
      taxPercent: "20",
      taxAccountId: tax,
    });
    created.paymentIds.push(payment!.id);

    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.status).toBe("paid");
    expect(after.paidAmount.toNumber()).toBe(1000);
    // 20% di (1000 − 2) = 199,60.
    expect(await balanceOf(main)).toBe(1800.4);
    expect(await balanceOf(tax)).toBe(399.6);
    expect(await prisma.moneyMovement.count({ where: { paymentId: payment!.id, deletedAt: null } })).toBe(2);
    // Una sola entrata sul conto: nessun doppione.
    expect(await prisma.moneyMovement.count({ where: { toAccountId: main, deletedAt: null } })).toBe(1);

    await archivePayment(owner, payment!.id);
    expect(await balanceOf(main)).toBe(1000);
    expect(await balanceOf(tax)).toBe(200);
  });
});
