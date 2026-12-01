import { QuoteStatus } from "@/generated/prisma/client";
import {
  QUOTE_TEMPLATE_STANDARD_V1,
  type QuoteData,
  type QuoteWithLines,
} from "@/modules/quotes/quote.types";

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

let counter = 0;

export function createQuote(
  overrides: Partial<QuoteData> = {},
): QuoteWithLines {
  counter++;
  return {
    id: `quote-${counter}`,
    clientId: "client-1",
    projectId: null,
    issuedByUserId: "user-1",
    createdById: null,
    number: `PRV-2026-${String(counter).padStart(3, "0")}`,
    title: null,
    status: QuoteStatus.draft,
    issueDate: FIXED_DATE,
    validUntil: new Date("2026-02-15T12:00:00.000Z"),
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
    notes: null,
    terms: null,
    subtitle: null,
    subject: null,
    introHtml: null,
    timelineItems: [],
    sectionsConfig: [],
    templateId: QUOTE_TEMPLATE_STANDARD_V1,
    acceptedAt: null,
    rejectedAt: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    lines: [
      {
        id: `line-${counter}-1`,
        position: 0,
        title: "Sviluppo",
        description: null,
        subtitle: null,
        deliverable: null,
        effortDays: null,
        descriptionHtml: null,
        quantity: 2,
        unitPrice: 100,
        taxRate: 22,
        discountAmount: 0,
        lineTotal: 200,
      },
    ],
    pdfs: [],
    clauses: [],
    ...overrides,
  };
}
