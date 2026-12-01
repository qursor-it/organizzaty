import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { ExpenseStatus, Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import * as moneyRepo from "@/modules/money/money.repository";
import { archiveExpense, createExpense, updateExpense } from "./expense.service";

/**
 * Integration test: archiveExpense toglie dal conto l'uscita generata dalla
 * spesa (BOARD-52). Prima soft-deletava solo la spesa e il saldo derivato
 * continuava a sottrarre l'importo.
 *
 * DB condiviso: si creano solo le righe necessarie e si cancellano per id.
 */

const created = {
  userIds: [] as string[],
  accountIds: [] as string[],
  expenseIds: [] as string[],
  movementIds: [] as string[],
};

afterEach(async () => {
  const entityIds = [...created.expenseIds, ...created.movementIds];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  await prisma.moneyMovement.deleteMany({
    where: { OR: [{ id: { in: created.movementIds } }, { expenseId: { in: created.expenseIds } }] },
  });
  await prisma.expense.deleteMany({ where: { id: { in: created.expenseIds } } });
  await prisma.moneyAccount.deleteMany({ where: { id: { in: created.accountIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: created.userIds } } });
  created.userIds = [];
  created.accountIds = [];
  created.expenseIds = [];
  created.movementIds = [];
});

async function makeUser(role: Role): Promise<AuthUser> {
  const user = await platformDb.user.create({
    data: {
      name: "ZIntegTest Spese",
      email: `zinteg-exp-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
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

async function balanceOf(accountId: string): Promise<number> {
  const account = await moneyRepo.findAccountById(accountId);
  return moneyRepo.computeBalance(account!);
}

async function activeMovements(expenseId: string) {
  return prisma.moneyMovement.findMany({ where: { expenseId, deletedAt: null } });
}

describe("archiveExpense — movimento della spesa (BOARD-52)", () => {
  it("archiviare una spesa pagata cancella il suo movimento e riporta il saldo", async () => {
    const owner = await makeUser(Role.owner);
    const accountId = await makeAccount(1000);

    const expense = await createExpense(owner, {
      description: "ZIntegTest Hosting",
      amount: 120,
      status: ExpenseStatus.paid,
      paidFromAccountId: accountId,
    });
    created.expenseIds.push(expense.id);
    expect(await balanceOf(accountId)).toBe(880);
    expect(expense.moneyMovementId).not.toBeNull();

    await archiveExpense(owner, expense.id);

    expect(await balanceOf(accountId)).toBe(1000);
    expect(await activeMovements(expense.id)).toHaveLength(0);
    expect((await prisma.expense.findUnique({ where: { id: expense.id } }))?.deletedAt).not.toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: expense.id, action: "expense.deleted" },
    });
    expect(audit?.before).toMatchObject({ moneyMovementId: expense.moneyMovementId });
    expect(audit?.after).toEqual({ removedMovementIds: [expense.moneyMovementId] });
    const movementAudit = await prisma.auditLog.findFirst({
      where: { entityId: expense.moneyMovementId!, action: "money_movement.deleted" },
    });
    expect(movementAudit).not.toBeNull();
  });

  it("archiviare una bozza senza movimento non tocca nessun movimento", async () => {
    const owner = await makeUser(Role.owner);
    const accountId = await makeAccount(500);
    // Movimento di un'altra spesa sullo stesso conto: deve restare intatto.
    const other = await createExpense(owner, {
      description: "ZIntegTest Altra spesa",
      amount: 50,
      status: ExpenseStatus.paid,
      paidFromAccountId: accountId,
    });
    created.expenseIds.push(other.id);

    const draft = await createExpense(owner, {
      description: "ZIntegTest Bozza",
      amount: 30,
    });
    created.expenseIds.push(draft.id);

    await archiveExpense(owner, draft.id);

    expect(await balanceOf(accountId)).toBe(450);
    expect(await activeMovements(other.id)).toHaveLength(1);
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: draft.id, action: "expense.deleted" },
    });
    expect(audit?.after).toEqual({ removedMovementIds: [] });
  });

  it("chi gestisce le spese ma non i soldi può archiviare comunque, e il movimento sparisce", async () => {
    const owner = await makeUser(Role.owner);
    const accountId = await makeAccount(300);
    const expense = await createExpense(owner, {
      description: "ZIntegTest Permessi",
      amount: 100,
      status: ExpenseStatus.paid,
      paidFromAccountId: accountId,
    });
    created.expenseIds.push(expense.id);

    const member = await makeUser(Role.member);
    const speseSenzaSoldi: AuthUser = {
      ...member,
      moduleAccess: { expenses: "manage", money: "none" },
    };

    await archiveExpense(speseSenzaSoldi, expense.id);

    expect(await balanceOf(accountId)).toBe(300);
  });
});

describe("updateExpense — permessi sul movimento", () => {
  it("chi gestisce le spese ma non i soldi cambia l'importo e il movimento si sostituisce", async () => {
    const owner = await makeUser(Role.owner);
    const accountId = await makeAccount(500);
    const expense = await createExpense(owner, {
      description: "ZIntegTest Modifica",
      amount: 100,
      status: ExpenseStatus.paid,
      paidFromAccountId: accountId,
    });
    created.expenseIds.push(expense.id);
    expect(await balanceOf(accountId)).toBe(400);

    const member = await makeUser(Role.member);
    const speseSenzaSoldi: AuthUser = {
      ...member,
      moduleAccess: { expenses: "manage", money: "none" },
    };

    await updateExpense(speseSenzaSoldi, expense.id, { amount: 150 });

    expect(await balanceOf(accountId)).toBe(350);
    const active = await activeMovements(expense.id);
    expect(active.map((m) => Number(m.amount))).toEqual([150]);
  });
});
