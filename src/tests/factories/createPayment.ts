import { PaymentMethod, PaymentStatus } from "@/generated/prisma/client";
import type { PaymentData } from "@/modules/payments/payment.types";

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

let counter = 0;

export function createPayment(
  overrides: Partial<PaymentData> = {},
): PaymentData {
  counter++;
  return {
    id: `payment-${counter}`,
    clientId: "client-1",
    invoiceId: null,
    projectId: null,
    amount: 244,
    currency: "EUR",
    method: PaymentMethod.bank_transfer,
    status: PaymentStatus.expected,
    paymentDate: FIXED_DATE,
    expectedDate: null,
    notes: null,
    moneyMovementId: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    ...overrides,
  };
}
