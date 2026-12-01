import type { MoneyMovementData } from "@/modules/money/money.types";

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

let counter = 0;

export function createMoneyMovement(
  overrides: Partial<MoneyMovementData> = {},
): MoneyMovementData {
  counter++;
  return {
    id: `movement-${counter}`,
    fromAccountId: null,
    toAccountId: `account-1`,
    clientId: null,
    projectId: null,
    invoiceId: null,
    paymentId: null,
    expenseId: null,
    personalInvoiceId: null,
    amount: 100,
    currency: "EUR",
    movementDate: FIXED_DATE,
    reason: null,
    notes: null,
    createdById: `user-1`,
    createdAt: FIXED_DATE,
    deletedAt: null,
    ...overrides,
  };
}
