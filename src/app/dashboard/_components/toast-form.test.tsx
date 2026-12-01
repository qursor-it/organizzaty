// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import { ToastForm } from "./toast-form";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ToastForm", () => {
  it("se l'app e' stata aggiornata nel frattempo avvisa di ricaricare invece dell'errore generico", async () => {
    const action = vi.fn().mockRejectedValue(new UnrecognizedActionError("not found"));
    render(
      <ToastForm action={action} success="Fatto" error="Operazione non riuscita">
        <button type="submit">Invia</button>
      </ToastForm>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Invia" }));
    });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "stale-deployment" }),
    );
  });

  it("un'azione che restituisce un errore ne mostra il messaggio, non quello fisso", async () => {
    const action = vi.fn().mockResolvedValue({ ok: false, error: "File troppo grande" });
    render(
      <ToastForm action={action} success="Fatto" error="Operazione non riuscita">
        <button type="submit">Invia</button>
      </ToastForm>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Invia" }));
    });
    expect(toast.error).toHaveBeenCalledWith("File troppo grande");
    expect(toast.success).not.toHaveBeenCalled();
  });
});
