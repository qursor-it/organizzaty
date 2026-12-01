// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { InvoicingState } from "@/modules/invoices/invoicing-mode.service";
import { InvoicingCard } from "./invoicing-card";

vi.mock("./actions", () => ({
  changeInvoicingModeAction: vi.fn(async () => ({ ok: true })),
  updateCompanyNumberingAction: vi.fn(async () => ({ ok: true })),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

const state: InvoicingState = {
  mode: "professionista",
  year: 2026,
  invoicesThisYear: 0,
  companyInvoicesThisYear: 0,
  companyPrefix: "FT",
  companyNextNumber: "FT-2026-001",
};

describe("InvoicingCard", () => {
  it("senza fatture nell'anno l'owner può cambiare modalità", () => {
    render(<InvoicingCard state={state} canChangeMode />);
    expect(screen.getByTestId("invoicing-mode-state").textContent).toContain("non ci sono ancora fatture");
    expect(screen.getByRole("radio", { name: /Fattura l'azienda/ })).toBeTruthy();
  });

  it("con fatture nell'anno spiega la regola e blocca la scelta", () => {
    render(<InvoicingCard state={{ ...state, invoicesThisYear: 3 }} canChangeMode />);
    expect(screen.getByTestId("invoicing-mode-state").textContent).toContain("dal 1 gennaio");
    expect(screen.getByRole("radio", { name: /Fattura l'azienda/ }).matches(":disabled")).toBe(true);
  });

  it("chi non è owner vede lo stato ma non il form", () => {
    render(<InvoicingCard state={state} canChangeMode={false} />);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText(/solo l'owner/)).toBeTruthy();
  });
});
