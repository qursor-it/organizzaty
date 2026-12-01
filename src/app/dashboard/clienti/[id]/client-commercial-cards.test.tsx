// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ClientCommercialCards } from "./client-commercial-cards";
import type { InvoiceData } from "@/modules/invoices/invoice.types";
import {
  QUOTE_TEMPLATE_STANDARD_V1,
  type QuoteData,
} from "@/modules/quotes/quote.types";

// La card Incassi (nello stesso file) importa il service pagamenti, che tira
// dentro Prisma: qui si testano solo le card preventivi/fatture.
vi.mock("@/modules/payments/payment.service", () => ({ listPayments: vi.fn() }));

afterEach(cleanup);

function makeQuote(over: Partial<QuoteData> = {}): QuoteData {
  return {
    id: "q1",
    clientId: "c1",
    projectId: null,
    issuedByUserId: "u1",
    createdById: null,
    number: "PRE-2025-014",
    title: "Restyling e-commerce",
    status: "sent",
    issueDate: null,
    validUntil: null,
    currency: "EUR",
    subtotalAmount: 12400,
    discountAmount: 0,
    issuerTaxRegime: "forfettario",
    contributoPrevidenzialeRate: 0,
    contributoPrevidenzialeAmount: 0,
    taxRate: 0,
    taxAmount: 0,
    marcaDaBolloApplied: false,
    marcaDaBolloAmount: 0,
    totalAmount: 12400,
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
    createdAt: new Date("2026-01-10T10:00:00Z"),
    updatedAt: new Date("2026-01-10T10:00:00Z"),
    deletedAt: null,
    ...over,
  };
}

function makeInvoice(over: Partial<InvoiceData> = {}): InvoiceData {
  return {
    id: "i1",
    clientId: "c1",
    projectId: null,
    quoteId: null,
    issuedByUserId: "u1",
    numberingScope: "u1",
    number: "FT-2025-018",
    status: "partially_paid",
    issueDate: null,
    dueDate: null,
    currency: "EUR",
    subtotalAmount: 9760,
    discountAmount: 0,
    issuerTaxRegime: "forfettario",
    contributoPrevidenzialeRate: 0,
    contributoPrevidenzialeAmount: 0,
    taxRate: 0,
    taxAmount: 0,
    marcaDaBolloApplied: false,
    marcaDaBolloAmount: 0,
    totalAmount: 9760,
    paidAmount: 4880,
    notes: null,
    createdAt: new Date("2026-01-10T10:00:00Z"),
    updatedAt: new Date("2026-01-10T10:00:00Z"),
    deletedAt: null,
    ...over,
  };
}

function paginated<T>(items: T[]) {
  return { items, total: items.length, page: 1, pageSize: 50 };
}

describe("ClientCommercialCards", () => {
  it("la riga di un preventivo porta alla sua pagina di dettaglio", () => {
    render(
      <ClientCommercialCards
        clientId="c1"
        quotes={paginated([makeQuote()])}
        invoices={null}
      />,
    );

    const row = screen.getByText("Restyling e-commerce").closest("a");
    expect(row?.getAttribute("href")).toBe("/dashboard/preventivi/q1");
  });

  it("la fattura parzialmente pagata mostra l'avanzamento dell'incasso", () => {
    render(
      <ClientCommercialCards
        clientId="c1"
        quotes={null}
        invoices={paginated([makeInvoice()])}
      />,
    );

    // 4.880 incassati su 9.760 = metà.
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
  });

  it("senza permessi economici non resta nulla da mostrare", () => {
    const { container } = render(
      <ClientCommercialCards clientId="c1" quotes={null} invoices={null} />,
    );
    expect(container.innerHTML).toBe("");
  });
});
