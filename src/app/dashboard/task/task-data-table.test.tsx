// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TaskDataTable } from "./task-data-table";
import type { TaskRowData } from "../_components/task-list-row";

const updateMock = vi.fn(async (): Promise<{ ok: boolean; error?: string }> => ({ ok: true }));
const deleteMock = vi.fn(async (): Promise<{ ok: boolean; error?: string }> => ({ ok: true }));
vi.mock("./actions", () => ({
  updateTaskInlineAction: (...args: unknown[]) => updateMock(...(args as [])),
  deleteTaskAction: (...args: unknown[]) => deleteMock(...(args as [])),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/dashboard/task",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => cleanup());
beforeEach(() => {
  updateMock.mockClear();
  deleteMock.mockClear();
  pushMock.mockClear();
});

function makeTask(over: Partial<TaskRowData> = {}): TaskRowData {
  return {
    id: "t1",
    code: "HUB-12",
    title: "Rifare la pagina profilo",
    status: "todo",
    priority: "medium",
    isPrivate: false,
    assignedToId: null,
    assigneeName: null,
    clientName: null,
    projectName: null,
    ...over,
  };
}

function renderTable(tasks: TaskRowData[], canDelete = false) {
  return render(
    <TaskDataTable
      initialTasks={tasks}
      users={[]}
      basePath="/dashboard/task"
      searchParams={{}}
      page={1}
      pageSize={20}
      total={tasks.length}
      search=""
      status=""
      priority=""
      statusOptions={[]}
      priorityOptions={[]}
      canDelete={canDelete}
    />,
  );
}

// Radix apre il DropdownMenuTrigger su `pointerdown`, mai su `click`.
function openRowMenu(title: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: `Azioni: ${title}` }), {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
}

describe("TaskDataTable", () => {
  it("Elimina dal menu riga: dopo la conferma chiama la action con l'id", async () => {
    renderTable([makeTask()], true);
    openRowMenu("Rifare la pagina profilo");
    fireEvent.click(await screen.findByRole("menuitem", { name: /Elimina/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Elimina" }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith("t1"));
  });

  it("senza permesso il menu riga non offre Elimina", async () => {
    renderTable([makeTask()]);
    openRowMenu("Rifare la pagina profilo");
    await screen.findByRole("menuitem", { name: "Visualizza ticket" });
    expect(screen.queryByRole("menuitem", { name: /Elimina/ })).toBeNull();
  });

  it("cambio stato: optimistic update + chiamata action", async () => {
    renderTable([makeTask()]);
    fireEvent.click(screen.getByRole("button", { name: /Cambia stato/ }));
    fireEvent.click(screen.getByRole("button", { name: "In corso" }));

    // Optimistic: il chip mostra subito il nuovo stato.
    expect(screen.getByRole("button", { name: "Cambia stato: In corso" })).toBeTruthy();
    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith("t1", expect.objectContaining({ status: "in_progress" })),
    );
  });

  it("rollback su errore della action", async () => {
    updateMock.mockResolvedValueOnce({ ok: false, error: "Permesso negato" });
    renderTable([makeTask()]);
    fireEvent.click(screen.getByRole("button", { name: /Cambia stato/ }));
    fireEvent.click(screen.getByRole("button", { name: "In corso" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cambia stato: Da fare" })).toBeTruthy(),
    );
  });

  it("nessuna azione elimina nelle righe (vive solo nel dettaglio task)", () => {
    renderTable([makeTask()]);
    expect(screen.queryByRole("button", { name: /Elimina/ })).toBeNull();
  });

  it("il titolo linka al dettaglio del task", () => {
    renderTable([makeTask()]);
    const link = screen.getByRole("link", { name: /Rifare la pagina profilo/ });
    expect(link.getAttribute("href")).toBe("/dashboard/task/HUB-12");
  });

  it("menu azioni riga: 'Visualizza ticket' naviga al dettaglio", async () => {
    renderTable([makeTask()]);
    const trigger = screen.getByRole("button", { name: /Azioni:/ });
    fireEvent.pointerDown(trigger, { button: 0, pointerId: 1, pointerType: "mouse" });
    fireEvent.click(trigger);
    const item = await screen.findByRole("menuitem", { name: "Visualizza ticket" });
    fireEvent.click(item);
    expect(pushMock).toHaveBeenCalledWith("/dashboard/task/HUB-12");
  });

  it("selezione riga: aggiorna il contatore e la checkbox 'seleziona tutti'", () => {
    renderTable([makeTask({ id: "t1", title: "Uno" }), makeTask({ id: "t2", title: "Due", code: "HUB-13" })]);
    expect(screen.getByText("0 di 2 righe selezionate.")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Seleziona Uno" }));
    expect(screen.getByText("1 di 2 righe selezionate.")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Seleziona Due" }));
    expect(screen.getByText("2 di 2 righe selezionate.")).toBeTruthy();
    expect(
      screen.getByRole("checkbox", { name: "Seleziona tutti i task" }).getAttribute("data-state"),
    ).toBe("checked");
  });
});
