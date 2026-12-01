import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { MoneyAccountType, Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import { receiveExpectedPayment } from "./payment.service";

/**
 * Integration test della conferma di un incasso atteso su PostgreSQL reale:
 * stato, data, movimento e pagato della fattura cambiano insieme, e due
 * conferme contemporanee dello stesso incasso producono UN solo movimento
 * (l'aggiornamento dello stato è condizionato a «ancora atteso»).
 *
 * DB condiviso: si creano solo le righe necessarie e si cancellano per id.
 */

const created = {
  users: [] as string[],
  clients: [] as string[],
  accounts: [] as string[],
  invoices: [] as string[],
  payments: [] as string[],
};

afterEach(async () => {
  const movements = await prisma.moneyMovement.findMany({
    where: { toAccountId: { in: created.accounts } },
    select: { id: true },
  });
  const entityIds = [...created.payments, ...created.invoices, ...movements.map((m) => m.id)];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  await prisma.timelineEvent.deleteMany({ where: { entityId: { in: entityIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: created.payments } } });
  await prisma.moneyMovement.deleteMany({ where: { toAccountId: { in: created.accounts } } });
  await prisma.invoice.deleteMany({ where: { id: { in: created.invoices } } });
  await prisma.moneyAccount.deleteMany({ where: { id: { in: created.accounts } } });
  await prisma.client.deleteMany({ where: { id: { in: created.clients } } });
  await platformDb.user.deleteMany({ where: { id: { in: created.users } } });
  for (const list of Object.values(created)) list.length = 0;
});

async function scenario() {
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const user = await platformDb.user.create({
    data: { name: "ZIntegTest Owner Atteso", email: `zinteg-expected-${tag}@test.local`, memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } } },
  });
  created.users.push(user.id);
  const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };

  const client = await prisma.client.create({ data: { name: "ZIntegTest Cliente Atteso" } });
  created.clients.push(client.id);

  const account = await prisma.moneyAccount.create({
    data: { name: `ZIntegTest Conto ${tag}`, type: MoneyAccountType.company_account },
  });
  created.accounts.push(account.id);

  const invoice = await prisma.invoice.create({
    data: {
      clientId: client.id,
      issuedByUserId: user.id,
      numberingScope: user.id,
      number: `ZINT-${tag}`,
      status: "issued",
      issuerTaxRegime: "ordinario",
      subtotalAmount: 600,
      totalAmount: 600,
    },
  });
  created.invoices.push(invoice.id);

  const payment = await prisma.payment.create({
    data: {
      clientId: client.id,
      invoiceId: invoice.id,
      amount: 600,
      status: "expected",
      expectedDate: new Date("2026-10-05T10:00:00Z"),
    },
  });
  created.payments.push(payment.id);

  return { actor, account, invoice, payment };
}

describe("receiveExpectedPayment", () => {
  it("l'atteso diventa ricevuto con data e movimento, e salda la fattura", async () => {
    const { actor, account, invoice, payment } = await scenario();

    await receiveExpectedPayment(actor, payment.id, {
      toAccountId: account.id,
      paymentDate: "2026-10-05",
    });

    const after = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(after.status).toBe("received");
    expect(after.paymentDate?.toISOString().slice(0, 10)).toBe("2026-10-05");
    expect(after.moneyMovementId).not.toBeNull();

    const movements = await prisma.moneyMovement.findMany({ where: { toAccountId: account.id } });
    expect(movements.map((m) => Number(m.amount))).toEqual([600]);

    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect([Number(inv.paidAmount), inv.status]).toEqual([600, "paid"]);
    // Lo stesso incasso ha cambiato stato: nessun incasso nuovo accanto.
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(1);
  });

  it("due conferme contemporanee: una sola passa, un solo movimento", async () => {
    const { actor, account, payment } = await scenario();

    const results = await Promise.allSettled([
      receiveExpectedPayment(actor, payment.id, { toAccountId: account.id }),
      receiveExpectedPayment(actor, payment.id, { toAccountId: account.id }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.moneyMovement.count({ where: { toAccountId: account.id } })).toBe(1);
  });
});
