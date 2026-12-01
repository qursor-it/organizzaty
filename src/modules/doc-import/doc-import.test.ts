import { beforeEach, describe, expect, it, vi } from "vitest";
import { NoteKind, NoteType, Role, TaskPriority, TaskStatus } from "@/generated/prisma/client";
import { NotFoundError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/workspaces/workspace.service", () => ({ listWorkspaces: vi.fn() }));
vi.mock("@/modules/kanban-columns/kanban-column.service", () => ({ listColumns: vi.fn() }));
vi.mock("@/modules/clients/client.service", () => ({ listClientOptions: vi.fn() }));
vi.mock("@/modules/projects/project.service", () => ({ listProjectOptions: vi.fn() }));
vi.mock("@/modules/users/user.service", () => ({ listUserOptions: vi.fn() }));
vi.mock("@/modules/note-folders/note-folder.service", () => ({ listNoteFolders: vi.fn() }));

// Il service orchestra gli altri moduli: qui si mocka il loro confine, non la
// loro logica (che ha già i suoi test). Così restano provabili le sole cose
// che appartengono al doc-import: cosa chiama, quando, e cosa fa quando fallisce.
vi.mock("@/modules/tasks/task.service", () => ({
  createTask: vi.fn(),
  updateTask: vi.fn(),
  getTaskByExternalId: vi.fn(),
  listTasksByExternalIdPrefix: vi.fn(),
  listSubtasks: vi.fn(),
  createSubtask: vi.fn(),
}));
vi.mock("@/modules/tasks/task.repository", () => ({
  findByCode: vi.fn(),
  findByExternalId: vi.fn(),
  setExternalId: vi.fn(),
}));
vi.mock("@/modules/notes/note.service", () => ({
  createNote: vi.fn(),
  updateNote: vi.fn(),
  getNoteByExternalId: vi.fn(),
  setNoteVisibility: vi.fn(),
}));
vi.mock("@/modules/notes/note.repository", () => ({ setExternalId: vi.fn() }));
vi.mock("@/modules/comments/comment.service", () => ({
  createComment: vi.fn(),
  listComments: vi.fn(),
}));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
vi.mock("@/lib/collab/publish", () => ({ publishBoardChange: vi.fn() }));
vi.mock("./doc-import.repository", () => ({ collabDocsExist: vi.fn() }));

import { markdownToHtml } from "@/lib/collab/markdown";
import { publishBoardChange } from "@/lib/collab/publish";
import { listClientOptions } from "@/modules/clients/client.service";
import { createComment, listComments } from "@/modules/comments/comment.service";
import { findByCode, findByExternalId } from "@/modules/tasks/task.repository";
import { getNoteByExternalId } from "@/modules/notes/note.service";
import type { NoteData } from "@/modules/notes/note.types";
import {
  createSubtask,
  createTask,
  getTaskByExternalId,
  listTasksByExternalIdPrefix,
  updateTask,
} from "@/modules/tasks/task.service";
import type { TaskData } from "@/modules/tasks/task.types";
import { listUserOptions } from "@/modules/users/user.service";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";
import type { WorkspaceData } from "@/modules/workspaces/workspace.types";
import {
  buildNoteExternalId,
  buildSourcePrefix,
  buildTaskExternalId,
  importDocumentSchema,
} from "./doc-import.schema";
import { resolveClientRef, resolveWorkspaceRef } from "./doc-import.refs";
import { collabDocsExist } from "./doc-import.repository";
import { importDocument } from "./doc-import.service";
import { toOutcome, type ImportPlan } from "./doc-import.types";

const actor: AuthUser = { id: "u1", role: Role.owner, isActive: true };

function documento(over: Record<string, unknown> = {}) {
  return {
    source: { ref: "docs/plans/connettore.md", title: "Connettore" },
    workspaceRef: "HUB",
    tasks: [{ key: "auth", title: "Rifattorizzare l'auth" }],
    ...over,
  };
}

function workspace(over: Partial<WorkspaceData> = {}): WorkspaceData {
  return {
    id: "aaaaaaaaaaaaaaaaaaaaaaaa",
    name: "Board principale",
    key: "HUB",
    taskCount: 0,
    isPrivate: false,
    createdById: "u1",
    sortOrder: 0,
    createdAt: new Date(),
    ...over,
  };
}

/**
 * Solo le regole di dominio dello schema (regola 2 dell'economia dei test):
 * gli incroci fra campi e i regex nostri, mai i singoli .min()/.max().
 */
describe("importDocumentSchema", () => {
  it("rifiuta due task con la stessa key a meno delle maiuscole", () => {
    const result = importDocumentSchema.safeParse(
      documento({
        tasks: [
          { key: "auth", title: "A" },
          { key: "Auth", title: "B" },
        ],
      }),
    );
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["tasks", 1, "key"]);
  });

  it("rifiuta due task che dichiarano lo stesso existingCode", () => {
    const result = importDocumentSchema.safeParse(
      documento({
        tasks: [
          { key: "auth", title: "A", existingCode: "HUB-42" },
          { key: "db", title: "B", existingCode: "hub-42" },
        ],
      }),
    );
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["tasks", 1, "existingCode"]);
  });

  it("un import senza nota e senza task è rifiutato", () => {
    expect(importDocumentSchema.safeParse(documento({ tasks: [] })).success).toBe(false);
    expect(
      importDocumentSchema.safeParse(
        documento({ tasks: [], note: { contentMarkdown: "# Piano" } }),
      ).success,
    ).toBe(true);
  });

  const REF: [caso: string, ref: string, valido: boolean][] = [
    ["percorso di file", "docs/plans/connettore.md", true],
    ["con '#': spezzerebbe l'externalId", "docs/plan.md#sezione", false],
    ["con spazi: spezzerebbe l'externalId", "docs/il piano.md", false],
  ];

  it.each(REF)("source.ref %s", (_caso, ref, valido) => {
    expect(importDocumentSchema.safeParse(documento({ source: { ref, title: "T" } })).success).toBe(
      valido,
    );
  });

  it("i default del contratto sono i più prudenti", () => {
    const parsed = importDocumentSchema.parse(documento());
    expect(parsed.mode).toBe("plan");
    expect(parsed.onUnresolvedRef).toBe("fail");
  });
});

