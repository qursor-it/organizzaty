import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/workspaces/workspace.service");
vi.mock("@/modules/clients/client.service");
vi.mock("@/modules/users/user.service");
vi.mock("@/modules/projects/project.service");
vi.mock("@/modules/kanban-columns/kanban-column.service");
vi.mock("@/modules/tasks/task.service");
// Factory (non automock): il modulo reale importa "server-only", non
// risolvibile fuori dal bundler di Next.
vi.mock("@/modules/tasks/task-quick-edit", () => ({
  loadTaskQuickEditPayload: vi.fn(),
}));
// `cookies()` vive nello scope di una richiesta Next: fuori lancia. Il valore
// del cookie è l'ultimo workspace aperto (vedi ricordaWorkspace).
const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name)! } : undefined,
  }),
}));

/** Imposta il cookie "ultimo workspace aperto" per il test corrente. */
function ricordaWorkspace(id: string | null, personal = false) {
  const nome = personal ? "kanban_last_personal" : "kanban_last_board";
  if (id === null) cookieStore.delete(nome);
  else cookieStore.set(nome, id);
}

import { listWorkspaces } from "@/modules/workspaces/workspace.service";
import { listClientOptions } from "@/modules/clients/client.service";
import { listUserOptions } from "@/modules/users/user.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import { listColumns } from "@/modules/kanban-columns/kanban-column.service";
import {
  listArchivedTasks,
  listBoardTasks,
  listPersonalArchivedTasks,
  listPersonalBoardTasks,
} from "@/modules/tasks/task.service";
import { loadTaskQuickEditPayload } from "@/modules/tasks/task-quick-edit";
import { loadKanbanPane, loadKanbanShell, resolveProjectFilter } from "./board-page-data";

const actor: AuthUser = { id: "u1", role: Role.owner, isActive: true };

const WORKSPACES = [
  { id: "w1", name: "Prodotto", key: "PRD" },
  { id: "w2", name: "Marketing", key: "MKT" },
];

beforeEach(() => {
  vi.clearAllMocks();
  cookieStore.clear();
  vi.mocked(listWorkspaces).mockResolvedValue(
    WORKSPACES as unknown as Awaited<ReturnType<typeof listWorkspaces>>,
  );
  vi.mocked(listClientOptions).mockResolvedValue([]);
  vi.mocked(listUserOptions).mockResolvedValue([]);
  vi.mocked(listProjectOptions).mockResolvedValue([]);
  vi.mocked(listColumns).mockResolvedValue([]);
  vi.mocked(listBoardTasks).mockResolvedValue([]);
  vi.mocked(listArchivedTasks).mockResolvedValue([]);
  vi.mocked(listPersonalBoardTasks).mockResolvedValue([]);
  vi.mocked(listPersonalArchivedTasks).mockResolvedValue([]);
  vi.mocked(loadTaskQuickEditPayload).mockResolvedValue(null);
});

describe("loadKanbanShell — scelta del workspace", () => {
  it("senza ?workspace= usa il primo disponibile", async () => {
    const shell = await loadKanbanShell(actor, {}, { personal: false });
    expect(shell.selectedId).toBe("w1");
  });

  it("con ?workspace= valido sceglie quel workspace", async () => {
    const shell = await loadKanbanShell(actor, { workspace: "w2" }, { personal: false });
    expect(shell.selectedId).toBe("w2");
    expect(shell.selectedWs?.name).toBe("Marketing");
  });

  // Un ?workspace= inesistente e l'assenza totale di workspace finiscono nello
  // stesso ramo di fallback (selectedId = primo disponibile, o null se non ce
  // n'è): un solo it.each invece di due test quasi identici.
  it.each([
    {
      caso: "un ?workspace= inesistente ricade sul primo invece di far fallire la pagina",
      workspaces: WORKSPACES,
      sp: { workspace: "sconosciuto" },
    },
    {
      caso: "senza workspace disponibili non seleziona nulla",
      workspaces: [],
      sp: {},
    },
  ])("$caso", async ({ workspaces, sp }) => {
    vi.mocked(listWorkspaces).mockResolvedValue(
      workspaces as unknown as Awaited<ReturnType<typeof listWorkspaces>>,
    );
    const shell = await loadKanbanShell(actor, sp, { personal: false });
    expect(shell.selectedId).toBe(workspaces[0]?.id ?? null);
    expect(shell.selectedWs).toEqual(workspaces[0] ?? undefined);
  });

  it("legge la vista dalla query string", async () => {
    expect((await loadKanbanShell(actor, {}, { personal: false })).view).toBe("board");
    expect(
      (await loadKanbanShell(actor, { view: "archive" }, { personal: false })).view,
    ).toBe("archive");
    // Un valore inventato non deve produrre una terza vista.
    expect(
      (await loadKanbanShell(actor, { view: "boh" }, { personal: false })).view,
    ).toBe("board");
  });
});

