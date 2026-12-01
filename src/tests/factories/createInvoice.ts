import { InvoiceStatus } from "@/generated/prisma/client";
import type { InvoiceData, InvoiceWithLines } from "@/modules/invoices/invoice.types";

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

let counter = 0;

export function createInvoice(
  overrides: Partial<InvoiceData> = {},
): InvoiceWithLines {
  counter++;
  return {
    id: `invoice-${counter}`,
    clientId: "client-1",
    projectId: null,
    quoteId: null,
    issuedByUserId: "user-1",
    numberingScope: "user-1",
    number: `FAT-2026-${String(counter).padStart(3, "0")}`,
    status: InvoiceStatus.draft,
    issueDate: FIXED_DATE,
    dueDate: new Date("2026-02-15T12:00:00.000Z"),
    currency: "EUR",
    subtotalAmount: 200,
    discountAmount: 0,
    issuerTaxRegime: "ordinario",
    contributoPrevidenzialeRate: 0,
    contributoPrevidenzialeAmount: 0,
    taxRate: 22,
    taxAmount: 44,
    marcaDaBolloApplied: false,
    marcaDaBolloAmount: 0,
    totalAmount: 244,
    paidAmount: 0,
    notes: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    lines: [
      {
        id: `line-${counter}-1`,
        position: 0,
        title: "Sviluppo",
        description: null,
        quantity: 2,
        unitPrice: 100,
        taxRate: 22,
        discountAmount: 0,
        lineTotal: 200,
      },
    ],
    ...overrides,
  };
}