describe("externalId", () => {
  it("la key è normalizzata in minuscolo: l'identità non dipende dalle maiuscole", () => {
    const ref = "docs/plans/connettore.md";
    expect(buildTaskExternalId(ref, "Auth")).toBe(buildTaskExternalId(ref, "auth"));
    expect(buildTaskExternalId(ref, "auth")).toBe("claude:docs/plans/connettore.md#auth");
    expect(buildNoteExternalId(ref)).toBe("claude:docs/plans/connettore.md#note");
    expect(buildTaskExternalId(ref, "auth").startsWith(buildSourcePrefix(ref))).toBe(true);
  });
});

describe("resolveWorkspaceRef", () => {
  beforeEach(() => vi.mocked(listWorkspaces).mockReset());

  it("un id cuid risolve direttamente, senza passare dai nomi", async () => {
    const ws = workspace({ name: "Board principale" });
    vi.mocked(listWorkspaces).mockResolvedValue([ws, workspace({ id: "bbbbbbbbbbbbbbbbbbbbbbbb" })]);
    await expect(resolveWorkspaceRef(actor, ws.id)).resolves.toBe(ws);
  });

  it("la chiave vince sul nome ed è case-insensitive", async () => {
    const ws = workspace();
    vi.mocked(listWorkspaces).mockResolvedValue([ws]);
    await expect(resolveWorkspaceRef(actor, "hub")).resolves.toBe(ws);
  });

  it("più workspace con la stessa chiave: errore che elenca gli id, mai una scelta", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue([
      workspace({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "Board nuova" }),
      workspace({ id: "bbbbbbbbbbbbbbbbbbbbbbbb", name: "Board vecchia" }),
    ]);
    const error = await resolveWorkspaceRef(actor, "HUB").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).message).toContain("aaaaaaaaaaaaaaaaaaaaaaaa");
    expect((error as ValidationError).message).toContain("bbbbbbbbbbbbbbbbbbbbbbbb");
  });

  it("nessun match: l'errore elenca i candidati disponibili", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue([workspace()]);
    await expect(resolveWorkspaceRef(actor, "Marketing")).rejects.toThrow(
      /"Marketing" non trovato\. Disponibili: Board principale \[HUB\]/,
    );
  });
});

