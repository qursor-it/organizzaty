// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const reloadIfStale = vi.hoisted(() => vi.fn());
vi.mock("@/lib/stale-deployment", () => ({ reloadIfStaleDeployment: reloadIfStale }));

import { SUPPORT_READ_ONLY_MESSAGE } from "@/modules/support/support.constants";
import { ErrorFallback } from "./error-fallback";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  reloadIfStale.mockReset();
});

describe("ErrorFallback", () => {
  it("errore qualunque: messaggio generico con Riprova e Ricarica", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = render(<ErrorFallback error={new Error("boom")} reset={() => {}} />);
    expect(view.getByText("Qualcosa non ha funzionato")).toBeTruthy();
    expect(view.getByRole("button", { name: "Riprova" })).toBeTruthy();
    expect(reloadIfStale).toHaveBeenCalledTimes(1);
  });

  it("rifiuto di sola lettura del supporto: il messaggio e il pulsante per tornare alla pagina", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const reset = vi.fn();
    const view = render(<ErrorFallback error={new Error(SUPPORT_READ_ONLY_MESSAGE)} reset={reset} />);
    expect(view.getByText(SUPPORT_READ_ONLY_MESSAGE)).toBeTruthy();
    expect(view.queryByText("Qualcosa non ha funzionato")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Torna alla pagina" }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
    expect(reloadIfStale).not.toHaveBeenCalled();
  });
});
