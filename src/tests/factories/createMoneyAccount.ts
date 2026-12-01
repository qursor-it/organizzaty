import { MoneyAccountType } from "@/generated/prisma/client";
import type { MoneyAccountData } from "@/modules/money/money.types";

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

let counter = 0;

export function createMoneyAccount(
  overrides: Partial<MoneyAccountData> = {},
): MoneyAccountData {
  counter++;
  return {
    id: `account-${counter}`,
    name: `Conto ${counter}`,
    type: MoneyAccountType.company_account,
    currency: "EUR",
    initialBalance: 0,
    isActive: true,
    notes: null,
    ownerUserId: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    ...overrides,
  };
}
