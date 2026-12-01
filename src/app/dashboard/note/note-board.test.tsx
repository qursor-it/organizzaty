// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NoteBoard } from "./note-board";
import { reorderNotesAction } from "./actions";
import type { NoteData } from "@/modules/notes/note.types";

// Le server action toccano DB/auth: mock per evitarne l'import a runtime.
vi.mock("./actions", () => ({
  reorderNotesAction: vi.fn(),
  setNotePinnedAction: vi.fn(),
  setNoteColorAction: vi.fn(),
  renameNoteAction: vi.fn(),
  moveNoteToFolderAction: vi.fn(),
  setNoteVisibilityAction: vi.fn(),
  deleteNoteAction: vi.fn(),
}));
// L'albero e il modale di creazione hanno dipendenze pesanti (server action
// delle cartelle, editor) e non sono l'oggetto di questi test: qui bastano due
// segnaposto che dicano SE l'albero è montato, di quale sezione, e con quale
// `kind` si crea.
vi.mock("./note-tree-panel", () => ({
  NoteTreePanel: ({ kind = "NOTE", basePath }: { kind?: string; basePath?: string }) => (
    <div data-testid="tree-panel" data-kind={kind} data-base-path={basePath} />
  ),
}));
vi.mock("./note-create-dialog", () => ({
  NoteCreateDialog: ({ open, kind = "NOTE" }: { open?: boolean; kind?: string }) =>
    open ? <div data-testid="create-dialog" data-kind={kind} /> : null,
}));
vi.mock("@/components/editor/presence-avatars", () => ({ PresenceAvatars: () => null }));
vi.mock("@/components/editor/presence-provider", () => ({
  PresenceProvider: ({ children }: { children: React.ReactNode }) => children,
}));

let isMobile = false;
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => isMobile }));

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

// La quick-view reale è un Popover Radix (dipendenze pesanti per questi test;
// il guard che evita il doppio click per lo switch tra card è coperto a parte
// in note-quick-view.test.tsx, dove il Popover reale è montato). Qui basta
// sapere SE/con quale nota viene aperta e propagare `onDeleted`, che è quanto
// serve per verificare la wiring lato board.
vi.mock("./note-quick-view", () => ({
  NoteQuickView: ({
    note,
    open,
    onDeleted,
  }: {
    note: NoteData | null;
    open: boolean;
    onDeleted?: () => void;
  }) =>
    open && note ? (
      <div data-testid="quick-view">
        {note.title}
        <button type="button" onClick={() => onDeleted?.()}>
          elimina (mock)
        </button>
      </div>
    ) : null,
}));

afterEach(() => cleanup());
beforeEach(() => {
  pushMock.mockClear();
  isMobile = false;
});

function makeNote(over: Partial<NoteData> = {}): NoteData {
  return {
    id: "n1",
    authorId: "u1",
    clientId: null,
    leadId: null,
    projectId: null,
    quoteId: null,
    invoiceId: null,
    title: "Appunti riunione",
    type: "TEXT",
    kind: "NOTE",
    content: "<p>contenuto</p>",
    externalId: null,
    folderId: null,
    sortOrder: 0,
    pinned: false,
    color: null,
    isPublic: true,
    allowedViewerIds: [],
    createdAt: new Date("2026-01-10T10:00:00Z"),
    updatedAt: new Date("2026-01-10T10:00:00Z"),
    deletedAt: null,
    ...over,
  };
}

function boardProps(
  over: Partial<React.ComponentProps<typeof NoteBoard>> = {},
): React.ComponentProps<typeof NoteBoard> {
  return {
    location: { type: "all" },
    allFolders: [],
    clientTiles: [],
    allClients: [],
    initialNotes: [makeNote()],
    clientNameById: {},
    userNames: { u1: "Utente Uno" },
    users: [],
    actorId: "u1",
    isPrivileged: false,
    sort: "updated",
    q: "",
    folderCounts: {},
    clientCounts: {},
    totalNotes: 1,
    trashCount: 0,
    ...over,
  };
}

function renderBoard(over: Partial<React.ComponentProps<typeof NoteBoard>> = {}) {
  return render(<NoteBoard {...boardProps(over)} />);
}

/** Tap/click su una card (pointerdown + pointerup senza movimento). */
function clickCard(card: Element) {
  fireEvent.pointerDown(card, { button: 0, pointerType: "mouse", clientX: 10, clientY: 10 });
  fireEvent.pointerUp(card, { clientX: 10, clientY: 10 });
}

