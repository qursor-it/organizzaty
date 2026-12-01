// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("./actions", () => ({
  paletteSearch: vi.fn(),
  paletteOptions: vi.fn(),
  quickCreateTask: vi.fn(),
  quickCreateNote: vi.fn(),
  quickCreateClient: vi.fn(),
  quickCreateLead: vi.fn(),
  quickCreateProject: vi.fn(),
  quickCreateEvent: vi.fn(),
  quickCreateExpense: vi.fn(),
  quickCreatePayment: vi.fn(),
}));

import { paletteOptions, paletteSearch } from "./actions";
import { CommandPalette } from "./command-palette";

// Stub jsdom per cmdk e Radix Dialog.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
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

const perms = { isOwner: true, moduleAccess: {} } as Parameters<typeof CommandPalette>[0];

function togglePalette() {
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
}

describe("CommandPalette — richieste fallite", () => {
  it("se il caricamento delle opzioni fallisce, alla riapertura riprova", async () => {
    vi.mocked(paletteOptions)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ ok: false, error: "x" } as Awaited<ReturnType<typeof paletteOptions>>);
    render(<CommandPalette {...perms} />);

    await act(async () => togglePalette());
    await act(async () => togglePalette());
    await act(async () => togglePalette());

    expect(paletteOptions).toHaveBeenCalledTimes(2);
  });

  it("una ricerca fallita non blocca le successive", async () => {
    vi.useFakeTimers();
    vi.mocked(paletteOptions).mockResolvedValue({ ok: false, error: "x" } as Awaited<
      ReturnType<typeof paletteOptions>
    >);
    vi.mocked(paletteSearch)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ ok: false } as Awaited<ReturnType<typeof paletteSearch>>);
    render(<CommandPalette {...perms} />);
    await act(async () => togglePalette());
    const input = screen.getByPlaceholderText("Cerca o digita un comando (es. /task)…");

    fireEvent.change(input, { target: { value: "rossi" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    fireEvent.change(input, { target: { value: "bianchi" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(paletteSearch).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
