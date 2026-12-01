import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role, TaskPriority, TaskStatus } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

// Senza richiesta Next né ripiego, currentOrganizationId lancia: qui serve un'azienda.
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  currentOrganizationId: vi.fn(async () => "org-test"),
}));
vi.mock("./note.repository");
vi.mock("@/modules/clients/client.repository");
vi.mock("@/modules/note-folders/note-folder.repository");
vi.mock("@/modules/projects/project.repository");
vi.mock("@/modules/tasks/task.repository");
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
vi.mock("@/modules/attachments/attachment.repository");
vi.mock("@/modules/subscriptions/subscription.storage", () => ({
  assertStorageAvailable: vi.fn(),
  invalidateStorageUsed: vi.fn(),
}));
vi.mock("@/modules/notifications/notification.service", () => ({ notifyUsers: vi.fn() }));
vi.mock("@/lib/storage", () => ({
  createStorageProvider: vi.fn(),
  generateStorageKey: vi.fn(),
}));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));

import { createStorageProvider, generateStorageKey, type StorageProvider } from "@/lib/storage";
import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import type { AttachmentRecord } from "@/modules/attachments/attachment.types";
import * as clientRepo from "@/modules/clients/client.repository";
import { notifyUsers } from "@/modules/notifications/notification.service";
import { assertStorageAvailable, invalidateStorageUsed } from "@/modules/subscriptions/subscription.storage";
import { StorageLimitError } from "@/lib/errors";
import * as noteFolderRepo from "@/modules/note-folders/note-folder.repository";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import * as projectRepo from "@/modules/projects/project.repository";
import * as taskRepo from "@/modules/tasks/task.repository";
import * as noteRepo from "./note.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import {
  assignNoteClient,
  assignNoteProject,
  deleteNote,
  duplicateNote,
  duplicateTitle,
  getNote,
  remapAttachmentIds,
  getNoteCountsByClient,
  getNoteCountsByFolder,
  listDeletedNotes,
  listFolderNotes,
  listNotes,
  setNoteVisibility,
  assignNoteTask,
  createNote,
  emptyNoteTrash,
  moveNoteToFolder,
  reorderNotes,
  restoreNote,
  searchNotesForLink,
  searchNotesForTaskPicker,
  unlinkNoteProject,
  unlinkNoteTask,
  updateNote,
} from "./note.service";
import { createNoteSchema, listNotesQuerySchema, updateNoteSchema } from "./note.schema";
import type { NoteData } from "./note.types";
import type { TaskData } from "@/modules/tasks/task.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
const author: AuthUser = { id: "a1", role: Role.member, isActive: true };
const inactive: AuthUser = { id: "i1", role: Role.member, isActive: false };

