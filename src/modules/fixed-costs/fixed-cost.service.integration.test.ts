import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { ExpenseStatus, FixedCostFrequency, Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import * as moneyRepo from "@/modules/money/money.repository";
import * as fixedCostRepo from "./fixed-cost.repository";
import { materializeDueFixedCostExpenses } from "./fixed-cost.service";

/**
 * Generazione delle spese ricorrenti su PostgreSQL reale: con il conto la
 * spesa nasce pagata e il saldo scende davvero (il saldo è derivato dai
 * movimenti, qui calcolato dal repository soldi, non dal test). Senza conto
 * resta bozza e il saldo non si muove.
 *
 * Cleanup mirato per id: il DB di sviluppo contiene altri dati che non vanno toccati.
 */

let userId: string;
let actor: AuthUser;
let accountIds: string[] = [];
let costIds: string[] = [];

beforeEach(async () => {
  const user = await platformDb.user.create({
    data: {
      name: "ZInteg",
      email: `zinteg.${randomUUID()}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
    },
  });
  userId = user.id;
  actor = { id: userId, role: Role.owner, isActive: true };
  accountIds = [];
  costIds = [];
});

afterEach(async () => {
  const expenses = await prisma.expense.findMany({
    where: { fixedCostId: { in: costIds } },
    select: { id: true },
  });
  const expenseIds = expenses.map((e) => e.id);
  await prisma.moneyMovement.deleteMany({ where: { expenseId: { in: expenseIds } } });
  await prisma.expense.deleteMany({ where: { id: { in: expenseIds } } });
  await prisma.fixedCost.deleteMany({ where: { id: { in: costIds } } });
  await prisma.moneyAccount.deleteMany({ where: { id: { in: accountIds } } });
  await prisma.auditLog.deleteMany({ where: { userId } });
  await platformDb.user.delete({ where: { id: userId } });
});

async function createAccount(initialBalance: number) {
  const account = await moneyRepo.createAccount({
    name: `ZIntegTest Conto ${randomUUID()}`,
    type: "company_account",
    initialBalance,
    isActive: true,
    ownerUserId: null,
  });
  accountIds.push(account.id);
  return account;
}

async function createAutoCost(paidFromAccountId: string | undefined) {
  const cost = await fixedCostRepo.create({
    name: "ZIntegTest Hosting",
    amount: 120,
    frequency: FixedCostFrequency.annual,
    startDate: new Date("2026-01-15T00:00:00.000Z"),
    autoCreateExpense: true,
    paidFromAccountId,
    createdById: userId,
  });
  costIds.push(cost.id);
  return cost;
}

describe("materializeDueFixedCostExpenses", () => {
  it("con il conto: spesa pagata, movimento datato alla scadenza e saldo in calo", async () => {
    const account = await createAccount(1000);
    const cost = await createAutoCost(account.id);

    // Il DB di sviluppo può contenere altri costi automatici: contano solo i nostri.
    await materializeDueFixedCostExpenses(actor, new Date("2026-02-01T00:00:00.000Z"));

    const expenses = await prisma.expense.findMany({ where: { fixedCostId: cost.id } });
    expect(expenses).toHaveLength(1);
    expect(expenses[0]).toMatchObject({
      status: ExpenseStatus.paid,
      paidFromAccountId: account.id,
    });
    expect(expenses[0].moneyMovementId).not.toBeNull();

    const movement = await prisma.moneyMovement.findUniqueOrThrow({
      where: { id: expenses[0].moneyMovementId! },
    });
    expect(movement.fromAccountId).toBe(account.id);
    expect(movement.toAccountId).toBeNull();
    expect(movement.amount.toNumber()).toBe(120);
    expect(movement.movementDate).toEqual(new Date("2026-01-15T00:00:00.000Z"));
    expect(await moneyRepo.computeBalance(account)).toBe(880);

    // Seconda passata: nessun doppio addebito.
    await materializeDueFixedCostExpenses(actor, new Date("2026-02-01T00:00:00.000Z"));
    expect(await moneyRepo.computeBalance(account)).toBe(880);
  });

  it("senza conto: bozza, nessun movimento", async () => {
    const cost = await createAutoCost(undefined);

    await materializeDueFixedCostExpenses(actor, new Date("2026-02-01T00:00:00.000Z"));

    const expenses = await prisma.expense.findMany({ where: { fixedCostId: cost.id } });
    expect(expenses).toHaveLength(1);
    expect(expenses[0]).toMatchObject({ status: ExpenseStatus.draft, moneyMovementId: null });
  });
});
