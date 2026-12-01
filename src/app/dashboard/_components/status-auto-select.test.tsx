// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import { StatusAutoSelect } from "./status-auto-select";

// Stub jsdom per Radix Select (scrollIntoView, pointer API, ResizeObserver).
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
  vi.clearAllMocks();
});

describe("StatusAutoSelect", () => {
  it("se l'app e' stata aggiornata nel frattempo avvisa di ricaricare invece dell'errore generico", async () => {
    const action = vi.fn().mockRejectedValue(new UnrecognizedActionError("not found"));
    render(
      <StatusAutoSelect
        id="q1"
        status="draft"
        options={[
          { value: "draft", label: "Bozza" },
          { value: "sent", label: "Inviato" },
        ]}
        action={action}
        successMessage="Stato aggiornato"
      />,
    );

    fireEvent.pointerDown(screen.getByRole("combobox"), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    const option = await screen.findByRole("option", { name: "Inviato" });
    await act(async () => {
      fireEvent.click(option);
    });
    expect(action).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "stale-deployment" }),
    );
  });
});
