// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TaskNotesPanel } from "./task-notes-panel";
import type { TaskNoteSearchResult } from "./task-notes-actions";

// Stub jsdom per Radix Popover (ResizeObserver): i risultati del picker vivono lì.
beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const { searchMock, attachMock } = vi.hoisted(() => ({
  searchMock: vi.fn<(q: string) => Promise<TaskNoteSearchResult[]>>(async () => []),
  attachMock: vi.fn(async () => ({ ok: true as const })),
}));
vi.mock("./task-notes-actions", () => ({
  searchNotesForTaskAction: searchMock,
  attachNoteToTaskAction: attachMock,
  unlinkNoteFromTaskAction: vi.fn(async () => ({ ok: true as const })),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

afterEach(() => cleanup());

describe("TaskNotesPanel — picker note", () => {
  // Il risultato deve essere riconoscibile prima del click: due note "Brief" di
  // clienti diversi si distinguono solo dalla riga cliente/progetto.
  it("i risultati mostrano cliente e progetto e il click collega la nota scelta", async () => {
    searchMock.mockResolvedValueOnce([
      {
        id: "n1",
        title: "Brief",
        type: "TEXT",
        content: "",
        clientName: "ACME",
        projectName: "Sito ACME",
      },
    ]);
    render(<TaskNotesPanel taskId="t1" notes={[]} />);

    fireEvent.change(
      screen.getByLabelText("Cerca nota per nome, cliente o progetto"),
      { target: { value: "acme" } },
    );

    // La ricerca è in debounce (300ms): findBy* attende il risultato.
    const hit = await screen.findByRole("button", {
      name: /Brief.*ACME · Sito ACME/,
    });
    fireEvent.click(hit);

    await waitFor(() => expect(attachMock).toHaveBeenCalledWith("n1", "t1"));
  });
});

describe("TaskNotesPanel — etichetta delle note senza titolo", () => {
  it("canvas e foglio mostrano il tipo, non il JSON del contenuto", () => {
    render(
      <TaskNotesPanel
        taskId="t1"
        notes={[
          { id: "s1", title: null, type: "SHEET", content: '{"rows":["r1"],"cols":["a"],"cells":{}}' },
          { id: "c1", title: null, type: "CANVAS", content: "[]" },
          { id: "t1", title: null, type: "TEXT", content: "<p>Appunti veloci</p>" },
        ]}
      />,
    );

    expect(screen.getAllByText(/^(Foglio senza titolo|Canvas senza titolo|Appunti veloci)$/)).toHaveLength(3);
    expect(screen.queryByText(/"rows"/)).toBeNull();
  });
});
