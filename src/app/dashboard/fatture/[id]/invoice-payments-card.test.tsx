// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PaymentMethod, PaymentStatus } from "@/generated/prisma/client";
import type { PaymentData } from "@/modules/payments/payment.types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("../../pagamenti/actions", () => ({ receiveExpectedPaymentAction: vi.fn() }));

import { InvoicePaymentsCard } from "./invoice-payments-card";

afterEach(cleanup);

function incasso(over: Partial<PaymentData>): PaymentData {
  return {
    id: "p1",
    clientId: "c1",
    invoiceId: "i1",
    projectId: null,
    amount: 400,
    currency: "EUR",
    method: PaymentMethod.bank_transfer,
    status: PaymentStatus.received,
    paymentDate: new Date("2026-09-12T10:00:00Z"),
    expectedDate: null,
    notes: "Acconto",
    moneyMovementId: "m1",
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

const payments = [
  incasso({ id: "p1" }),
  incasso({
    id: "p2",
    status: PaymentStatus.expected,
    amount: 600,
    notes: "Saldo",
    paymentDate: null,
    expectedDate: new Date("2026-10-05T10:00:00Z"),
    moneyMovementId: null,
  }),
];
const collect = { accounts: [{ id: "a1", name: "Conto aziendale" }], defaultDate: "2026-10-05" };

describe("InvoicePaymentsCard", () => {
  it("solo l'incasso atteso si conferma, e il dialog parte da quell'incasso", () => {
    render(<InvoicePaymentsCard payments={payments} collect={collect} invoiceClosed={false} />);

    const bottoni = screen.getAllByRole("button", { name: "Segna ricevuto" });
    expect(bottoni).toHaveLength(1);

    fireEvent.click(bottoni[0]);
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Saldo");
    expect(dialog.querySelector<HTMLInputElement>('input[name="id"]')?.value).toBe("p2");
  });

  it.each([
    ["fattura già chiusa", collect, true],
    ["senza permessi d'incasso", null, false],
  ] as const)("%s: nessun comando di conferma", (_caso, comandi, chiusa) => {
    render(<InvoicePaymentsCard payments={payments} collect={comandi} invoiceClosed={chiusa} />);
    expect(screen.queryByRole("button", { name: "Segna ricevuto" })).toBeNull();
  });
});
