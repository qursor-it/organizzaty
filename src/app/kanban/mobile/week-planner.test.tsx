// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { error: (...args: unknown[]) => toastError(...args), success: vi.fn() },
}));
vi.mock("./actions", () => ({
  createPlannerTaskAction: vi.fn(),
  movePlannerTaskAction: vi.fn(),
  setTaskDueDayAction: vi.fn(),
  toggleTaskDoneAction: vi.fn(),
  updateTaskTitleAction: vi.fn(),
}));

import { createPlannerTaskAction } from "./actions";
import { WeekPlanner } from "./week-planner";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("WeekPlanner — creazione inline", () => {
  it("se la creazione fallisce per un errore di rete il campo resta usabile e il titolo torna", async () => {
    vi.mocked(createPlannerTaskAction)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: false, error: "Titolo non valido" });
    render(
      <WeekPlanner
        weekStart="2026-09-21"
        todayKey="2026-09-23"
        tasks={[]}
        nav={{ prevHref: "/p", nextHref: "/n", todayHref: "/t", label: "21 - 27 settembre" }}
      />,
    );
    const input = screen.getAllByPlaceholderText("Nuovo task…")[0] as HTMLInputElement;

    fireEvent.change(input, { target: { value: "Chiamare Rossi" } });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(input.value).toBe("Chiamare Rossi");
    expect(toastError).toHaveBeenCalledTimes(1);

    // Il secondo invio deve partire davvero: prima restava ignorato fino al refresh.
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(createPlannerTaskAction).toHaveBeenCalledTimes(2);
  });
});

describe("WeekPlanner — apertura task", () => {
  it("ogni riga apre la pagina del task, che poi torna alla stessa settimana", () => {
    render(
      <WeekPlanner
        weekStart="2026-09-21"
        todayKey="2026-09-23"
        tasks={[
          { id: "t1", title: "Chiamare Rossi", status: "todo", isPrivate: true, dueDate: null },
        ]}
        nav={{ prevHref: "/p", nextHref: "/n", todayHref: "/t", label: "21 - 27 settembre" }}
      />,
    );
    expect(screen.getByRole("link", { name: "Apri task" }).getAttribute("href")).toBe(
      "/dashboard/task/t1?from=planner&week=2026-09-21",
    );
  });
});
