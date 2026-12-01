import type { PersonalTaxPaymentData } from "@/modules/personal-finance/personal-finance.types";

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

let counter = 0;

export function createPersonalTaxPayment(
  overrides: Partial<PersonalTaxPaymentData> = {},
): PersonalTaxPaymentData {
  counter++;
  return {
    id: `personal-tax-payment-${counter}`,
    userId: "u1",
    amount: 500,
    currency: "EUR",
    paidAt: FIXED_DATE,
    note: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    ...overrides,
  };
}
