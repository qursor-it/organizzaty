// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("./actions", () => ({ createActivityAction: vi.fn(async () => ({ ok: true })) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { createActivityAction } from "./actions";
import { QuickAdd } from "./quick-add";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const type = (text: string) => {
  const input = screen.getByLabelText("Nuova attività");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
  return input as HTMLInputElement;
};

describe("QuickAdd", () => {
  it("Invio crea l'attività con i campi riconosciuti e svuota il campo", async () => {
    render(<QuickAdd todayKey="2026-11-06" defaultDay="2026-11-06" />);
    const input = type("Chiama Rossi per HUB-12 domani alle 15 p1");

    await waitFor(() => expect(input.value).toBe(""));
    expect(createActivityAction).toHaveBeenCalledWith({
      title: "Chiama Rossi per HUB-12",
      dueDate: "2026-11-07",
      dueTime: "15:00",
      priority: "urgent",
      taskRef: "HUB-12",
      recurrence: null,
    });
  });

  it("senza data nel testo e senza giorno di default (Posta in arrivo) crea senza data", async () => {
    render(<QuickAdd todayKey="2026-11-06" defaultDay={null} />);
    type("Idee per il sito");
    await waitFor(() => expect(createActivityAction).toHaveBeenCalled());
    expect(createActivityAction).toHaveBeenCalledWith(expect.objectContaining({ dueDate: null, dueTime: null, priority: "low" }));
  });

  it("la × sul chip della data toglie data e ora dal testo", () => {
    render(<QuickAdd todayKey="2026-11-06" defaultDay={null} />);
    const input = screen.getByLabelText("Nuova attività") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Call domani alle 15 p2" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Togli" })[0]);
    expect(input.value).toBe("Call p2");
  });
});
