// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import { useActionToast, type ActionToastState } from "./use-action-toast";

beforeEach(() => {
  toastMock.success.mockReset();
  toastMock.error.mockReset();
});
afterEach(() => cleanup());

function render(options?: { errors?: boolean }) {
  return renderHook(({ state }) => useActionToast(state, undefined, options), {
    initialProps: { state: {} as ActionToastState },
  });
}

describe("useActionToast", () => {
  it("con { errors: false } non ripete nel toast l'errore già mostrato inline", () => {
    const { rerender } = render({ errors: false });

    rerender({ state: { error: "Nome obbligatorio" } });

    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("con { errors: false } la conferma passa comunque dal toast", () => {
    const { rerender } = render({ errors: false });

    rerender({ state: { success: "Cliente salvato" } });

    expect(toastMock.success).toHaveBeenCalledWith("Cliente salvato");
  });

  it("di default l'errore va nel toast", () => {
    const { rerender } = render();

    rerender({ state: { error: "Nome obbligatorio" } });

    expect(toastMock.error).toHaveBeenCalledWith("Nome obbligatorio");
  });
});