function task(over: Partial<TaskData> = {}): TaskData {
  return {
    id: "t1",
    clientId: null,
    projectId: null,
    assignedToId: null,
    ownerId: null,
    workspaceId: null,
    columnId: null,
    code: "TASK-1",
    externalId: null,
    title: "Task",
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

function note(over: Partial<NoteData> = {}): NoteData {
  return {
    id: "n1",
    authorId: "a1",
    clientId: null,
    leadId: null,
    projectId: null,
    quoteId: null,
    invoiceId: null,
    title: null,
    type: "TEXT",
    kind: "NOTE",
    content: "Ciao",
    externalId: null,
    folderId: null,
    sortOrder: 0,
    pinned: false,
    color: null,
    isPublic: false,
    allowedViewerIds: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

function folder(over: Partial<NoteFolderData> = {}): NoteFolderData {
  return {
    id: "f1",
    name: "Cartella",
    kind: "NOTE",
    parentId: null,
    createdById: "a1",
    sortOrder: 0,
    isPublic: true,
    allowedViewerIds: [],
    createdAt: new Date(),
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("note.schema", () => {
  it("color: un valore fuori whitelist viene rifiutato (create e update)", () => {
    expect(createNoteSchema.safeParse({ content: "x", color: "purple" }).success).toBe(false);
    expect(updateNoteSchema.safeParse({ color: "purple" }).success).toBe(false);
    expect(createNoteSchema.safeParse({ content: "x", color: "amber" }).success).toBe(true);
  });

  it("sort: di default è 'updated' se omesso dalla query", () => {
    expect(listNotesQuerySchema.parse({}).sort).toBe("updated");
  });

  // Il titolo deve poter essere svuotato in aggiornamento (rinomina/autosave
  // inviano sempre una stringa, anche ""): "" e "non specificato" NON sono la
  // stessa cosa qui, a differenza della creazione (v. review).
  it("title in update: '' azzera (null), assente lascia invariato, altro valore passa", () => {
    expect(updateNoteSchema.parse({ title: "" }).title).toBeNull();
    expect(updateNoteSchema.parse({}).title).toBeUndefined();
    expect(updateNoteSchema.parse({ title: "Nuovo" }).title).toBe("Nuovo");
  });

  it("createNoteSchema: folderId e clientId non possono essere entrambi valorizzati", () => {
    expect(
      createNoteSchema.safeParse({ content: "x", folderId: "f1", clientId: "c1" }).success,
    ).toBe(false);
    expect(createNoteSchema.safeParse({ content: "x", folderId: "f1" }).success).toBe(true);
    expect(createNoteSchema.safeParse({ content: "x", clientId: "c1" }).success).toBe(true);
  });

  it("kind: default NOTE in creazione, immutabile in aggiornamento", () => {
    expect(createNoteSchema.parse({ content: "x" }).kind).toBe("NOTE");
    expect(updateNoteSchema.parse({ kind: "KNOWLEDGE" })).not.toHaveProperty("kind");
  });
});

describe("createNote", () => {
  // La validazione di formato (content/type) è delegata a Zod (createNoteSchema)
  // e non viene ri-testata qui. Restano il comportamento di dominio: creazione
  // valida senza entità collegata e la registrazione condizionale in timeline.
  it("nota senza entità collegata è valida; registra un evento timeline solo se collegata a un cliente", async () => {
    vi.mocked(recordTimelineEvent).mockClear();
    vi.mocked(noteRepo.create).mockResolvedValue(note({ authorId: "m1" }));
    const n = await createNote(member, { content: "Promemoria" });
    expect(n.id).toBe("n1");
    expect(recordTimelineEvent).not.toHaveBeenCalled();

    vi.mocked(recordTimelineEvent).mockClear();
    vi.mocked(noteRepo.create).mockResolvedValue(
      note({ authorId: "m1", clientId: "c1", content: "Chiamata fatta" }),
    );
    await createNote(member, { content: "Chiamata fatta", clientId: "c1" });
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "note_created", clientId: "c1" }),
    );
  });

  // "Ha scritto una nota" e "ha aggiunto una voce di knowledge base" sono due
  // fatti diversi nella timeline del cliente (e due filtri diversi nella vista).
  it("una voce di Knowledge Base collegata a un cliente registra un evento knowledge_created", async () => {
    vi.mocked(noteRepo.create).mockResolvedValue(
      note({ authorId: "m1", kind: "KNOWLEDGE", clientId: "c1", title: "Onboarding" }),
    );
    await createNote(member, {
      content: "Come si fa l'onboarding",
      kind: "KNOWLEDGE",
      clientId: "c1",
    });
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "knowledge_created",
        clientId: "c1",
        title: "Knowledge base: Onboarding",
      }),
    );
  });

  // La conoscenza è del team: sia una voce KB che una nota operativa nascono
  // pubbliche di default. Un isPublic esplicito vince su entrambe.
  it.each([
    ["KNOWLEDGE", true],
    ["NOTE", true],
  ] as const)(
    "senza isPublic esplicito, una %s nasce con isPublic=%s",
    async (kind, atteso) => {
      vi.mocked(noteRepo.create).mockResolvedValue(note({ authorId: "m1", kind }));
      await createNote(member, { content: "x", kind });
      expect(noteRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ kind, isPublic: atteso }),
      );
    },
  );

  it("un isPublic esplicito vince sul default della sezione", async () => {
    vi.mocked(noteRepo.create).mockResolvedValue(note({ authorId: "m1", kind: "KNOWLEDGE" }));
    await createNote(member, { content: "x", kind: "KNOWLEDGE", isPublic: false });
    expect(noteRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ isPublic: false }),
    );
  });

  // I due alberi (Note e Knowledge Base) stanno nella stessa tabella: una voce
  // in una cartella dell'altra sezione sparirebbe dalla propria board.
  it("la cartella deve essere della stessa sezione della nota", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "kb1", kind: "KNOWLEDGE" }));
    vi.mocked(noteRepo.create).mockResolvedValue(note({ kind: "KNOWLEDGE", folderId: "kb1" }));
    await createNote(member, { content: "x", kind: "KNOWLEDGE", folderId: "kb1" });
    expect(noteRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "KNOWLEDGE", folderId: "kb1" }),
    );

    vi.mocked(noteRepo.create).mockClear();
    await expect(
      createNote(member, { content: "x", kind: "NOTE", folderId: "kb1" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(noteRepo.create).not.toHaveBeenCalled();
  });

  it("cartella inesistente o privata altrui: NotFound", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(
      folder({ createdById: "a1", isPublic: false }),
    );
    await expect(
      createNote(member, { content: "x", folderId: "f1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.create).not.toHaveBeenCalled();
  });
});

describe("note di tipo foglio", () => {
  it("un foglio nasce con righe e colonne vere anche da un segnaposto", async () => {
    vi.mocked(noteRepo.create).mockResolvedValue(note({ type: "SHEET" }));
    await createNote(member, { type: "SHEET", content: "{}" });

    const { content } = vi.mocked(noteRepo.create).mock.calls.at(-1)![0] as { content: string };
    const sheet = JSON.parse(content);
    expect(sheet.rows.length).toBeGreaterThan(0);
    expect(sheet.cols.length).toBeGreaterThan(0);
    expect(sheet.cells).toEqual({});
  });

  it("salvando un foglio il contenuto viene normalizzato; un JSON rotto è rifiutato, non svuota il foglio", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ type: "SHEET" }));
    vi.mocked(noteRepo.update).mockResolvedValue(note({ type: "SHEET" }));

    await updateNote(author, "n1", {
      content: JSON.stringify({ rows: ["r1"], cols: ["a"], cells: { "r1:a": { input: "1" }, "zz:a": { input: "orfana" } } }),
    });
    expect(vi.mocked(noteRepo.update).mock.calls.at(-1)![1]).toEqual({
      content: '{"v":1,"rows":["r1"],"cols":["a"],"cells":{"r1:a":{"input":"1"}},"colWidths":{}}',
    });

    vi.mocked(noteRepo.update).mockClear();
    for (const rotto of ["non json", '{"rows":[],"cols":["a"]}', "<p>testo</p>"]) {
      await expect(updateNote(author, "n1", { content: rotto })).rejects.toBeInstanceOf(ValidationError);
    }
    expect(noteRepo.update).not.toHaveBeenCalled();
  });
});