describe("NoteBoard — apertura nota", () => {
  it("su desktop il click sulla card apre la quick-view (nessuna navigazione)", () => {
    renderBoard();
    clickCard(document.querySelector("[data-note-id='n1']")!);

    expect(screen.getByTestId("quick-view").textContent).toContain("Appunti riunione");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("su mobile il click sulla card naviga direttamente all'editor", () => {
    isMobile = true;
    renderBoard();
    clickCard(document.querySelector("[data-note-id='n1']")!);

    expect(pushMock).toHaveBeenCalledWith("/dashboard/note/n1");
    expect(screen.queryByTestId("quick-view")).toBeNull();
  });

  it("una nota non modificabile apre comunque la quick-view (sola lettura)", () => {
    renderBoard({ initialNotes: [makeNote({ authorId: "other", isPublic: false })] });
    clickCard(document.querySelector("[data-note-id='n1']")!);

    expect(screen.getByTestId("quick-view")).toBeTruthy();
  });
});

describe("NoteBoard — quick-view: cancellazione e switch tra card", () => {
  it("un click su un'altra card sostituisce subito la quick-view (un solo click, nessuno switch a due tempi)", () => {
    renderBoard({
      initialNotes: [
        makeNote({ id: "n1", title: "Prima nota" }),
        makeNote({ id: "n2", title: "Seconda nota" }),
      ],
    });
    clickCard(document.querySelector("[data-note-id='n1']")!);
    expect(screen.getByTestId("quick-view").textContent).toContain("Prima nota");

    clickCard(document.querySelector("[data-note-id='n2']")!);

    expect(screen.getByTestId("quick-view").textContent).toContain("Seconda nota");
    expect(screen.getByTestId("quick-view").textContent).not.toContain("Prima nota");
  });

  it("eliminare la nota dalla quick-view la chiude subito, senza aspettare il refresh", () => {
    renderBoard();
    clickCard(document.querySelector("[data-note-id='n1']")!);
    expect(screen.getByTestId("quick-view")).toBeTruthy();

    fireEvent.click(screen.getByText("elimina (mock)"));

    expect(screen.queryByTestId("quick-view")).toBeNull();
  });

  it("la nota aperta nella quick-view sparisce da `notes` (cancellata altrove, refresh) → la quick-view si chiude", () => {
    const { rerender } = renderBoard();
    clickCard(document.querySelector("[data-note-id='n1']")!);
    expect(screen.getByTestId("quick-view")).toBeTruthy();

    rerender(<NoteBoard {...boardProps({ initialNotes: [] })} />);

    expect(screen.queryByTestId("quick-view")).toBeNull();
  });
});

describe("NoteBoard — sezioni Fissate/Altre", () => {
  it("senza note fissate la griglia è unica (nessuna intestazione di sezione)", () => {
    renderBoard({ initialNotes: [makeNote({ pinned: false })] });
    expect(screen.queryByText("Fissate")).toBeNull();
    expect(screen.queryByText("Altre")).toBeNull();
  });

  it("con almeno una nota fissata compaiono le sezioni Fissate e Altre", () => {
    renderBoard({
      initialNotes: [
        makeNote({ id: "n1", title: "Fissata", pinned: true }),
        makeNote({ id: "n2", title: "Non fissata", pinned: false }),
      ],
    });
    expect(screen.getByText("Fissate")).toBeTruthy();
    expect(screen.getByText("Altre")).toBeTruthy();
    expect(screen.getByText("Fissata")).toBeTruthy();
    expect(screen.getByText("Non fissata")).toBeTruthy();
  });
});

describe("NoteBoard — ordinamento", () => {
  it("scegliere un ordinamento aggiorna l'URL con ?sort=", () => {
    renderBoard();
    // Radix apre il DropdownMenuTrigger su `pointerdown`, non su `click`.
    fireEvent.pointerDown(screen.getByRole("button", { name: /Aggiornata di recente/ }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(screen.getByText("Titolo"));
    expect(pushMock).toHaveBeenCalledWith(expect.stringContaining("sort=title"));
  });
});

describe("NoteBoard — stato vuoto", () => {
  it("mostra il messaggio di cartella vuota quando non ci sono note", () => {
    renderBoard({ location: { type: "folder", folderId: "f1" }, initialNotes: [] });
    expect(screen.getByText("Questa cartella non ha ancora note.")).toBeTruthy();
  });

  it("mostra il messaggio di ricerca senza risultati quando q è valorizzato", () => {
    renderBoard({ initialNotes: [], q: "fattura" });
    expect(screen.getByText("Nessuna nota trovata per «fattura».")).toBeTruthy();
  });
});

describe("NoteBoard — riordino manuale (drag&drop)", () => {
  let originalElementFromPoint: typeof document.elementFromPoint;

  beforeEach(() => {
    originalElementFromPoint = document.elementFromPoint;
    vi.mocked(reorderNotesAction).mockReset().mockResolvedValue({ ok: true });
  });
  afterEach(() => {
    document.elementFromPoint = originalElementFromPoint;
  });

  function stubRect(el: Element, top: number, height: number) {
    el.getBoundingClientRect = () =>
      ({ top, height, bottom: top + height, left: 0, right: 200, width: 200 }) as DOMRect;
  }

  // Riproduce i due bug collegati della review: (a) l'indice calcolato sulle
  // card DOM includeva anche la sezione Fissate, che così si spostava a ogni
  // riordino manuale pur non essendo mai stata trascinata; (b) la card
  // trascinata resta nel DOM (solo opacity-40) e veniva contata nell'indice,
  // facendo atterrare ogni drop verso il basso una posizione più in alto.
  it.each(["NOTE", "KNOWLEDGE"] as const)(
    "esclude la card trascinata e le note fissate dall'ordine persistito (%s)",
    async (kind) => {
    renderBoard({
      kind,
      location: { type: "folder", folderId: "f1" },
      sort: "manual",
      initialNotes: [
        makeNote({ id: "p1", title: "Fissata", pinned: true, sortOrder: 0 }),
        makeNote({ id: "a", title: "A", sortOrder: 1 }),
        makeNote({ id: "b", title: "B", sortOrder: 2 }),
        makeNote({ id: "c", title: "C", sortOrder: 3 }),
      ],
    });

    // Il drop deve risolvere dentro l'area riordinabile (v. data-notes-area su
    // `[data-notes-reorder]`): jsdom non fa hit-testing reale, si stubba.
    const reorderArea = document.querySelector("[data-notes-reorder]")!;
    document.elementFromPoint = () => reorderArea;
    stubRect(document.querySelector("[data-note-id='a']")!, 0, 40);
    stubRect(document.querySelector("[data-note-id='b']")!, 40, 40);
    stubRect(document.querySelector("[data-note-id='c']")!, 80, 40);

    const cardA = document.querySelector("[data-note-id='a']")!;
    fireEvent.pointerDown(cardA, { button: 0, pointerType: "mouse", clientX: 10, clientY: 5 });
    // Oltre la soglia di 6px: avvia il drag (v. MOUSE_DRAG_THRESHOLD).
    fireEvent.pointerMove(window, { clientX: 10, clientY: 50 });
    // Drop oltre il centro di "c" (top 80 + metà altezza 40 = 100): va in coda.
    fireEvent.pointerUp(window, { clientX: 10, clientY: 100 });

    await waitFor(() => expect(reorderNotesAction).toHaveBeenCalled());
    expect(reorderNotesAction).toHaveBeenCalledWith("f1", ["b", "c", "a"], kind);
    },
  );

  it("con un filtro di ricerca attivo il drag manuale è disattivato (nessun riordino)", () => {
    renderBoard({
      location: { type: "folder", folderId: "f1" },
      sort: "manual",
      q: "fattura",
      initialNotes: [makeNote({ id: "a", sortOrder: 0 }), makeNote({ id: "b", sortOrder: 1 })],
    });

    const cardA = document.querySelector("[data-note-id='a']")!;
    fireEvent.pointerDown(cardA, { button: 0, pointerType: "mouse", clientX: 10, clientY: 5 });
    fireEvent.pointerMove(window, { clientX: 10, clientY: 80 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 80 });

    expect(reorderNotesAction).not.toHaveBeenCalled();
  });
});

describe("NoteBoard — paginazione (viste aggregate)", () => {
  it("mostra la paginazione su \"Tutte le note\" quando il totale supera la pagina corrente", () => {
    renderBoard({
      location: { type: "all" },
      initialNotes: [makeNote()],
      notesTotal: 150,
      notesPage: 1,
      notesPageSize: 100,
    });
    expect(screen.getByText(/Pagina 1 di 2/)).toBeTruthy();
  });

  it("nessuna paginazione quando il totale sta in una pagina sola", () => {
    renderBoard({
      location: { type: "all" },
      initialNotes: [makeNote()],
      notesTotal: 1,
      notesPage: 1,
      notesPageSize: 100,
    });
    expect(screen.queryByText(/Pagina/)).toBeNull();
  });
});

describe("NoteBoard — Knowledge Base", () => {
  const kbProps = { kind: "KNOWLEDGE", basePath: "/dashboard/knowledge" } as const;

  it("la board KB monta l'albero della propria sezione (cartelle KB, rotte KB)", () => {
    renderBoard({ ...kbProps });
    const trees = screen.getAllByTestId("tree-panel");
    expect(trees.length).toBeGreaterThan(0);
    for (const tree of trees) {
      expect(tree.dataset.kind).toBe("KNOWLEDGE");
      expect(tree.dataset.basePath).toBe("/dashboard/knowledge");
    }
  });

  it("creare dalla board KB fissa kind KNOWLEDGE", () => {
    renderBoard({ ...kbProps });
    fireEvent.click(screen.getAllByRole("button", { name: /Nuova/ })[0]);
    expect(screen.getByTestId("create-dialog").dataset.kind).toBe("KNOWLEDGE");
  });

  it("la board note non regredisce: albero montato e creazione con kind NOTE", () => {
    renderBoard();
    expect(screen.queryAllByTestId("tree-panel").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: /Nuova/ })[0]);
    expect(screen.getByTestId("create-dialog").dataset.kind).toBe("NOTE");
  });
});
