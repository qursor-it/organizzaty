// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import { ConfirmDeleteButton } from "./confirm-delete-button";

afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.clearAllMocks();
});

describe("ConfirmDeleteButton", () => {
  it("se l'app e' stata aggiornata nel frattempo avvisa di ricaricare invece dell'errore generico", async () => {
    const action = vi.fn().mockRejectedValue(new UnrecognizedActionError("not found"));
    render(
      <ConfirmDeleteButton
        id="c1"
        action={action}
        title="Eliminare il cliente?"
        description="Non si torna indietro."
        success="Eliminato"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Elimina" }));
    const dialog = await screen.findByRole("alertdialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Elimina" }));
    });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "stale-deployment" }),
    );
  });
});