describe("updateNote", () => {
  it("l'autore può modificare la propria nota (anche privata)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note());
    vi.mocked(noteRepo.update).mockResolvedValue(note({ content: "Nuovo" }));
    const n = await updateNote(author, "n1", { content: "Nuovo" });
    expect(n.content).toBe("Nuovo");
  });

  it("owner può modificare una nota PUBBLICA altrui (manage)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ isPublic: true }));
    vi.mocked(noteRepo.update).mockResolvedValue(note({ isPublic: true }));
    await updateNote(owner, "n1", { content: "x" });
    expect(noteRepo.update).toHaveBeenCalled();
  });

  it("privacy vera: owner NON vede/modifica una nota PRIVATA altrui (NotFound)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ authorId: "a1", isPublic: false }));
    await expect(
      updateNote(owner, "n1", { content: "x" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.update).not.toHaveBeenCalled();
  });

  it("un member non autore non può modificare una nota pubblica altrui (PermissionDenied)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ authorId: "a1", isPublic: true }));
    await expect(
      updateNote(member, "n1", { content: "x" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("un utente autorizzato (allowedViewer) può co-modificare una nota privata", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "a1", isPublic: false, allowedViewerIds: ["m1"] }),
    );
    vi.mocked(noteRepo.update).mockResolvedValue(note());
    await updateNote(member, "n1", { content: "x" });
    expect(noteRepo.update).toHaveBeenCalled();
  });

  // Fissa/colore passano dallo stesso gate di canEditNote: nessuna regola di
  // permesso nuova, solo un altro campo nello stesso update.
  it("pin e colore seguono lo stesso percorso di permesso di updateNote", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ authorId: author.id }));
    vi.mocked(noteRepo.update).mockResolvedValue(note({ pinned: true, color: "amber" }));
    const n = await updateNote(author, "n1", { pinned: true, color: "amber" });
    expect(n).toMatchObject({ pinned: true, color: "amber" });
    expect(noteRepo.update).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ pinned: true, color: "amber" }),
    );
  });
});

