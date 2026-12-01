// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QuoteCreateDialog } from "./quote-create-dialog";

// Server action e editor collaborativo non servono al comportamento sotto test
// (quale cliente parte selezionato) e trascinerebbero Prisma/Yjs nel bundle.
vi.mock("./actions", () => ({
  createQuoteAction: vi.fn(async () => ({})),
  updateQuoteAction: vi.fn(async () => ({})),
}));
vi.mock("@/components/editor/rich-field", () => ({ RichField: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// Stub jsdom per Radix (Dialog + Popover del Combobox).
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(async () => {
  await act(async () => {});
  cleanup();
});

describe("QuoteCreateDialog", () => {
  it("aperto dal bottone di default parte col cliente di defaultClientId già scelto", async () => {
    render(
      <QuoteCreateDialog
        clients={[{ id: "c1", name: "Bianchi Arredamenti S.r.l." }]}
        users={[]}
        currentUserName="Andrea"
        defaultTaxRate={22}
        invoicingMode="professionista"
        defaultClientId="c1"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Nuovo preventivo/ }));

    const client = await screen.findByRole("combobox", { name: "Cliente" });
    expect(client.textContent).toContain("Bianchi Arredamenti S.r.l.");
  });

  // Chi ha già un bottone suo (la scheda cliente, che monta il dialog in lazy)
  // pilota l'apertura da fuori: il bottone di default non deve comparire.
  it("controllato dall'esterno si apre senza renderizzare il proprio bottone", async () => {
    render(
      <QuoteCreateDialog
        clients={[{ id: "c1", name: "Bianchi Arredamenti S.r.l." }]}
        users={[]}
        currentUserName="Andrea"
        defaultTaxRate={22}
        invoicingMode="professionista"
        defaultClientId="c1"
        open
        onOpenChange={() => {}}
      />,
    );

    expect(screen.queryByRole("button", { name: /Nuovo preventivo/ })).toBeNull();
    expect(await screen.findByRole("combobox", { name: "Cliente" })).toBeTruthy();
  });
});
