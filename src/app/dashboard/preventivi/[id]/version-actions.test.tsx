// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { error: (...args: unknown[]) => toastError(...args), success: vi.fn() },
}));
vi.mock("../actions", () => ({
  createQuoteVersionAction: vi.fn(),
  regenerateVersionPdfAction: vi.fn(),
}));

import { createQuoteVersionAction, regenerateVersionPdfAction } from "../actions";
import { GenerateVersionButton, RegeneratePdfButton } from "./version-actions";

afterEach(() => {
  cleanup();
  toastError.mockClear();
});

describe("azioni sulle versioni del preventivo: richiesta fallita", () => {
  it("Genera versione: mostra un errore e torna cliccabile", async () => {
    vi.mocked(createQuoteVersionAction).mockRejectedValue(new TypeError("Failed to fetch"));
    render(<GenerateVersionButton quoteId="q1" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Genera versione" }));
    });
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Genera versione" })).not.toHaveProperty(
      "disabled",
      true,
    );
  });

  it("Rigenera PDF: mostra un errore e torna cliccabile", async () => {
    vi.mocked(regenerateVersionPdfAction).mockRejectedValue(new TypeError("Failed to fetch"));
    render(<RegeneratePdfButton quoteId="q1" versionId="v1" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Rigenera PDF" }));
    });
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Rigenera PDF" })).not.toHaveProperty(
      "disabled",
      true,
    );
  });
});