describe("cestino", () => {
  it("l'autore può ripristinare la propria nota", async () => {
    vi.mocked(noteRepo.findDeletedById).mockResolvedValue(
      note({ deletedAt: new Date() }),
    );
    vi.mocked(noteRepo.restore).mockResolvedValue(note());
    await restoreNote(author, "n1");
    expect(noteRepo.restore).toHaveBeenCalledWith("n1");
  });

  it("un member non autore non può ripristinare una nota pubblica altrui", async () => {
    vi.mocked(noteRepo.findDeletedById).mockResolvedValue(
      note({ authorId: "a1", isPublic: true, deletedAt: new Date() }),
    );
    await expect(restoreNote(member, "n1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("privacy vera: una nota privata altrui nel cestino risulta NotFound", async () => {
    vi.mocked(noteRepo.findDeletedById).mockResolvedValue(
      note({ authorId: "a1", isPublic: false, deletedAt: new Date() }),
    );
    await expect(restoreNote(member, "n1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("nota non nel cestino: NotFound", async () => {
    vi.mocked(noteRepo.findDeletedById).mockResolvedValue(null);
    await expect(restoreNote(owner, "n1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("owner (manage) svuota le note visibili, member solo le proprie", async () => {
    vi.mocked(noteRepo.purgeDeleted).mockResolvedValue(3);
    const scope = { OR: [{ isPublic: true }] } as never;
    vi.mocked(noteRepo.visibilityWhere).mockReturnValue(scope);
    await emptyNoteTrash(owner);
    expect(noteRepo.purgeDeleted).toHaveBeenCalledWith(scope);
    await emptyNoteTrash(member);
    expect(noteRepo.purgeDeleted).toHaveBeenCalledWith({ authorId: "m1" });
  });
});

describe("reorderNotes", () => {
  it("utente inattivo non può riordinare", async () => {
    await expect(
      reorderNotes(inactive, { folderId: null, orderedIds: ["n1"] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("id di nota inesistente viene rifiutato", async () => {
    vi.mocked(noteRepo.existingIds).mockResolvedValue(new Set(["n1"]));
    await expect(
      reorderNotes(member, { folderId: null, orderedIds: ["n1", "does-not-exist"] }),
    ).rejects.toThrow();
    expect(noteRepo.reorder).not.toHaveBeenCalled();
  });

  it("qualsiasi utente attivo può riordinare/spostare note (non solo l'autore)", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1" }));
    vi.mocked(noteRepo.existingIds).mockResolvedValue(new Set(["n1", "n2"]));
    await reorderNotes(member, { folderId: "f1", orderedIds: ["n2", "n1"] });
    expect(noteRepo.reorder).toHaveBeenCalledWith("f1", ["n2", "n1"]);
  });

  it("nella board KB valida note e cartella sulla sezione KNOWLEDGE", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1", kind: "NOTE" }));
    await expect(
      reorderNotes(member, { folderId: "f1", orderedIds: ["n1"], kind: "KNOWLEDGE" }),
    ).rejects.toBeInstanceOf(ValidationError);

    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "kb1", kind: "KNOWLEDGE" }));
    vi.mocked(noteRepo.existingIds).mockResolvedValue(new Set(["n1"]));
    await reorderNotes(member, { folderId: "kb1", orderedIds: ["n1"], kind: "KNOWLEDGE" });
    expect(noteRepo.existingIds).toHaveBeenCalledWith(member.id, ["n1"], "KNOWLEDGE");
    expect(noteRepo.reorder).toHaveBeenCalledWith("kb1", ["n1"]);
  });
});

describe("moveNoteToFolder", () => {
  it("nota inesistente", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(null);
    await expect(
      moveNoteToFolder(member, { id: "n1", folderId: "f1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("sposta la nota (drag su una tile non ancora aperta)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ id: "n1", isPublic: true }));
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1" }));
    await moveNoteToFolder(member, { id: "n1", folderId: "f1" });
    expect(noteRepo.moveToFolder).toHaveBeenCalledWith("n1", "f1", "NOTE");
  });

  it("una voce di Knowledge Base si sposta solo in una cartella KB", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ id: "n1", kind: "KNOWLEDGE", isPublic: true }),
    );
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1", kind: "NOTE" }));
    await expect(
      moveNoteToFolder(member, { id: "n1", folderId: "f1" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(noteRepo.moveToFolder).not.toHaveBeenCalled();

    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "kb1", kind: "KNOWLEDGE" }));
    await moveNoteToFolder(member, { id: "n1", folderId: "kb1" });
    expect(noteRepo.moveToFolder).toHaveBeenCalledWith("n1", "kb1", "KNOWLEDGE");
  });

  it("non si sposta una nota privata che non si può vedere (NotFound)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ id: "n1", authorId: "a1", isPublic: false }),
    );
    await expect(
      moveNoteToFolder(member, { id: "n1", folderId: "f1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.moveToFolder).not.toHaveBeenCalled();
  });
});

describe("assignNoteClient", () => {
  it("nota inesistente", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(null);
    await expect(
      assignNoteClient(member, { id: "n1", clientId: "c1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cliente inesistente", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ id: "n1", isPublic: true }));
    vi.mocked(clientRepo.exists).mockResolvedValue(false);
    await expect(
      assignNoteClient(member, { id: "n1", clientId: "c1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.assignClient).not.toHaveBeenCalled();
  });

  it("assegna la nota al cliente (drag su una tile cliente)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ id: "n1", isPublic: true }));
    vi.mocked(clientRepo.exists).mockResolvedValue(true);
    await assignNoteClient(member, { id: "n1", clientId: "c1" });
    expect(noteRepo.assignClient).toHaveBeenCalledWith("n1", "c1");
  });
});

describe("assignNoteProject / unlinkNoteProject", () => {
  it("progetto inesistente", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ id: "n1", isPublic: true }));
    vi.mocked(projectRepo.exists).mockResolvedValue(false);
    await expect(
      assignNoteProject(member, { id: "n1", projectId: "p1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.assignProject).not.toHaveBeenCalled();
  });

  it("assegna il progetto senza toccare cartella/cliente (non mutuamente esclusivi)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ id: "n1", isPublic: true, clientId: "c1" }),
    );
    vi.mocked(projectRepo.exists).mockResolvedValue(true);
    await assignNoteProject(member, { id: "n1", projectId: "p1" });
    expect(noteRepo.assignProject).toHaveBeenCalledWith("n1", "p1");
  });

  it("toglie il progetto da una nota", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ id: "n1", isPublic: true, projectId: "p1" }),
    );
    await unlinkNoteProject(member, { id: "n1" });
    expect(noteRepo.unlinkProject).toHaveBeenCalledWith("n1");
  });
});

describe("assignNoteTask", () => {
  it("nota inesistente", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(null);
    await expect(
      assignNoteTask(member, { id: "n1", taskId: "t1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("privacy vera: una nota o un task privati altrui restano NotFound, per entityType", async () => {
    // entityType "nota": la nota stessa è privata e altrui.
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ id: "n1", authorId: "a1", isPublic: false }),
    );
    await expect(
      assignNoteTask(member, { id: "n1", taskId: "t1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.addTask).not.toHaveBeenCalled();

    // entityType "task": la nota è pubblica, ma il task da collegare è privato altrui.
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ id: "n1", isPublic: true }));
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "someone-else" }));
    await expect(
      assignNoteTask(member, { id: "n1", taskId: "t1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.addTask).not.toHaveBeenCalled();
  });

  it("task inesistente", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ id: "n1", isPublic: true }));
    vi.mocked(taskRepo.findById).mockResolvedValue(null);
    await expect(
      assignNoteTask(member, { id: "n1", taskId: "t1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.addTask).not.toHaveBeenCalled();
  });

  it("collega la nota esistente a un task in più", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ id: "n1", isPublic: true }));
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    await assignNoteTask(member, { id: "n1", taskId: "t1" });
    expect(noteRepo.addTask).toHaveBeenCalledWith("n1", "t1");
  });
});