describe("resolveClientRef", () => {
  it("nessun match: errore didattico coi clienti esistenti", async () => {
    vi.mocked(listClientOptions).mockResolvedValue([{ id: "c1", name: "Acme SpA" }]);
    await expect(resolveClientRef(actor, "acme")).rejects.toThrow(
      /Cliente "acme" non trovato\. Disponibili: Acme SpA/,
    );
  });
});

describe("toOutcome", () => {
  it("i payload interni non escono dall'esito, e il summary conta le azioni", () => {
    const plan: ImportPlan = {
      mode: "apply",
      source: { ref: "docs/x.md", title: "X", revision: null, previousRef: null },
      workspace: { id: "w1", name: "Board", key: "HUB" },
      note: {
        action: "create",
        noteId: null,
        externalId: "claude:docs/x.md#note",
        changed: [],
        warnings: [],
        createInput: { content: "<p>segreto</p>" },
        lockedContentHtml: "<p>segreto</p>",
      },
      tasks: [
        {
          key: "a",
          action: "create",
          taskId: null,
          code: null,
          externalId: "claude:docs/x.md#a",
          changed: [],
          warnings: [],
          createInput: { title: "A" },
        },
        {
          key: "b",
          action: "unchanged",
          taskId: "t2",
          code: "HUB-2",
          externalId: "claude:docs/x.md#b",
          changed: [],
          warnings: [],
        },
      ],
      orphans: [{ key: "c", code: "HUB-3", title: "C", status: TaskStatus.todo }],
      warnings: [],
    };

    const outcome = toOutcome(plan);
    expect(outcome.summary).toEqual({
      created: 1,
      updated: 0,
      unchanged: 1,
      skipped: 0,
      rekeyed: 0,
      adopted: 0,
      orphaned: 1,
    });
    expect(JSON.stringify(outcome)).not.toContain("createInput");
    expect(JSON.stringify(outcome)).not.toContain("segreto");
  });
});

/**
 * Il service: solo ciò che merge e schema non provano già — che `plan` non
 * scriva, e i due modi in cui `apply` sopravvive a una scrittura andata male.
 */
function task(over: Partial<TaskData> = {}): TaskData {
  return {
    id: "t1",
    clientId: null,
    projectId: null,
    assignedToId: null,
    ownerId: null,
    workspaceId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    columnId: null,
    code: "HUB-1",
    externalId: null,
    title: "Rifattorizzare l'auth",
    description: null,
    status: TaskStatus.todo,
    sortOrder: 0,
    plannerOrder: 0,
    priority: TaskPriority.medium,
    type: null,
    startDate: null,
    dueDate: null,
    estimatedHours: null,
    actualHours: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    archivedAt: null,
    ...over,
  };
}

