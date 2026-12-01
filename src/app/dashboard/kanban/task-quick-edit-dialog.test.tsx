// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { ReadOnlyProvider, READ_ONLY_REASON } from "@/components/read-only/read-only-context";
import { TaskQuickEditDialog, type QuickEditTask } from "./task-quick-edit-dialog";
import type { TimeEntryView } from "@/app/dashboard/_components/task-time-tracking";

vi.mock("../progetti/actions", () => ({
  createProjectInlineAction: vi.fn(),
}));
vi.mock("./actions", () => ({
  archiveTaskKanbanAction: vi.fn(),
  archiveTaskManuallyAction: vi.fn(),
  restoreTaskAction: vi.fn(),
  unarchiveTaskAction: vi.fn(),
  updateTaskKanbanAction: vi.fn(),
}));
// Editor collaborativo, commenti e subtask: pesanti e fuori scope — mock.
vi.mock("@/components/editor/rich-field", () => ({
  // Espone onFallbackChange come farebbe l'editor di fallback reale (WS giù):
  // il bottone simula una digitazione nel FallbackEditor.
  RichField: (props: { onFallbackChange?: (html: string) => void }) => (
    <div data-testid="rich-field">
      <button
        type="button"
        onClick={() => props.onFallbackChange?.("<p>testo offline</p>")}
      >
        simula-fallback
      </button>
    </div>
  ),
}));
vi.mock("@/app/dashboard/_components/comments-section", () => ({
  CommentsSection: () => null,
}));
vi.mock("@/app/dashboard/_components/subtasks-panel", () => ({
  SubtasksPanel: () => null,
}));
vi.mock("@/app/dashboard/_components/task-notes-panel", () => ({
  TaskNotesPanel: () => null,
}));
// AttachmentSection importa attachment-actions.ts ("use server", requireUser
// → @/lib/auth → next-auth): stessa ragione del mock di "../task/[id]/actions"
// sotto — non mockato, l'import reale rompe la collection su Node 22.
vi.mock("@/app/dashboard/_components/attachment-section", () => ({
  AttachmentSection: () => null,
}));
const { addTimeEntryMock } = vi.hoisted(() => ({
  addTimeEntryMock: vi.fn(
    async (
      _prev: { error?: string; success?: string },
      formData: FormData,
    ): Promise<{ error?: string; success?: string }> => {
      void formData;
      return { success: "Tempo registrato" };
    },
  ),
}));
// Idem: le action allegati/tempo importano @/lib/auth (next-auth).
vi.mock("../task/[id]/actions", () => ({
  uploadTaskImageAction: vi.fn(),
  deleteTaskImageAction: vi.fn(),
  addTimeEntryAction: addTimeEntryMock,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

afterEach(() => cleanup());
beforeEach(() => {
  addTimeEntryMock.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

function makeTask(over: Partial<QuickEditTask> = {}): QuickEditTask {
  return {
    id: "t1",
    code: "HUB-12",
    title: "Task di prova",
    description: null,
    status: "todo",
    priority: "medium",
    type: null,
    assignedToId: null,
    startDate: null,
    dueDate: null,
    estimatedHours: null,
    actualHours: 2,
    workspaceId: null,
    clientId: null,
    clientName: null,
    projectId: null,
    columnId: null,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

function renderDialog(task = makeTask(), entries: TimeEntryView[] = []) {
  return render(
    <TaskQuickEditDialog
      task={task}
      columns={[]}
      workspaces={[]}
      users={[]}
      clients={[]}
      projects={[]}
      basePath="/dashboard/kanban"
      currentUserId="u1"
      entries={entries}
    />,
  );
}

describe("TaskQuickEditDialog — tracciamento temporale", () => {
  it("il bottone mostra il totale già registrato e apre il dialog con il totale in evidenza", () => {
    renderDialog(makeTask(), [
      { id: "e1", minutes: 90, note: "Setup", workedAt: new Date("2026-01-05"), userName: "Mario" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "1h 30m" }));
    expect(screen.getAllByText("Tracciamento temporale").length).toBeGreaterThan(0);
    expect(screen.getAllByText("1h 30m").length).toBeGreaterThan(0);
  });

  it("nessuna registrazione: il bottone invita a tracciare il tempo", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: "Nessun tempo tracciato" })).toBeTruthy();
  });

  it("registra una nuova voce di tempo (ore/minuti/data/nota) via addTimeEntryAction", async () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Nessun tempo tracciato" }));
    fireEvent.change(screen.getByLabelText("Ore"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Minuti"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Nota (opz.)"), { target: { value: "Revisione" } });
    fireEvent.click(screen.getByRole("button", { name: "Aggiungi" }));

    await waitFor(() => expect(addTimeEntryMock).toHaveBeenCalled());
    const fd = addTimeEntryMock.mock.calls.at(-1)![1] as FormData;
    expect(fd.get("taskId")).toBe("t1");
    expect(fd.get("hours")).toBe("2");
    expect(fd.get("minutes")).toBe("30");
    expect(fd.get("note")).toBe("Revisione");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Tempo registrato"));
  });

  it("errore nella registrazione: mostra il toast di errore", async () => {
    addTimeEntryMock.mockResolvedValueOnce({ error: "Permesso negato" });
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Nessun tempo tracciato" }));
    fireEvent.click(screen.getByRole("button", { name: "Aggiungi" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Permesso negato"));
  });
});

describe("TaskQuickEditDialog — editor di fallback (WS giù)", () => {
  it("una modifica nel fallback viene inclusa nell'autosave (description nella FormData)", async () => {
    vi.useFakeTimers();
    try {
      const { updateTaskKanbanAction } = await import("./actions");
      vi.mocked(updateTaskKanbanAction).mockResolvedValue({
        success: "Salvato",
      } as Awaited<ReturnType<typeof updateTaskKanbanAction>>);

      renderDialog();
      fireEvent.click(screen.getByRole("button", { name: "simula-fallback" }));
      await vi.advanceTimersByTimeAsync(1100);

      expect(updateTaskKanbanAction).toHaveBeenCalled();
      const fd = vi.mocked(updateTaskKanbanAction).mock.calls.at(-1)![1] as FormData;
      expect(fd.get("description")).toBe("<p>testo offline</p>");
    } finally {
      vi.useRealTimers();
    }
  });

  it("senza modifiche nel fallback l'autosave NON invia description (resta gestita dal collab)", async () => {
    vi.useFakeTimers();
    try {
      const { updateTaskKanbanAction } = await import("./actions");
      vi.mocked(updateTaskKanbanAction).mockResolvedValue({
        success: "Salvato",
      } as Awaited<ReturnType<typeof updateTaskKanbanAction>>);

      renderDialog();
      fireEvent.change(screen.getByLabelText("Titolo"), {
        target: { value: "Titolo nuovo" },
      });
      await vi.advanceTimersByTimeAsync(1100);

      expect(updateTaskKanbanAction).toHaveBeenCalled();
      const fd = vi.mocked(updateTaskKanbanAction).mock.calls.at(-1)![1] as FormData;
      expect(fd.get("description")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("TaskQuickEditDialog — cosa si salva subito e cosa aspetta", () => {
  async function withMockedSave(fn: () => Promise<void>) {
    const { updateTaskKanbanAction } = await import("./actions");
    vi.mocked(updateTaskKanbanAction).mockClear();
    vi.mocked(updateTaskKanbanAction).mockResolvedValue({
      success: "Salvato",
    } as Awaited<ReturnType<typeof updateTaskKanbanAction>>);
    await fn();
  }

  it("una data scelta è salvata subito, senza aspettare il debounce", async () => {
    // Una data si sceglie, non si scrive: aspettare un secondo significa solo
    // rischiare di perderla chiudendo il modal.
    await withMockedSave(async () => {
      const { updateTaskKanbanAction } = await import("./actions");
      renderDialog();
      fireEvent.change(screen.getByLabelText("Scadenza"), {
        target: { value: "2027-03-15" },
      });
      await waitFor(() => expect(updateTaskKanbanAction).toHaveBeenCalled());
      const fd = vi.mocked(updateTaskKanbanAction).mock.calls.at(-1)![1] as FormData;
      expect(fd.get("dueDate")).toBe("2027-03-15");
    });
  });

  it("il titolo invece aspetta la pausa di digitazione", async () => {
    vi.useFakeTimers();
    try {
      await withMockedSave(async () => {
        const { updateTaskKanbanAction } = await import("./actions");
        renderDialog();
        fireEvent.change(screen.getByLabelText("Titolo"), {
          target: { value: "Nuovo titolo" },
        });
        await vi.advanceTimersByTimeAsync(300);
        expect(updateTaskKanbanAction).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(900);
        expect(updateTaskKanbanAction).toHaveBeenCalledOnce();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("le ore stimate si scrivono: un valore a più cifre non genera una richiesta per tasto", async () => {
    vi.useFakeTimers();
    try {
      await withMockedSave(async () => {
        const { updateTaskKanbanAction } = await import("./actions");
        renderDialog();
        const campo = screen.getByLabelText("Ore stimate");
        for (const v of ["1", "1.", "1.2", "1.25"]) {
          fireEvent.change(campo, { target: { value: v } });
          await vi.advanceTimersByTimeAsync(100);
        }
        expect(updateTaskKanbanAction).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1100);
        expect(updateTaskKanbanAction).toHaveBeenCalledOnce();
        const fd = vi.mocked(updateTaskKanbanAction).mock.calls.at(-1)![1] as FormData;
        expect(fd.get("estimatedHours")).toBe("1.25");
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cambiare una data mentre si scrive il titolo salva entrambi in un colpo solo", async () => {
    await withMockedSave(async () => {
      const { updateTaskKanbanAction } = await import("./actions");
      renderDialog();
      fireEvent.change(screen.getByLabelText("Titolo"), {
        target: { value: "Titolo a metà" },
      });
      fireEvent.change(screen.getByLabelText("Data inizio"), {
        target: { value: "2027-01-02" },
      });

      await waitFor(() => expect(updateTaskKanbanAction).toHaveBeenCalledOnce());
      const fd = vi.mocked(updateTaskKanbanAction).mock.calls.at(-1)![1] as FormData;
      expect(fd.get("startDate")).toBe("2027-01-02");
      expect(fd.get("title")).toBe("Titolo a metà");
    });
  });
});

describe("TaskQuickEditDialog - sessione di sola lettura", () => {
  function renderReadOnly(readOnly: boolean) {
    return render(
      <ReadOnlyProvider readOnly={readOnly}>
        <TaskQuickEditDialog
          task={makeTask()}
          columns={[]}
          workspaces={[]}
          users={[]}
          clients={[]}
          projects={[]}
          basePath="/dashboard/kanban"
          currentUserId="u1"
          entries={[]}
        />
      </ReadOnlyProvider>,
    );
  }

  it("titolo in sola lettura, campi della colonna destra disattivati e ragione visibile", () => {
    renderReadOnly(true);
    expect((screen.getByLabelText("Titolo") as HTMLTextAreaElement).readOnly).toBe(true);
    expect((screen.getByLabelText("Scadenza") as HTMLInputElement).matches(":disabled")).toBe(true);
    expect(screen.getByRole("note").textContent).toBe(READ_ONLY_REASON);
  });

  it("senza sola lettura tutto resta modificabile", () => {
    renderReadOnly(false);
    expect((screen.getByLabelText("Titolo") as HTMLTextAreaElement).readOnly).toBe(false);
    expect((screen.getByLabelText("Scadenza") as HTMLInputElement).matches(":disabled")).toBe(false);
    expect(screen.queryByRole("note")).toBeNull();
  });
});