describe("unlinkNoteTask", () => {
  it("nota inesistente", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(null);
    await expect(
      unlinkNoteTask(member, { id: "n1", taskId: "t1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("scollega la nota da UN task, senza toccare gli altri suoi collegamenti", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ id: "n1", isPublic: true }));
    await unlinkNoteTask(member, { id: "n1", taskId: "t1" });
    expect(noteRepo.removeTask).toHaveBeenCalledWith("n1", "t1");
  });
});

describe("getNoteCountsByFolder / getNoteCountsByClient", () => {
  it("chi non ha nemmeno la lettura non ottiene i conteggi (stesso gate della lista)", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { notes: "none" } };
    await expect(getNoteCountsByFolder(senzaAccesso)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getNoteCountsByClient(senzaAccesso)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("i conteggi sono chiesti (e restituiti) per l'utente corrente", async () => {
    vi.mocked(noteRepo.countByFolder).mockResolvedValue({ f1: 3, "": 1 });
    vi.mocked(noteRepo.countByClient).mockResolvedValue({ c1: 2 });
    await expect(getNoteCountsByFolder(member)).resolves.toEqual({ f1: 3, "": 1 });
    expect(noteRepo.countByFolder).toHaveBeenCalledWith(member.id, "NOTE");
    await expect(getNoteCountsByClient(member)).resolves.toEqual({ c1: 2 });
    expect(noteRepo.countByClient).toHaveBeenCalledWith(member.id, "NOTE");
  });

  // I due tab della scheda cliente contano elenchi distinti: sommarli darebbe
  // un badge che non corrisponde a nessuna delle due liste.
  it("i conteggi per cliente si possono chiedere per sezione (tab Knowledge Base)", async () => {
    vi.mocked(noteRepo.countByClient).mockResolvedValue({ c1: 5 });
    await getNoteCountsByClient(member, "KNOWLEDGE");
    expect(noteRepo.countByClient).toHaveBeenCalledWith(member.id, "KNOWLEDGE");
  });
});

describe("listNotes / listFolderNotes / listDeletedNotes", () => {
  it("chi non ha nemmeno la lettura non ne elenca", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { notes: "none" } };
    await expect(listNotes(senzaAccesso, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listFolderNotes(senzaAccesso, null)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listDeletedNotes(senzaAccesso, {})).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("l'elenco è sempre filtrato per l'utente corrente (privacy vera nel repository)", async () => {
    vi.mocked(noteRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listNotes(member, {});
    expect(noteRepo.list).toHaveBeenCalledWith(member.id, expect.anything());
  });

  // Il default di sezione è ciò che tiene la Knowledge Base fuori da TUTTE le
  // viste storiche (board, note recenti, sezioni cliente/progetto) senza
  // toccarne i call site: chi non chiede niente vede solo le note operative.
  it("una query senza kind elenca solo le note operative (la KB resta fuori)", async () => {
    vi.mocked(noteRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listNotes(member, {});
    expect(noteRepo.list).toHaveBeenCalledWith(
      member.id,
      expect.objectContaining({ kind: "NOTE" }),
    );

    vi.mocked(noteRepo.listInFolder).mockResolvedValue([]);
    await listFolderNotes(member, null);
    expect(noteRepo.listInFolder).toHaveBeenCalledWith(
      member.id,
      null,
      expect.objectContaining({ kind: "NOTE" }),
    );

    await listNotes(member, { kind: "KNOWLEDGE" });
    expect(noteRepo.list).toHaveBeenLastCalledWith(
      member.id,
      expect.objectContaining({ kind: "KNOWLEDGE" }),
    );
  });

  it("le note di una cartella sono chieste per l'utente corrente (default: ordinata per aggiornamento)", async () => {
    vi.mocked(noteRepo.listInFolder).mockResolvedValue([]);
    await listFolderNotes(member, "f1");
    expect(noteRepo.listInFolder).toHaveBeenCalledWith(member.id, "f1", {
      sort: "updated",
      kind: "NOTE",
    });
  });

  it("la radice della board è folderId null, non una stringa vuota", async () => {
    vi.mocked(noteRepo.listInFolder).mockResolvedValue([]);
    await listFolderNotes(member, null);
    expect(noteRepo.listInFolder).toHaveBeenCalledWith(member.id, null, {
      sort: "updated",
      kind: "NOTE",
    });
  });

  it("sort e q (barra di ricerca dell'albero) passano al repository", async () => {
    vi.mocked(noteRepo.listInFolder).mockResolvedValue([]);
    await listFolderNotes(member, "f1", { sort: "title", q: "fattura" });
    expect(noteRepo.listInFolder).toHaveBeenCalledWith(member.id, "f1", {
      sort: "title",
      q: "fattura",
      kind: "NOTE",
    });
  });

  it("il cestino è per utente", async () => {
    vi.mocked(noteRepo.listDeleted).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listDeletedNotes(member, undefined);
    expect(noteRepo.listDeleted).toHaveBeenCalledWith(member.id, expect.anything());
  });
});

describe("searchNotesForLink", () => {
  it("senza accesso al modulo note il picker [[ non cerca", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { notes: "none" } };
    await expect(searchNotesForLink(senzaAccesso, { q: "acme" })).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(noteRepo.searchTitles).not.toHaveBeenCalled();
  });

  it("basta la lettura: cerca nel perimetro dell'attore, in entrambe le sezioni se kind manca", async () => {
    vi.mocked(noteRepo.searchTitles).mockResolvedValue([{ id: "n1", title: "Kickoff", kind: "KNOWLEDGE" }]);
    const lettore: AuthUser = { ...member, moduleAccess: { notes: "read" } };

    const res = await searchNotesForLink(lettore, { q: "  kick  " });

    expect(noteRepo.searchTitles).toHaveBeenCalledWith("m1", { q: "kick", kind: undefined, take: 8 });
    expect(res).toEqual([{ id: "n1", title: "Kickoff", kind: "KNOWLEDGE" }]);
  });
});

describe("searchNotesForTaskPicker", () => {
  it("chi non può creare note non cerca nemmeno dal picker", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { notes: "read" } };
    await expect(
      searchNotesForTaskPicker(senzaAccesso, { q: "acme" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(noteRepo.searchForPicker).not.toHaveBeenCalled();
  });

  // Il cuore della ricerca "arricchita": cliente e progetto sono FK libere,
  // quindi il match per nome passa dagli id risolti prima — se non arrivassero
  // al repository, cercare "Acme" non troverebbe le note di quel cliente.
  it("gli id di cliente/progetto risolti dal nome arrivano al repository", async () => {
    vi.mocked(clientRepo.idsByNameSearch).mockResolvedValue(["c1"]);
    vi.mocked(projectRepo.idsByNameSearch).mockResolvedValue(["p1", "p2"]);
    vi.mocked(noteRepo.searchForPicker).mockResolvedValue([]);
    vi.mocked(clientRepo.namesByIds).mockResolvedValue(new Map());
    vi.mocked(projectRepo.namesByIds).mockResolvedValue(new Map());

    await searchNotesForTaskPicker(member, { q: "acme" });

    expect(noteRepo.searchForPicker).toHaveBeenCalledWith(member.id, {
      q: "acme",
      clientIds: ["c1"],
      projectIds: ["p1", "p2"],
      take: 8,
      // Il picker collega note operative a un task: niente voci di Knowledge Base.
      kind: "NOTE",
    });
  });

  it("i risultati portano i nomi di cliente e progetto, null quando la nota non li ha", async () => {
    vi.mocked(clientRepo.idsByNameSearch).mockResolvedValue([]);
    vi.mocked(projectRepo.idsByNameSearch).mockResolvedValue([]);
    vi.mocked(noteRepo.searchForPicker).mockResolvedValue([
      note({ id: "n1", title: "Kickoff", clientId: "c1", projectId: "p1" }),
      note({ id: "n2", title: "Appunti" }),
    ]);
    vi.mocked(clientRepo.namesByIds).mockResolvedValue(new Map([["c1", "Acme Srl"]]));
    vi.mocked(projectRepo.namesByIds).mockResolvedValue(new Map([["p1", "Sito vetrina"]]));

    await expect(searchNotesForTaskPicker(member, { q: "kick" })).resolves.toEqual([
      {
        id: "n1",
        title: "Kickoff",
        type: "TEXT",
        content: "Ciao",
        clientId: "c1",
        clientName: "Acme Srl",
        projectId: "p1",
        projectName: "Sito vetrina",
      },
      {
        id: "n2",
        title: "Appunti",
        type: "TEXT",
        content: "Ciao",
        clientId: null,
        clientName: null,
        projectId: null,
        projectName: null,
      },
    ]);
  });
});

describe("getNote", () => {
  it("nota inesistente → NotFound", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(null);
    await expect(getNote(member, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("nota privata altrui → NotFound (non Forbidden: non ne rivela l'esistenza)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: false, allowedViewerIds: [] }),
    );
    await expect(getNote(member, "n1")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("privacy vera: nemmeno owner legge una nota privata altrui", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: false, allowedViewerIds: [] }),
    );
    await expect(getNote(owner, "n1")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("l'invitato legge la nota privata condivisa con lui", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: false, allowedViewerIds: [member.id] }),
    );
    await expect(getNote(member, "n1")).resolves.toMatchObject({ id: "n1" });
  });
});

describe("deleteNote", () => {
  it("nota privata altrui → NotFound, nessuna cancellazione", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: false, allowedViewerIds: [] }),
    );
    await expect(deleteNote(member, "n1")).rejects.toBeInstanceOf(NotFoundError);
    expect(noteRepo.softDelete).not.toHaveBeenCalled();
  });

  it("nota pubblica altrui: senza 'manage' non si cancella", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: true, allowedViewerIds: [] }),
    );
    await expect(deleteNote(member, "n1")).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(noteRepo.softDelete).not.toHaveBeenCalled();
  });

  it("l'autore cancella la propria nota (soft delete)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ authorId: member.id }));
    await deleteNote(member, "n1");
    expect(noteRepo.softDelete).toHaveBeenCalledWith("n1");
  });

  it("l'invitato può cancellare (condivisione = accesso in scrittura)", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: false, allowedViewerIds: [member.id] }),
    );
    await deleteNote(member, "n1");
    expect(noteRepo.softDelete).toHaveBeenCalledWith("n1");
  });
});

