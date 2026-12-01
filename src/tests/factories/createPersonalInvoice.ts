import { PersonalInvoiceStatus } from "@/generated/prisma/client";
import type { PersonalInvoiceData } from "@/modules/personal-finance/personal-finance.types";

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

let counter = 0;

export function createPersonalInvoice(
  overrides: Partial<PersonalInvoiceData> = {},
): PersonalInvoiceData {
  counter++;
  return {
    id: `personal-invoice-${counter}`,
    userId: "u1",
    personalClientId: "personal-client-1",
    number: `${counter}/2026`,
    issueDate: FIXED_DATE,
    description: `Prestazione ${counter}`,
    amount: 1000,
    currency: "EUR",
    status: PersonalInvoiceStatus.issued,
    paidAt: null,
    toAccountId: "acc-main",
    taxPercent: null,
    notes: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    ...overrides,
  };
}