function nota(over: Partial<NoteData> = {}): NoteData {
  return {
    id: "n1",
    authorId: actor.id,
    clientId: null,
    leadId: null,
    projectId: null,
    quoteId: null,
    invoiceId: null,
    title: null,
    type: NoteType.TEXT,
    kind: NoteKind.NOTE,
    content: "<p>vecchio</p>",
    externalId: "claude:docs/plans/connettore.md#note",
    folderId: null,
    sortOrder: 0,
    pinned: false,
    color: null,
    isPublic: true,
    allowedViewerIds: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

/** Può importare (tasks+notes write) ma non ha "manage" da nessuna parte. */
const membro: AuthUser = {
  id: "m1",
  role: Role.member,
  isActive: true,
  moduleAccess: { tasks: "write", notes: "write" },
};

describe("importDocument", () => {
  // `clearAllMocks` azzera le chiamate ma NON le implementazioni: i default si
  // ri-impostano qui, così un mockRejectedValue di un test non colora i successivi.
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listWorkspaces).mockResolvedValue([workspace()]);
    vi.mocked(getTaskByExternalId).mockResolvedValue(null);
    vi.mocked(getNoteByExternalId).mockResolvedValue(null);
    vi.mocked(listTasksByExternalIdPrefix).mockResolvedValue([]);
    vi.mocked(listUserOptions).mockResolvedValue([]);
    vi.mocked(listComments).mockResolvedValue([]);
    vi.mocked(collabDocsExist).mockResolvedValue(new Set<string>());
    vi.mocked(findByCode).mockResolvedValue(null);
    vi.mocked(findByExternalId).mockResolvedValue(null);
  });

  it("in mode plan non scrive nulla: nessuna create, nessun update, nessun publish", async () => {
    const outcome = await importDocument(
      actor,
      documento({
        tasks: [
          { key: "auth", title: "A" },
          { key: "db", title: "B" },
        ],
      }),
    );

    expect(outcome.summary.created).toBe(2);
    expect(createTask).not.toHaveBeenCalled();
    expect(updateTask).not.toHaveBeenCalled();
    expect(publishBoardChange).not.toHaveBeenCalled();
  });

  it("un task che fallisce diventa skipped e non ferma quello dopo", async () => {
    vi.mocked(createTask)
      .mockRejectedValueOnce(new ValidationError("progetto inesistente"))
      .mockResolvedValueOnce(task({ id: "t2", code: "HUB-2" }));

    const outcome = await importDocument(
      actor,
      documento({
        mode: "apply",
        tasks: [
          { key: "auth", title: "A" },
          { key: "db", title: "B" },
        ],
      }),
    );

    expect(outcome.tasks[0]).toMatchObject({ action: "skipped", reason: "apply-failed" });
    expect(outcome.tasks[0].warnings.join(" ")).toContain("progetto inesistente");
    expect(outcome.tasks[1]).toMatchObject({ action: "create", code: "HUB-2" });
    expect(outcome.summary).toMatchObject({ created: 1, skipped: 1 });
  });

  it("P2002 alla create degrada in update: un import concorrente non duplica", async () => {
    const existing = task({
      id: "t1",
      code: "HUB-1",
      externalId: "claude:docs/plans/connettore.md#auth",
      title: "Titolo vecchio",
    });
    // Prima lettura nel piano: non esiste ancora. Seconda: l'ha creato l'altro run.
    vi.mocked(getTaskByExternalId).mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    vi.mocked(createTask).mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    vi.mocked(updateTask).mockResolvedValue(task({ title: "Rifattorizzare l'auth" }));

    const outcome = await importDocument(actor, documento({ mode: "apply" }));

    expect(outcome.tasks[0]).toMatchObject({ action: "update", taskId: "t1", code: "HUB-1" });
    expect(updateTask).toHaveBeenCalledWith(
      actor,
      "t1",
      expect.objectContaining({ title: "Rifattorizzare l'auth" }),
      { skipBoardPublish: true },
    );
  });

  // Un'ancora occupata da un record che l'attore non vede fa lanciare NotFound
  // ai lookup (assertCanAccessTask / canViewNote): senza la cattura, l'intero
  // import muore — anche in `plan`, che non scriverebbe nulla.
  it("un'ancora su un task non visibile salta la voce, non l'import", async () => {
    vi.mocked(getTaskByExternalId).mockRejectedValueOnce(new NotFoundError("Task non trovato"));

    const outcome = await importDocument(
      actor,
      documento({
        tasks: [
          { key: "auth", title: "A" },
          { key: "db", title: "B" },
        ],
      }),
    );

    expect(outcome.tasks[0]).toMatchObject({ action: "skipped", reason: "not-accessible" });
    expect(outcome.tasks[1]).toMatchObject({ action: "create" });
  });

  it("un'ancora su una nota non visibile salta la nota, non i task", async () => {
    vi.mocked(getNoteByExternalId).mockRejectedValue(new NotFoundError("Nota non trovata"));

    const outcome = await importDocument(
      actor,
      documento({ note: { contentMarkdown: "# Piano" } }),
    );

    expect(outcome.note).toMatchObject({ action: "skipped", reason: "not-accessible" });
    expect(outcome.tasks[0]).toMatchObject({ action: "create" });
  });

  it("la degradazione P2002 ripassa dal merge: non ruba l'assegnatario né scrive sotto CollabDoc", async () => {
    const concorrente = task({
      id: "t9",
      code: "HUB-9",
      externalId: "claude:docs/plans/connettore.md#auth",
      title: "Titolo vecchio",
      assignedToId: "u2",
      description: "<p>scritta a mano</p>",
    });
    vi.mocked(getTaskByExternalId).mockResolvedValueOnce(null).mockResolvedValueOnce(concorrente);
    vi.mocked(createTask).mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    vi.mocked(updateTask).mockResolvedValue(concorrente);
    // Il piano non conosceva l'id del task (non esisteva ancora): la guardia
    // CollabDoc si rilegge sul record appena trovato.
    vi.mocked(collabDocsExist)
      .mockResolvedValueOnce(new Set<string>())
      .mockResolvedValueOnce(new Set(["task:t9:description"]));
    vi.mocked(listUserOptions).mockResolvedValue([{ id: "u3", name: "Marta", googleCalendarEmail: null }]);
    vi.mocked(listComments).mockResolvedValue([]);

    const outcome = await importDocument(
      actor,
      documento({
        mode: "apply",
        tasks: [
          {
            key: "auth",
            title: "Rifattorizzare l'auth",
            descriptionMarkdown: "Testo nuovo",
            assigneeRef: "Marta",
          },
        ],
      }),
    );

    const payload = vi.mocked(updateTask).mock.calls[0][2] as Record<string, unknown>;
    expect(payload).toMatchObject({ title: "Rifattorizzare l'auth" });
    expect(payload).not.toHaveProperty("assignedToId");
    expect(payload).not.toHaveProperty("description");
    expect(outcome.tasks[0]).toMatchObject({ action: "update", reason: "collab-locked" });
    // Il testo trattenuto non si perde: finisce come commento.
    expect(createComment).toHaveBeenCalled();
  });

  it("il commento della descrizione bloccata non si ripete a ogni run", async () => {
    const bloccato = task({
      id: "t5",
      code: "HUB-5",
      externalId: "claude:docs/plans/connettore.md#auth",
      description: "<p>scritta a mano</p>",
    });
    vi.mocked(getTaskByExternalId).mockResolvedValue(bloccato);
    vi.mocked(collabDocsExist).mockResolvedValue(new Set(["task:t5:description"]));
    vi.mocked(updateTask).mockResolvedValue(bloccato);
    vi.mocked(listComments).mockResolvedValue([
      {
        id: "c1",
        entityType: "task",
        entityId: "t5",
        authorId: actor.id,
        authorName: "Claude (connettore)",
        body: `<p><strong>Dal documento docs/plans/connettore.md</strong></p>${markdownToHtml("Testo nuovo")}`,
        createdAt: new Date(),
      },
    ]);

    const outcome = await importDocument(
      actor,
      documento({
        mode: "apply",
        tasks: [
          {
            key: "auth",
            title: "Rifattorizzare l'auth",
            descriptionMarkdown: "Testo nuovo",
          },
        ],
      }),
    );

    expect(createComment).not.toHaveBeenCalled();
    expect(outcome.tasks[0].warnings.join(" ")).toContain("già depositata");
  });

  it("una create degradata a skipped non scrive i subtask sul task concorrente", async () => {
    const archiviato = task({
      id: "t7",
      code: "HUB-7",
      externalId: "claude:docs/plans/connettore.md#auth",
      archivedAt: new Date(),
    });
    vi.mocked(getTaskByExternalId).mockResolvedValueOnce(null).mockResolvedValueOnce(archiviato);
    vi.mocked(createTask).mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));

    const outcome = await importDocument(
      actor,
      documento({
        mode: "apply",
        tasks: [{ key: "auth", title: "A", subtasks: ["Primo passo"] }],
      }),
    );

    expect(outcome.tasks[0]).toMatchObject({ action: "skipped", reason: "archived" });
    expect(updateTask).not.toHaveBeenCalled();
    expect(createSubtask).not.toHaveBeenCalled();
  });

  it("una nota che l'attore non può modificare è skipped nel piano, non all'apply", async () => {
    vi.mocked(getNoteByExternalId).mockResolvedValue(nota({ authorId: "altro" }));

    const outcome = await importDocument(
      membro,
      documento({ tasks: [], note: { contentMarkdown: "# Piano nuovo" } }),
    );

    expect(outcome.note).toMatchObject({ action: "skipped", reason: "not-editable" });
  });

  it("la visibilità richiesta su una nota che esiste già non si applica in silenzio", async () => {
    vi.mocked(getNoteByExternalId).mockResolvedValue(nota({ isPublic: true }));

    const outcome = await importDocument(
      actor,
      documento({
        tasks: [],
        note: { contentMarkdown: "# Piano nuovo", visibility: "private" },
      }),
    );

    expect(outcome.note?.action).toBe("update");
    expect(outcome.note?.warnings.join(" ")).toContain("visibilità non modificata");
  });

  it("status su un task che esiste già è ignorato, ma l'esito lo dice", async () => {
    vi.mocked(getTaskByExternalId).mockResolvedValue(
      task({ externalId: "claude:docs/plans/connettore.md#auth", status: TaskStatus.todo }),
    );

    const outcome = await importDocument(
      actor,
      documento({
        tasks: [{ key: "auth", title: "Titolo nuovo", status: TaskStatus.done }],
      }),
    );

    expect(outcome.tasks[0].action).toBe("update");
    expect(outcome.tasks[0].changed).not.toContain("status");
    expect(outcome.tasks[0].warnings.join(" ")).toContain("status ignorato");
  });

  // Il piano non deve mai mostrare un'azione che la scrittura non può fare:
  // un `adopt` verso un'ancora già occupata esploderebbe con un P2002 grezzo.
  it("existingCode verso un'ancora già di un altro task: skipped nel piano, non P2002 all'apply", async () => {
    const altro = task({ id: "t1", code: "HUB-1", externalId: "claude:docs/plans/connettore.md#auth" });
    const puntato = task({ id: "t9", code: "HUB-9", externalId: null });
    vi.mocked(findByCode).mockResolvedValue(puntato);
    vi.mocked(findByExternalId).mockResolvedValue(altro);

    const outcome = await importDocument(
      actor,
      documento({ tasks: [{ key: "auth", title: "A", existingCode: "HUB-9" }] }),
    );

    expect(outcome.tasks[0]).toMatchObject({ action: "skipped", reason: "ambiguous-identity" });
    expect(outcome.tasks[0].warnings.join(" ")).toContain("HUB-1");
  });

  it("due voci che risolvono allo stesso task: la seconda si salta", async () => {
    const unico = task({ id: "t1", code: "HUB-1", externalId: "claude:docs/plans/connettore.md#auth" });
    // La prima voce lo trova per ancora, la seconda per codice.
    vi.mocked(getTaskByExternalId).mockImplementation(async (_a, id) =>
      id === "claude:docs/plans/connettore.md#auth" ? unico : null,
    );
    vi.mocked(findByCode).mockResolvedValue(unico);
    vi.mocked(findByExternalId).mockResolvedValue(null);

    const outcome = await importDocument(
      actor,
      documento({
        tasks: [
          { key: "auth", title: "Rifattorizzare l'auth" },
          { key: "duplicato", title: "Altro titolo", existingCode: "HUB-1" },
        ],
      }),
    );

    expect(outcome.tasks[0].action).not.toBe("skipped");
    expect(outcome.tasks[1]).toMatchObject({ action: "skipped", reason: "ambiguous-identity" });
    expect(outcome.tasks[1].warnings.join(" ")).toContain("HUB-1");
  });

  // ensureAssignmentAllowed scatterebbe dentro createTask e farebbe fallire
  // TUTTO il task: si degrada la sola assegnazione.
  it("assigneeRef verso un altro utente senza «manage»: si perde l'assegnazione, non il task", async () => {
    vi.mocked(listUserOptions).mockResolvedValue([{ id: "u2", name: "Marta", googleCalendarEmail: null }]);
    vi.mocked(createTask).mockResolvedValue(task({ id: "t1", code: "HUB-1" }));

    const outcome = await importDocument(
      membro,
      documento({
        mode: "apply",
        tasks: [{ key: "auth", title: "A", assigneeRef: "Marta" }],
      }),
    );

    expect(outcome.tasks[0]).toMatchObject({ action: "create", code: "HUB-1" });
    expect(outcome.tasks[0].warnings.join(" ")).toContain("assegnatario ignorato");
    const createInput = vi.mocked(createTask).mock.calls[0][1] as Record<string, unknown>;
    expect(createInput.assignedToId).toBeUndefined();
  });
});