describe("setNoteVisibility", () => {
  it("solo il creatore cambia la condivisione: l'invitato no", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: false, allowedViewerIds: [member.id] }),
    );
    await expect(
      setNoteVisibility(member, "n1", { isPublic: true, allowedViewerIds: [] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(noteRepo.setVisibility).not.toHaveBeenCalled();
  });

  it("nemmeno owner cambia la visibilità di una nota pubblica altrui", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: true, allowedViewerIds: [] }),
    );
    await expect(
      setNoteVisibility(owner, "n1", { isPublic: false, allowedViewerIds: [] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("nota privata altrui → NotFound prima ancora del controllo sul creatore", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ authorId: "altro", isPublic: false, allowedViewerIds: [] }),
    );
    await expect(
      setNoteVisibility(member, "n1", { isPublic: true, allowedViewerIds: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("il creatore condivide la nota con utenti specifici", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ authorId: member.id }));
    vi.mocked(noteRepo.setVisibility).mockResolvedValue(
      note({ authorId: member.id, allowedViewerIds: ["u2"] }),
    );
    await setNoteVisibility(member, "n1", { isPublic: false, allowedViewerIds: ["u2"] });
    expect(noteRepo.setVisibility).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ isPublic: false, allowedViewerIds: ["u2"] }),
    );
  });
});