describe("loadKanbanPane — cosa carica ogni vista", () => {
  it("in vista board non carica l'archivio", async () => {
    await loadKanbanPane(actor, { view: "board", workspaceId: "w1", personal: false });
    expect(listBoardTasks).toHaveBeenCalledWith(actor, "w1");
    expect(listColumns).toHaveBeenCalledWith("w1");
    expect(listArchivedTasks).not.toHaveBeenCalled();
  });

  it("in vista archivio non carica board e colonne", async () => {
    await loadKanbanPane(actor, { view: "archive", workspaceId: "w1", personal: false });
    expect(listArchivedTasks).toHaveBeenCalledWith(actor, "w1");
    expect(listBoardTasks).not.toHaveBeenCalled();
    expect(listColumns).not.toHaveBeenCalled();
  });

  it("l'archivio non paga le liste che servono solo ai filtri della board", async () => {
    // Clienti, utenti e progetti alimentano filtri e menu della board;
    // l'archivio è un elenco in sola lettura. Erano tre query per tabella
    // intera pagate a ogni passaggio all'archivio.
    await loadKanbanPane(actor, { view: "archive", workspaceId: "w1", personal: false });

    expect(listClientOptions).not.toHaveBeenCalled();
    expect(listUserOptions).not.toHaveBeenCalled();
    expect(listProjectOptions).not.toHaveBeenCalled();
  });

  it("la board invece quelle liste le carica", async () => {
    await loadKanbanPane(actor, { view: "board", workspaceId: "w1", personal: false });

    expect(listClientOptions).toHaveBeenCalledWith(actor);
    expect(listUserOptions).toHaveBeenCalledWith(actor);
    expect(listProjectOptions).toHaveBeenCalledWith(actor);
  });

  it("la board personale usa le sue sorgenti", async () => {
    await loadKanbanPane(actor, { view: "board", workspaceId: "w1", personal: true });
    expect(listPersonalBoardTasks).toHaveBeenCalledWith(actor, "w1");
    expect(listBoardTasks).not.toHaveBeenCalled();

    vi.clearAllMocks();
    await loadKanbanPane(actor, { view: "archive", workspaceId: "w1", personal: true });
    expect(listPersonalArchivedTasks).toHaveBeenCalledWith(actor, "w1");
    expect(listArchivedTasks).not.toHaveBeenCalled();
  });

  it("carica il payload del modal solo se c'è ?task=", async () => {
    await loadKanbanPane(actor, { view: "board", workspaceId: "w1", personal: false });
    expect(loadTaskQuickEditPayload).not.toHaveBeenCalled();

    await loadKanbanPane(actor, {
      view: "board",
      workspaceId: "w1",
      taskId: "t9",
      personal: false,
    });
    expect(loadTaskQuickEditPayload).toHaveBeenCalledWith(actor, "t9");
  });

  it("un errore di caricamento lascia il pannello vuoto, non un 500 in pagina", async () => {
    // Su queste rotte non c'è error boundary: l'utente vedrebbe la pagina di
    // errore al posto di una board vuota.
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(listBoardTasks).mockRejectedValue(new NotFoundError("sparito"));

    const pane = await loadKanbanPane(actor, {
      view: "board",
      workspaceId: "w2",
      personal: false,
    });

    expect(pane.tasks).toEqual([]);
    expect(pane.columns).toEqual([]);
  });

  it("serializza le date dei task per il client component", async () => {
    const scadenza = new Date("2026-09-01T10:00:00.000Z");
    const cambio = new Date("2026-08-01T08:00:00.000Z");
    vi.mocked(listBoardTasks).mockResolvedValue([
      { id: "t1", dueDate: scadenza, statusChangedAt: cambio },
      { id: "t2", dueDate: null, statusChangedAt: cambio },
    ] as unknown as Awaited<ReturnType<typeof listBoardTasks>>);

    const pane = await loadKanbanPane(actor, {
      view: "board",
      workspaceId: "w1",
      personal: false,
    });

    expect(pane.tasks[0].dueDate).toBe(scadenza.toISOString());
    expect(pane.tasks[0].statusChangedAt).toBe(cambio.toISOString());
    expect(pane.tasks[1].dueDate).toBeNull();
  });
});

describe("resolveProjectFilter — ?project=", () => {
  // Il filtro progetto arrivato dal link "Apri in kanban" della pagina
  // progetto: una stringa non vuota resta il filtro, qualunque altro caso
  // (assente, vuota) va ignorato invece di rompere la board.
  it.each([
    { caso: "una stringa non vuota resta il filtro", input: "proj-1", atteso: "proj-1" },
    { caso: "?project= assente diventa null", input: undefined, atteso: null },
    { caso: "?project= vuota diventa null", input: "", atteso: null },
  ])("$caso", ({ input, atteso }) => {
    expect(resolveProjectFilter(input)).toBe(atteso);
  });
});

describe("ultimo workspace aperto", () => {
  it("senza ?workspace= riprende quello ricordato, già alla prima risposta", async () => {
    // È il punto del cookie: prima la pagina rendeva w1 e poi il client
    // navigava su w2, e quel secondo giro si vedeva come attesa.
    ricordaWorkspace("w2");
    const shell = await loadKanbanShell(actor, {}, { personal: false });
    expect(shell.selectedId).toBe("w2");
  });

  it("un ?workspace= esplicito batte il ricordo", async () => {
    ricordaWorkspace("w2");
    const shell = await loadKanbanShell(actor, { workspace: "w1" }, { personal: false });
    expect(shell.selectedId).toBe("w1");
  });

  // Un ricordo che punta a un workspace sparito ricade sullo stesso ramo di
  // fallback di un ?workspace= inesistente (vedi l'it.each più sopra): non lo
  // riproviamo qui identico, solo sorgente diversa (cookie invece di query).

  it("il ricordo della board di team non vale per quella personale", async () => {
    ricordaWorkspace("w2", false);
    const shell = await loadKanbanShell(actor, {}, { personal: true });
    expect(shell.selectedId).toBe("w1");
  });

  it("la board personale usa il proprio ricordo", async () => {
    ricordaWorkspace("w2", true);
    const shell = await loadKanbanShell(actor, {}, { personal: true });
    expect(shell.selectedId).toBe("w2");
  });
});
