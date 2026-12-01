// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { error: (...args: unknown[]) => toastError(...args), success: vi.fn() },
}));
vi.mock("../actions", () => ({
  changeQuoteStatusAction: vi.fn(),
  generateQuotePdfAction: vi.fn(),
  createQuoteVersionAction: vi.fn(),
  regenerateVersionPdfAction: vi.fn(),
}));
vi.mock("../../fatture/actions", () => ({ createInvoiceFromQuoteAction: vi.fn() }));

import { changeQuoteStatusAction } from "../actions";
import { QuoteQuickActions } from "./quote-quick-actions";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const base = {
  quoteId: "q1",
  manage: true,
  legacy: false,
  latestPdf: null,
  legacyPdfAvailable: false,
};

describe("QuoteQuickActions", () => {
  it("il prossimo passo cambia lo stato del preventivo e ricarica i dati", async () => {
    vi.mocked(changeQuoteStatusAction).mockResolvedValue();
    render(
      <QuoteQuickActions
        {...base}
        nextStep={{ kind: "status", status: "accepted", label: "Segna come accettato" }}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Segna come accettato" }));
    });
    const fd = vi.mocked(changeQuoteStatusAction).mock.calls[0][0];
    expect([fd.get("id"), fd.get("status")]).toEqual(["q1", "accepted"]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("se il cambio di stato fallisce lo dice e il bottone torna cliccabile", async () => {
    vi.mocked(changeQuoteStatusAction).mockRejectedValue(new Error("boom"));
    render(
      <QuoteQuickActions
        {...base}
        nextStep={{ kind: "status", status: "sent", label: "Segna come inviato" }}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Segna come inviato" }));
    });
    expect(toastError).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Segna come inviato" })).not.toHaveProperty(
      "disabled",
      true,
    );
  });

  it("chi non gestisce i preventivi vede solo il download dell'ultimo PDF", () => {
    render(
      <QuoteQuickActions
        {...base}
        manage={false}
        nextStep={{ kind: "status", status: "accepted", label: "Segna come accettato" }}
        latestPdf={{ versionNumber: 2, href: "/pdf/v2" }}
      />,
    );

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByRole("link", { name: "PDF v2" }).getAttribute("href")).toBe("/pdf/v2");
  });
});
