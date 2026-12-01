// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { KanbanBoard, type KanbanTask } from "./kanban-board";
import { ReadOnlyProvider, READ_ONLY_REASON } from "@/components/read-only/read-only-context";
import { formatRome } from "@/lib/datetime";
import { TONE_CLASS } from "@/lib/status-badge";
import type { KanbanColumnData } from "@/modules/kanban-columns/kanban-column.types";

// Le server action toccano DB/auth: mock per evitarne l'import a runtime.
vi.mock("../progetti/actions", () => ({
  createProjectInlineAction: vi.fn(),
}));
vi.mock("./actions", () => ({
  reorderTasksAction: vi.fn(),
  moveTaskWorkspaceAction: vi.fn(),
  createBoardTaskAction: vi.fn(),
  updateTaskKanbanAction: vi.fn(),
  assignTaskAction: vi.fn(),
}));
vi.mock("./column-actions", () => ({
  createColumnAction: vi.fn(),
  renameColumnAction: vi.fn(),
  reorderColumnsAction: vi.fn(),
  deleteColumnAction: vi.fn(),
  restoreColumnAction: vi.fn(),
  setColumnCompletionAction: vi.fn(),
}));
vi.mock("./workspace-actions", () => ({
  createWorkspaceAction: vi.fn(),
  updateWorkspaceAction: vi.fn(),
  deleteWorkspaceAction: vi.fn(),
}));
// Importata dal quick-edit dialog: senza mock trascina dentro next-auth.
vi.mock("@/app/dashboard/_components/comments-actions", () => ({
  addCommentAction: vi.fn(),
  deleteCommentAction: vi.fn(),
}));
// Idem: subtasks-actions importa @/lib/auth (next-auth).
vi.mock("@/app/dashboard/_components/subtasks-actions", () => ({
  addSubtaskAction: vi.fn(),
  toggleSubtaskAction: vi.fn(),
  renameSubtaskAction: vi.fn(),
  deleteSubtaskAction: vi.fn(),
  reorderSubtasksAction: vi.fn(),
}));
// Idem: task-notes-actions importa @/lib/auth (next-auth).
vi.mock("@/app/dashboard/_components/task-notes-actions", () => ({
  searchNotesForTaskAction: vi.fn(),
  attachNoteToTaskAction: vi.fn(),
  unlinkNoteFromTaskAction: vi.fn(),
}));
// Idem: le action allegati/tempo (riusate dal quick-edit dialog) importano @/lib/auth.
vi.mock("../task/[id]/actions", () => ({
  uploadTaskImageAction: vi.fn(),
  deleteTaskImageAction: vi.fn(),
  addTimeEntryAction: vi.fn(),
}));
// Idem: attachment-actions (AttachmentSection nel quick-edit dialog) importa @/lib/auth.
vi.mock("@/app/dashboard/_components/attachment-actions", () => ({
  uploadAttachmentAction: vi.fn(),
  deleteAttachmentAction: vi.fn(),
}));
const { routerReplace, routerRefresh } = vi.hoisted(() => ({
  routerReplace: vi.fn(),
  routerRefresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: routerReplace, refresh: routerRefresh }),
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

afterEach(() => {
  cleanup();
  routerReplace.mockClear();
  routerRefresh.mockClear();
});

function makeTask(over: Partial<KanbanTask> = {}): KanbanTask {
  return {
    id: "t1",
    code: null,
    title: "Task",
    status: "todo",
    priority: "medium",
    type: null,
    clientId: null,
    clientName: null,
    projectId: null,
    projectName: null,
    assignedToId: null,
    assigneeName: null,
    dueDate: null,
    statusChangedAt: new Date().toISOString(),
    isPrivate: false,
    workspaceId: "a",
    columnId: "c1",
    sortOrder: 0,
    subtasksDone: 0,
    subtasksTotal: 0,
    ...over,
  };
}

const COLUMNS: KanbanColumnData[] = [
  {
    id: "c1",
    workspaceId: "a",
    name: "Da fare",
    sortOrder: 0,
    status: "todo",
    isCompletion: false,
  },
];

describe("KanbanBoard – cambio workspace", () => {
  it("ri-sincronizza i task quando cambia initialTasks (cambio workspace)", () => {
    const wsA = [makeTask({ id: "alpha", title: "Alpha", workspaceId: "a" })];
    const wsB = [makeTask({ id: "beta", title: "Beta", workspaceId: "b" })];

    const { rerender } = render(
      <KanbanBoard
        initialTasks={wsA}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );

    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.queryByText("Beta")).toBeNull();

    // Cambio workspace: stessa istanza del componente, nuovi initialTasks.
    rerender(
      <KanbanBoard
        initialTasks={wsB}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="b"
      />,
    );

    // Senza il useEffect di sync, qui vedremmo ancora "Alpha" (bug).
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.queryByText("Alpha")).toBeNull();
  });
});

