// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ClientHeaderMenu } from "./client-header-menu";

// Stub jsdom per Radix DropdownMenu (ResizeObserver, scrollIntoView, pointer API).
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

const { convertMock, deleteMock, pushMock } = vi.hoisted(() => ({
  convertMock: vi.fn<(formData: FormData) => Promise<void>>(async () => {}),
  deleteMock: vi.fn<(formData: FormData) => Promise<void>>(async () => {}),
  pushMock: vi.fn(),
}));
vi.mock("../actions", () => ({
  convertClientToLeadAction: convertMock,
  deleteClientAction: deleteMock,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// Le azioni girano dentro una transition (o dentro l'action di un form React):
// senza lasciarla completare prima dello smontaggio, lo scheduler continua a
// lavorare dopo il teardown di jsdom e il worker vitest esplode su `window`.
afterEach(async () => {
  await act(async () => {});
  cleanup();
});

// Radix apre il DropdownMenuTrigger su `pointerdown`, mai su `click`.
function openMenu() {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Altre azioni" }), {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
}

describe("ClientHeaderMenu", () => {
  it("«Converti in potenziale» invia il form di conversione", async () => {
    render(<ClientHeaderMenu clientId="c1" clientName="Bianchi S.r.l." />);
    openMenu();
    fireEvent.click(await screen.findByText("Converti in potenziale"));

    await waitFor(() => expect(convertMock).toHaveBeenCalledTimes(1));
    expect(convertMock.mock.calls[0][0].get("id")).toBe("c1");
  });

  it("«Elimina» chiede conferma e solo dopo cancella, tornando alla lista", async () => {
    render(<ClientHeaderMenu clientId="c1" clientName="Bianchi S.r.l." />);
    openMenu();
    fireEvent.click(await screen.findByText("Elimina"));

    expect(deleteMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Elimina" }));

    await waitFor(() => expect(deleteMock).toHaveBeenCalledTimes(1));
    expect(pushMock).toHaveBeenCalledWith("/dashboard/clienti");
  });
});