/**
 * L'audit deve dire chi ha fatto cosa su quale nota — da qualunque canale, il
 * connettore MCP compreso — senza diventare una seconda copia dei contenuti:
 * le note hanno privacy vera, l'audit lo legge chi ha `audit:read`, e i due
 * insiemi non coincidono.
 */
describe("audit delle note", () => {
  const SEGRETO = "Contenuto riservato della nota";

  it.each([
    [
      "creazione",
      async () => {
        vi.mocked(noteRepo.create).mockResolvedValue(
          note({ authorId: "a1", title: "Titolo riservato", content: SEGRETO }),
        );
        await createNote(author, { content: SEGRETO, title: "Titolo riservato" });
      },
      "note.created",
    ],
    [
      "modifica",
      async () => {
        vi.mocked(noteRepo.findById).mockResolvedValue(note({ content: SEGRETO }));
        vi.mocked(noteRepo.update).mockResolvedValue(
          note({ title: "Titolo riservato", content: SEGRETO }),
        );
        await updateNote(author, "n1", { content: SEGRETO });
      },
      "note.updated",
    ],
    [
      "eliminazione",
      async () => {
        vi.mocked(noteRepo.findById).mockResolvedValue(
          note({ title: "Titolo riservato", content: SEGRETO }),
        );
        await deleteNote(author, "n1");
      },
      "note.deleted",
    ],
  ])("la %s lascia una entry che non contiene titolo né contenuto", async (_caso, azione, action) => {
    await azione();
    const entry = vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0];
    expect(entry).toMatchObject({ userId: author.id, action, entityType: "Note", entityId: "n1" });
    const serializzata = JSON.stringify(entry);
    expect(serializzata).not.toContain(SEGRETO);
    expect(serializzata).not.toContain("Titolo riservato");
  });

  it("la modifica registra i NOMI dei campi toccati: senza, l'entry sembrerebbe vuota", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note());
    vi.mocked(noteRepo.update).mockResolvedValue(note({ title: "Nuovo titolo" }));
    await updateNote(author, "n1", { title: "Nuovo titolo" });
    expect(vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0].after).toMatchObject({
      campi: ["title"],
    });
  });

  it("cambiare chi vede la nota è tracciato come cambio di permessi", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ isPublic: false }));
    vi.mocked(noteRepo.setVisibility).mockResolvedValue(note({ isPublic: true }));
    await setNoteVisibility(author, "n1", { isPublic: true, allowedViewerIds: [] });
    expect(vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0]).toMatchObject({
      action: "note.visibility_changed",
      before: { isPublic: false },
      after: { isPublic: true },
    });
  });
});