describe("KanbanBoard – filtro progetto da URL (?project=)", () => {
  const TASK_A = makeTask({
    id: "pa",
    title: "Task progetto A",
    projectId: "proj-a",
    projectName: "Sito web",
  });
  const TASK_B = makeTask({
    id: "pb",
    title: "Task altro progetto",
    projectId: "proj-b",
    projectName: "App mobile",
  });

  afterEach(() => {
    // Il chip legge window.location.search: non deve trapelare tra i test.
    window.history.replaceState(null, "", "/");
  });

  it("con initialProjectId mostra solo i task di quel progetto", () => {
    render(
      <KanbanBoard
        initialTasks={[TASK_A, TASK_B]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
        initialProjectId="proj-a"
      />,
    );

    expect(screen.getByText("Task progetto A")).toBeTruthy();
    expect(screen.queryByText("Task altro progetto")).toBeNull();
  });

  it("il pulsante di rimozione del chip fa ricomparire tutti i task e toglie ?project= dall'URL", () => {
    window.history.pushState(null, "", "/dashboard/kanban?workspace=a&project=proj-a");

    render(
      <KanbanBoard
        initialTasks={[TASK_A, TASK_B]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
        initialProjectId="proj-a"
      />,
    );

    expect(screen.queryByText("Task altro progetto")).toBeNull();

    fireEvent.click(screen.getByLabelText("Rimuovi filtro progetto"));

    expect(screen.getByText("Task altro progetto")).toBeTruthy();
    expect(routerReplace).toHaveBeenCalledWith("/dashboard/kanban?workspace=a");
  });

  it("aprire un task da una board filtrata mantiene ?project= nell'URL", () => {
    // Non è il router.replace del chip: apertura/chiusura task passano da
    // window.history diretta (vedi taskHref/boardHref) — senza il filtro
    // riportato lì, chiudere il task perderebbe ?project= dall'URL.
    const pushState = vi.fn();
    vi.stubGlobal("history", { ...window.history, pushState, replaceState: vi.fn() });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));

    const { container } = render(
      <KanbanBoard
        initialTasks={[TASK_A]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
        initialProjectId="proj-a"
      />,
    );

    fireEvent.keyDown(container.querySelector('[data-task-id="pa"]')!, { key: "Enter" });

    expect(pushState).toHaveBeenCalledWith(
      null,
      "",
      "/dashboard/kanban?workspace=a&project=proj-a&task=pa",
    );
    vi.unstubAllGlobals();
  });
});

describe("KanbanBoard – filtro per progetto dal menu Filtro", () => {
  it("spuntando un progetto restano solo i suoi task, e la lista segue i clienti scelti", () => {
    render(
      <KanbanBoard
        initialTasks={[
          makeTask({ id: "pa", title: "Task sito", clientId: "c-a", projectId: "proj-a" }),
          makeTask({ id: "pb", title: "Task app", clientId: "c-b", projectId: "proj-b" }),
        ]}
        columns={COLUMNS}
        clients={[
          { id: "c-a", name: "Acme" },
          { id: "c-b", name: "Beta" },
        ]}
        projects={[
          { id: "proj-a", name: "Sito web", clientId: "c-a" },
          { id: "proj-b", name: "App mobile", clientId: "c-b" },
        ]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );

    fireEvent.keyDown(screen.getByRole("button", { name: /Filtro/ }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Progetti" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Sito web" }));

    expect(screen.getByText("Task sito")).toBeTruthy();
    expect(screen.queryByText("Task app")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Clienti/ }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Beta" }));
    fireEvent.click(screen.getByRole("button", { name: /Progetti/ }));

    // Con il cliente Beta scelto: il suo progetto, più quello già spuntato.
    expect(screen.getByRole("menuitemcheckbox", { name: "App mobile" })).toBeTruthy();
    expect(screen.getByRole("menuitemcheckbox", { name: "Sito web" })).toBeTruthy();
  });

  it("con un cliente scelto non elenca i progetti degli altri clienti", () => {
    render(
      <KanbanBoard
        initialTasks={[]}
        columns={COLUMNS}
        clients={[
          { id: "c-a", name: "Acme" },
          { id: "c-b", name: "Beta" },
        ]}
        projects={[
          { id: "proj-a", name: "Sito web", clientId: "c-a" },
          { id: "proj-b", name: "App mobile", clientId: "c-b" },
        ]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );

    fireEvent.keyDown(screen.getByRole("button", { name: /Filtro/ }), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Beta" }));
    fireEvent.click(screen.getByRole("button", { name: /Progetti/ }));

    expect(screen.getByRole("menuitemcheckbox", { name: "App mobile" })).toBeTruthy();
    expect(screen.queryByRole("menuitemcheckbox", { name: "Sito web" })).toBeNull();
  });
});

describe("KanbanBoard – priorità sulla card", () => {
  function board(priority: string) {
    return render(
      <KanbanBoard
        initialTasks={[makeTask({ title: "Sistemare la home", priority })]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );
  }

  it("mostra il simbolo, non la parola: sulla card lo spazio è del titolo", () => {
    board("urgent");

    expect(screen.queryByText("Urgente")).toBeNull();
    expect(screen.getByLabelText("Priorità: Urgente")).toBeTruthy();
  });

  it("il testo resta leggibile a chi usa uno screen reader o passa col mouse", () => {
    board("low");

    const glifo = screen.getByLabelText("Priorità: Bassa");
    expect(glifo.getAttribute("title")).toBe("Priorità: Bassa");
  });

  it("ogni priorità ha il proprio simbolo, non lo stesso ripetuto", () => {
    const glifi = new Set<string>();
    for (const p of ["low", "medium", "high", "urgent"]) {
      const { unmount } = board(p);
      const svg = screen.getByLabelText(new RegExp("^Priorità: ")).querySelector("svg");
      glifi.add(svg?.getAttribute("class") ?? "");
      unmount();
    }
    // Le classi lucide portano il nome dell'icona (es. "lucide-chevrons-up").
    expect(glifi.size).toBe(4);
  });

  it("una priorità sconosciuta non fa sparire la card", () => {
    board("inventata");
    expect(screen.getByText("Sistemare la home")).toBeTruthy();
  });
});

describe("KanbanBoard – modal modifica rapida", () => {
  it("apre il modal quando selectedTask è valorizzato, con link alla pagina", () => {
    render(
      <KanbanBoard
        initialTasks={[]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
        selectedTask={{
          id: "t9",
          code: null,
          title: "Task da modificare",
          description: null,
          status: "todo",
          priority: "medium",
          type: null,
          assignedToId: null,
          startDate: null,
          dueDate: null,
          estimatedHours: null,
          actualHours: 0,
          workspaceId: "a",
          clientId: null,
          clientName: null,
          projectId: null,
          columnId: null,
          archivedAt: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        }}
      />,
    );

    expect(screen.getByText("Modifica task")).toBeTruthy();
    const link = screen.getByText("Apri").closest("a");
    expect(link?.getAttribute("href")).toBe("/dashboard/task/t9");
    // Il titolo del task è precompilato nel form.
    expect(
      (screen.getByLabelText("Titolo") as HTMLInputElement).value,
    ).toBe("Task da modificare");
  });

  it("non apre il modal quando selectedTask è null", () => {
    render(
      <KanbanBoard
        initialTasks={[]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
        selectedTask={null}
      />,
    );
    expect(screen.queryByText("Modifica task")).toBeNull();
  });
});

describe("KanbanBoard – drag colonne", () => {
  it("il grip di riordino sopprime la selezione del testo (select-none)", () => {
    // Bug: il mousedown sul grip ancorava una selezione nativa che si
    // estendeva su tutta la board durante il trascinamento della colonna.
    render(
      <KanbanBoard
        initialTasks={[]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
        canManageColumns
      />,
    );
    const grips = screen.getAllByTitle("Trascina per riordinare");
    expect(grips.length).toBeGreaterThan(0);
    for (const grip of grips) {
      expect(grip.className).toContain("select-none");
    }
  });
});

describe("KanbanBoard – ricerca testuale", () => {
  it.each([
    {
      caso: "filtra i task per titolo, nascondendo quelli non corrispondenti",
      query: "rossi",
      tasks: [
        makeTask({ id: "t1", title: "Fattura cliente Rossi" }),
        makeTask({ id: "t2", title: "Chiamata fornitore" }),
      ],
      corrispondente: "Fattura cliente Rossi",
      escluso: "Chiamata fornitore",
    },
    {
      caso: "filtra anche per codice task",
      query: "hub-2",
      tasks: [
        makeTask({ id: "t1", title: "Alpha", code: "HUB-1" }),
        makeTask({ id: "t2", title: "Beta", code: "HUB-2" }),
      ],
      corrispondente: "Beta",
      escluso: "Alpha",
    },
  ])("$caso", ({ query, tasks, corrispondente, escluso }) => {
    render(
      <KanbanBoard
        initialTasks={tasks}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );

    // Prima del filtro sono visibili entrambi i task.
    expect(screen.getByText(corrispondente)).toBeTruthy();
    expect(screen.getByText(escluso)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Cerca task"), {
      target: { value: query },
    });

    expect(screen.getByText(corrispondente)).toBeTruthy();
    expect(screen.queryByText(escluso)).toBeNull();
  });
});

describe("KanbanBoard — il modal non serve dati vecchi", () => {
  /** Risposta della rotta quick-edit, con il numero di subtask che si vuole. */
  function payload(taskId: string, subtasks: number) {
    return {
      data: {
        task: { ...makeTask({ id: taskId }), createdAt: "", updatedAt: "" },
        comments: [],
        subtasks: Array.from({ length: subtasks }, (_, i) => ({
          id: `s${i}`,
          title: `Subtask ${i}`,
          done: false,
        })),
        notes: [],
        images: [],
        entries: [],
      },
    };
  }

  function board(task: KanbanTask) {
    return render(
      <KanbanBoard
        initialTasks={[task]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );
  }

  it("riaprendo un task il payload viene richiesto di nuovo, non ripescato dalla cache", async () => {
    // Il caso segnalato: si modificano i subtask, si chiude, si riapre — e il
    // modal mostrava com'era prima, perché la cache serviva la copia vecchia.
    let subtaskCorrenti = 1;
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => payload("t1", subtaskCorrenti),
    }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("history", { ...window.history, pushState: vi.fn(), replaceState: vi.fn() });

    const { container } = board(makeTask({ id: "t1", title: "Task" }));
    const card = () => container.querySelector('[data-task-id="t1"]')!;

    // La card è role="button": Invio la apre (il click passa dai pointer event).
    fireEvent.keyDown(card(), { key: "Enter" });
    await screen.findByText("Subtask 0");
    const primaChiamata = fetchMock.mock.calls.length;

    // Fuori dal modal qualcosa è cambiato (un subtask aggiunto).
    subtaskCorrenti = 2;

    fireEvent.click(screen.getByRole("button", { name: "Chiudi" }));
    fireEvent.keyDown(card(), { key: "Enter" });
    await screen.findByText("Subtask 1");

    expect(fetchMock.mock.calls.length).toBeGreaterThan(primaChiamata);
    vi.unstubAllGlobals();
  });
});

describe("KanbanBoard – scadenza in ritardo", () => {
  const COL_FATTO: KanbanColumnData = {
    id: "c2",
    workspaceId: "a",
    name: "Fatto",
    sortOrder: 1,
    status: "done",
    isCompletion: true,
  };

  /** Dieci giorni fa: nessun caso limite sul confine di giornata (quelli stanno
   * nei test di isTaskOverdue, che non hanno bisogno di renderizzare la board). */
  const SCADUTA = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
  const ETICHETTA = formatRome(SCADUTA, { day: "2-digit", month: "short" });

  function board(over: Partial<KanbanTask>) {
    render(
      <KanbanBoard
        initialTasks={[makeTask({ dueDate: SCADUTA.toISOString(), ...over })]}
        columns={[...COLUMNS, COL_FATTO]}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );
  }

  it("segna in rosso la scadenza di un task aperto", () => {
    board({});

    expect(screen.getByText(ETICHETTA).className).toContain(TONE_CLASS.danger);
  });

  it("non la segna per un task nella colonna di completamento", () => {
    // Stessa scadenza del test precedente: cambia solo dove sta il task.
    board({ status: "done", columnId: "c2" });

    expect(screen.getByText(ETICHETTA).className).not.toContain(TONE_CLASS.danger);
  });
});

describe("KanbanBoard – nuovo task dalla colonna", () => {
  function board() {
    render(
      <KanbanBoard
        initialTasks={[]}
        columns={COLUMNS}
        clients={[]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );
    return screen.getByLabelText("Nuovo task in Da fare");
  }

  it("Invio crea il task invece di andare a capo", async () => {
    const { createBoardTaskAction } = await import("./actions");
    vi.mocked(createBoardTaskAction).mockResolvedValue({
      ok: false,
      error: "x",
    } as never);
    const field = board();

    fireEvent.change(field, { target: { value: "Titolo lungo" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(createBoardTaskAction).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Titolo lungo", columnId: "c1" }),
    );
  });

  it("un titolo incollato su più righe resta su una riga", () => {
    const field = board() as HTMLTextAreaElement;

    fireEvent.change(field, { target: { value: "Prima riga\n\nseconda riga" } });

    expect(field.value).toBe("Prima riga seconda riga");
  });
});

describe("KanbanBoard - sessione di sola lettura", () => {
  function renderBoard(readOnly: boolean) {
    return render(
      <ReadOnlyProvider readOnly={readOnly}>
        <KanbanBoard
          initialTasks={[makeTask({ id: "ro1", title: "Da leggere" })]}
          columns={COLUMNS}
          clients={[]}
          currentUserId="u1"
          basePath="/dashboard/kanban"
          workspaceId="a"
          canManageColumns
        />
      </ReadOnlyProvider>,
    );
  }

  it("aggiunta rapida, assegnazione e gestione colonne sono spente con la ragione", () => {
    renderBoard(true);
    expect(screen.getByText("Da leggere")).toBeTruthy();
    expect((screen.getByLabelText("Nuovo task in Da fare") as HTMLTextAreaElement).matches(":disabled")).toBe(true);
    const assign = screen.getByRole("button", { name: "Assegna task" }) as HTMLButtonElement;
    expect(assign.disabled).toBe(true);
    expect(assign.title).toBe(READ_ONLY_REASON);
    expect(screen.queryByLabelText("Trascina per riordinare la colonna")).toBeNull();
    expect(screen.queryByRole("button", { name: "Gestisci colonna" })).toBeNull();
  });

  it("senza sola lettura restano attivi", () => {
    renderBoard(false);
    expect((screen.getByLabelText("Nuovo task in Da fare") as HTMLTextAreaElement).matches(":disabled")).toBe(false);
    expect((screen.getByRole("button", { name: "Assegna task" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByLabelText("Trascina per riordinare la colonna")).toBeTruthy();
  });
});

describe("KanbanBoard – nuova colonna", () => {
  afterEach(() => {
    // jsdom non implementa lo scroll: il metodo lo mette il test.
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  });

  // Sotto md lo scroll è agganciato al riquadro «Aggiungi colonna»: senza
  // scorrere, la colonna appena creata resta fuori schermo (BOARD-49).
  it("porta in vista la colonna creata quando il refresh la consegna", async () => {
    const { createColumnAction } = await import("./column-actions");
    vi.mocked(createColumnAction).mockResolvedValue({ ok: true, columnId: "c2" });
    const scrolled: string[] = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset.column ?? "");
    };
    const props = {
      initialTasks: [],
      clients: [],
      currentUserId: "u1",
      basePath: "/dashboard/kanban",
      workspaceId: "a",
      canManageColumns: true,
    };
    const { rerender } = render(<KanbanBoard {...props} columns={COLUMNS} />);

    fireEvent.click(screen.getByRole("button", { name: "Aggiungi colonna" }));
    fireEvent.change(screen.getByLabelText("Nome nuova colonna"), {
      target: { value: "Revisione" },
    });
    fireEvent.submit(screen.getByLabelText("Nome nuova colonna").closest("form")!);
    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalled());
    expect(scrolled).toEqual([]);

    rerender(
      <KanbanBoard
        {...props}
        columns={[
          ...COLUMNS,
          {
            id: "c2",
            workspaceId: "a",
            name: "Revisione",
            sortOrder: 1,
            status: "in_progress",
            isCompletion: false,
          },
        ]}
      />,
    );

    expect(scrolled).toEqual(["c2"]);
  });
});

describe("KanbanBoard – ricerca nel menu Filtro", () => {
  it("digitare nella ricerca non sposta il focus sulle voci (typeahead del menu)", async () => {
    render(
      <KanbanBoard
        initialTasks={[]}
        columns={COLUMNS}
        clients={[{ id: "cl1", name: "Acme" }]}
        currentUserId="u1"
        basePath="/dashboard/kanban"
        workspaceId="a"
      />,
    );

    fireEvent.pointerDown(screen.getByRole("button", { name: /filtro/i }), {
      button: 0,
      ctrlKey: false,
    });
    const input = screen.getByLabelText("Cerca nel filtro");
    input.focus();
    fireEvent.keyDown(input, { key: "a" });
    // Radix sposta il focus in un setTimeout.
    await new Promise((r) => setTimeout(r, 0));

    expect(document.activeElement).toBe(input);
  });
});
