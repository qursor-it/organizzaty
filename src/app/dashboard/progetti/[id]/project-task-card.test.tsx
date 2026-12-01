// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./actions", () => ({
  createProjectTaskAction: vi.fn(),
  loadClosedProjectTasksAction: vi.fn(),
  updateProjectTaskAction: vi.fn(),
}));

import { toast } from "sonner";
import { TaskPriority, TaskStatus } from "@/generated/prisma/client";
import type { ProjectTaskItem } from "@/modules/tasks/task.types";
import { loadClosedProjectTasksAction, updateProjectTaskAction } from "./actions";
import { ProjectTaskCard } from "./project-task-card";
import type { ProjectTaskRow } from "./project-task-row";

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

function row(id: string, over: Partial<ProjectTaskRow> = {}): ProjectTaskRow {
  return {
    id,
    code: null,
    title: id,
    status: "todo",
    priority: "medium",
    assignedToId: null,
    isPrivate: false,
    dueDate: null,
    actualHours: 0,
    subtasksDone: 0,
    subtasksTotal: 0,
    ...over,
  };
}

function renderCard(tasks: ProjectTaskRow[], closedCounts = { done: 0, cancelled: 0 }) {
  return render(
    <ProjectTaskCard
      projectId="p1"
      clientId="c1"
      basePath="/dashboard/progetti/p1"
      actorId="me"
      initialOpenTasks={tasks}
      openTotal={tasks.length}
      closedCounts={closedCounts}
      users={[{ id: "me", name: "Io" }]}
      userNames={{}}
      canEdit
      canAdd={false}
      workspaces={[]}
      defaultWorkspaceId={null}
    />,
  );
}

/** Riga come la restituisce il server per i conclusi. */
function closedItem(title: string): ProjectTaskItem {
  return {
    id: title,
    code: "TASK-1",
    title,
    status: TaskStatus.done,
    priority: TaskPriority.medium,
    type: null,
    assignedToId: null,
    isPrivate: false,
    dueDate: null,
    actualHours: 0,
    statusChangedAt: new Date(),
    subtasksDone: 0,
    subtasksTotal: 0,
  };
}

const shown = (title: string) => screen.queryByText(title) !== null;

describe("ProjectTaskCard", () => {
  it("i filtri rapidi restringono i task mostrati", () => {
    renderCard([
      row("Mio", { assignedToId: "me" }),
      row("Scaduto", { dueDate: "2020-01-10T10:00:00Z" }),
      row("Altro"),
    ]);
    expect(["Mio", "Scaduto", "Altro"].every(shown)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Miei" }));
    expect([shown("Mio"), shown("Scaduto"), shown("Altro")]).toEqual([true, false, false]);

    fireEvent.click(screen.getByRole("button", { name: "Scaduti" }));
    expect([shown("Mio"), shown("Scaduto"), shown("Altro")]).toEqual([false, true, false]);
  });

  it("i completati si caricano solo aprendo il loro gruppo, poi a blocchi", async () => {
    vi.mocked(loadClosedProjectTasksAction)
      .mockResolvedValueOnce({
        ok: true,
        userNames: {},
        data: {
          items: [closedItem("Fatto recente")],
          total: 2,
          page: 1,
          pageSize: 1,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        userNames: {},
        data: {
          items: [closedItem("Fatto vecchio")],
          total: 2,
          page: 2,
          pageSize: 1,
        },
      });
    renderCard([row("Aperto")], { done: 2, cancelled: 0 });
    expect(loadClosedProjectTasksAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Fatto/ }));
    await screen.findByText("Fatto recente");
    expect(loadClosedProjectTasksAction).toHaveBeenLastCalledWith("p1", 1);

    fireEvent.click(await screen.findByRole("button", { name: "Mostra altri" }));
    await screen.findByText("Fatto vecchio");
    expect(loadClosedProjectTasksAction).toHaveBeenLastCalledWith("p1", 2);
  });

  // Un errore (es. sessione scaduta) non deve far ripartire il caricamento da
  // solo a ogni render: si riprova solo su richiesta.
  it("se il caricamento dei completati fallisce non riprova da solo, ma su richiesta", async () => {
    vi.mocked(loadClosedProjectTasksAction)
      .mockResolvedValueOnce({ ok: false, error: "Sessione scaduta" })
      .mockResolvedValueOnce({
        ok: true,
        userNames: {},
        data: { items: [closedItem("Fatto recente")], total: 1, page: 1, pageSize: 20 },
      });
    renderCard([row("Aperto")], { done: 1, cancelled: 0 });

    fireEvent.click(screen.getByRole("button", { name: /Fatto/ }));
    const retry = await screen.findByRole("button", { name: "Riprova" });
    await new Promise((r) => setTimeout(r, 50));
    expect(loadClosedProjectTasksAction).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledOnce();

    fireEvent.click(retry);
    await screen.findByText("Fatto recente");
    expect(loadClosedProjectTasksAction).toHaveBeenCalledTimes(2);
  });

  it("una modifica inline rifiutata dal server torna indietro", async () => {
    vi.mocked(updateProjectTaskAction).mockResolvedValue({ ok: false, error: "Non consentito" });
    renderCard([row("Da spostare")]);

    // Il gruppo «Da fare» contiene il task; cambiarne lo stato lo sposta.
    fireEvent.click(screen.getByRole("button", { name: /Cambia stato/ }));
    fireEvent.click(await screen.findByRole("button", { name: "In corso" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Non consentito"));
    expect(screen.getByRole("region", { name: "Da fare" }).textContent).toContain("Da spostare");
  });
});
