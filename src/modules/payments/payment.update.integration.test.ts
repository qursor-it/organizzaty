import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import * as moneyRepo from "@/modules/money/money.repository";
import { createPayment, updatePayment } from "./payment.service";

/**
 * Integration test: updatePayment sostituisce il movimento dell'incasso senza
 * richiedere il modulo soldi (permesso sull'entità, come archivePayment).
 * Prima chiamava deleteMovement/getMovement, che richiedono canManageMoney:
 * chi gestiva gli incassi ma non i soldi riceveva PermissionDenied a metà,
 * con l'importo dell'incasso già riscritto.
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

async function makeUser(role: Role): Promise<AuthUser> {
  const user = await platformDb.user.create({
    data: {
      name: "ZIntegTest Incassi",
      email: `zinteg-payupd-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role } },
    },
  });
  created.userIds.push(user.id);
  return { id: user.id, role, isActive: true };
}

async function makeAccount(initialBalance: number): Promise<string> {
  const account = await prisma.moneyAccount.create({
    data: { name: `ZIntegTest Conto ${Math.random()}`, initialBalance },
  });
  created.accountIds.push(account.id);
  return account.id;
}

async function makeClient(): Promise<string> {
  const client = await prisma.client.create({ data: { name: "ZIntegTest Cliente Incassi" } });
  created.clientIds.push(client.id);
  return client.id;
}

async function balanceOf(accountId: string): Promise<number> {
  const account = await moneyRepo.findAccountById(accountId);
  return moneyRepo.computeBalance(account!);
}

describe("updatePayment — permessi sul movimento", () => {
  it("chi gestisce gli incassi ma non i soldi cambia l'importo e il movimento si sostituisce", async () => {
    const owner = await makeUser(Role.owner);
    const accountId = await makeAccount(1000);
    const clientId = await makeClient();
    const payment = await createPayment(owner, {
      clientId,
      amount: 100,
      status: "received",
      toAccountId: accountId,
    });
    created.paymentIds.push(payment.id);
    expect(await balanceOf(accountId)).toBe(1100);

    const member = await makeUser(Role.member);
    const incassiSenzaSoldi: AuthUser = {
      ...member,
      moduleAccess: { payments: "manage", money: "none" },
    };

    await updatePayment(incassiSenzaSoldi, payment.id, { amount: 160 });

    expect(await balanceOf(accountId)).toBe(1160);
    const active = await prisma.moneyMovement.findMany({
      where: { paymentId: payment.id, deletedAt: null },
    });
    expect(active.map((m) => Number(m.amount))).toEqual([160]);
    const after = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(after.moneyMovementId).toBe(active[0].id);
  });
});