describe("duplicateNote", () => {
  function attachment(over: Partial<AttachmentRecord> = {}): AttachmentRecord {
    return {
      id: "att-old",
      organizationId: DEFAULT_ORGANIZATION_ID,
      entityType: "note",
      entityId: "n1",
      fileName: "foto.png",
      storageBackend: "s3",
      storageKey: "note/old.png",
      fileSize: 10,
      mimeType: "image/png",
      uploadedById: "a1",
      folderId: null,
      clientId: null,
      createdAt: new Date(),
      deletedAt: null,
      ...over,
    };
  }

  function storage() {
    const provider = {
      backend: "s3" as const,
      get: vi.fn().mockResolvedValue(Buffer.from("png")),
      put: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      putStream: vi.fn().mockResolvedValue(undefined),
      getStream: vi.fn(),
      getUrl: vi.fn(),
      presignGet: vi.fn(),
      listKeys: vi.fn(),
      deleteMany: vi.fn(),
      createMultipart: vi.fn(),
      presignPart: vi.fn(),
      completeMultipart: vi.fn(),
      abortMultipart: vi.fn(),
    };
    vi.mocked(createStorageProvider).mockReturnValue(provider as StorageProvider);
    vi.mocked(generateStorageKey).mockReturnValue("note/new.png");
    return provider;
  }

  // Il repository vero esegue buildContent con gli id nati in transazione:
  // qui lo si simula con una mappa fissa, per provare la riscrittura.
  function duplicateResolvesWith(idMap: Map<string, string>) {
    vi.mocked(noteRepo.createDuplicate).mockImplementation(async (args) =>
      note({ ...args.data, id: "copy", content: args.buildContent(idMap) } as Partial<NoteData>),
    );
  }

  it("una nota privata non visibile all'attore è NotFound, senza toccare lo storage", async () => {
    const provider = storage();
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ authorId: "a1", isPublic: false }));
    await expect(duplicateNote(member, "n1")).rejects.toBeInstanceOf(NotFoundError);
    expect(provider.put).not.toHaveBeenCalled();
    expect(noteRepo.createDuplicate).not.toHaveBeenCalled();
  });

  it("richiede il permesso di creare note", async () => {
    await expect(duplicateNote(inactive, "n1")).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("la copia è di chi duplica, eredita il pubblico dell'originale e non ri-notifica le mention", async () => {
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({
        authorId: "a1",
        title: "Verbale",
        content: '<p>ciao <span data-mention="u9">@Ugo</span></p>',
        isPublic: false,
        allowedViewerIds: ["m1", "u9"],
        pinned: true,
      }),
    );
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([]);
    duplicateResolvesWith(new Map());

    await duplicateNote(member, "n1");

    const args = vi.mocked(noteRepo.createDuplicate).mock.calls[0][0];
    expect(args.data).toMatchObject({ authorId: "m1", title: "Verbale (copia)", isPublic: false });
    expect(args.data).not.toHaveProperty("pinned");
    expect(new Set(args.data.allowedViewerIds as string[])).toEqual(new Set(["u9", "a1"]));
    expect(notifyUsers).not.toHaveBeenCalled();
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "note.duplicated",
        entityId: "copy",
        after: expect.objectContaining({ sourceId: "n1" }),
      }),
    );
  });

  it("copia i file degli allegati con chiavi nuove e riscrive i riferimenti nel contenuto", async () => {
    const provider = storage();
    vi.mocked(noteRepo.findById).mockResolvedValue(
      note({ isPublic: true, content: '<img src="/api/v1/attachments/att-old/preview">' }),
    );
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([attachment()]);
    duplicateResolvesWith(new Map([["att-old", "att-new"]]));

    const copy = await duplicateNote(member, "n1");

    expect(provider.get).toHaveBeenCalledWith("note/old.png");
    expect(provider.put).toHaveBeenCalledWith("note/new.png", expect.any(Buffer), "image/png");
    expect(vi.mocked(noteRepo.createDuplicate).mock.calls[0][0].attachments).toEqual([
      expect.objectContaining({ sourceId: "att-old", storageKey: "note/new.png" }),
    ]);
    expect(copy.content).toBe('<img src="/api/v1/attachments/att-new/preview">');
  });

  it("controlla la quota sulla somma dei byte prima di copiare e la invalida dopo", async () => {
    const provider = storage();
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ isPublic: true }));
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([
      attachment({ id: "a", fileSize: 10 }),
      attachment({ id: "b", fileSize: 32 }),
    ]);
    duplicateResolvesWith(new Map());

    await duplicateNote(member, "n1");

    expect(assertStorageAvailable).toHaveBeenCalledWith("org-test", 42);
    expect(provider.put).toHaveBeenCalledTimes(2);
    expect(invalidateStorageUsed).toHaveBeenCalledWith("org-test");
  });

  it("oltre la quota non copia nulla", async () => {
    const provider = storage();
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ isPublic: true }));
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([attachment()]);
    vi.mocked(assertStorageAvailable).mockRejectedValueOnce(new StorageLimitError(1, 2, 10, "member"));

    await expect(duplicateNote(member, "n1")).rejects.toBeInstanceOf(StorageLimitError);
    expect(provider.put).not.toHaveBeenCalled();
    expect(noteRepo.createDuplicate).not.toHaveBeenCalled();
  });

  it("se la transazione fallisce, cancella i file già copiati", async () => {
    const provider = storage();
    vi.mocked(noteRepo.findById).mockResolvedValue(note({ isPublic: true }));
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([attachment()]);
    vi.mocked(noteRepo.createDuplicate).mockRejectedValue(new Error("db giù"));

    await expect(duplicateNote(member, "n1")).rejects.toThrow("db giù");
    expect(provider.delete).toHaveBeenCalledWith("note/new.png");
  });
});

describe("duplicateTitle", () => {
  it.each([
    ["Verbale", "Verbale (copia)"],
    [null, "Nota senza titolo (copia)"],
    ["x".repeat(200), `${"x".repeat(192)} (copia)`],
  ])("%s → %s", (title, expected) => {
    expect(duplicateTitle(title)).toBe(expected);
  });
});

describe("remapAttachmentIds", () => {
  const idMap = new Map([["old", "new"]]);
  it.each([
    [
      "TEXT: URL preview e download",
      "TEXT" as const,
      '<img src="/api/v1/attachments/old/preview"><a href="/api/v1/attachments/old/download">f</a>',
      '<img src="/api/v1/attachments/new/preview"><a href="/api/v1/attachments/new/download">f</a>',
    ],
    [
      "CANVAS: mappa files dell'envelope",
      "CANVAS" as const,
      JSON.stringify({ elements: [], files: { f1: { attachmentId: "old", mimeType: "image/png" } } }),
      JSON.stringify({ elements: [], files: { f1: { attachmentId: "new", mimeType: "image/png" } } }),
    ],
    ["CANVAS: array legacy senza immagini", "CANVAS" as const, "[]", "[]"],
    ["CANVAS: JSON illeggibile", "CANVAS" as const, "{rotto", "{rotto"],
  ])("%s", (_label, type, content, expected) => {
    expect(remapAttachmentIds(content, type, idMap)).toBe(expected);
  });
});
