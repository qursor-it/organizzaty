import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ClientStatus,
  ClientType,
  ProjectStatus,
  Role,
  TaskPriority,
  TaskStatus,
} from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import type { TaskData } from "@/modules/tasks/task.types";
import type { ProjectData } from "@/modules/projects/project.types";
import type { ClientWithContacts } from "@/modules/clients/client.types";

vi.mock("./comment.repository");
vi.mock("@/modules/tasks/task.repository");
vi.mock("@/modules/projects/project.repository");
vi.mock("@/modules/clients/client.repository");
vi.mock("@/modules/candidates/candidate.repository");
vi.mock("@/modules/notifications/notification.service", () => ({ notifyUsers: vi.fn() }));

import * as commentRepo from "./comment.repository";
import * as taskRepo from "@/modules/tasks/task.repository";
import * as projectRepo from "@/modules/projects/project.repository";
import * as clientRepo from "@/modules/clients/client.repository";
import * as candidateRepo from "@/modules/candidates/candidate.repository";
import type { CandidateData } from "@/modules/candidates/candidate.types";
import { notifyUsers } from "@/modules/notifications/notification.service";
import { createComment, deleteComment, listComments } from "./comment.service";
import type { CommentData } from "./comment.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

beforeEach(() => vi.clearAllMocks());

function comment(over: Partial<CommentData> = {}): CommentData {
  return {
    id: "c1",
    entityType: "task",
    entityId: "t1",
    authorId: "m1",
    authorName: null,
    body: "ok",
    createdAt: new Date(),
    ...over,
  };
}

function task(over: Partial<TaskData> = {}): TaskData {
  return {
    id: "t1",
    clientId: null,
    projectId: null,
    assignedToId: null,
    ownerId: null,
    workspaceId: null,
    columnId: null,
    code: "HUB-1",
    externalId: null,
    title: "Fare cosa",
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

function project(over: Partial<ProjectData> = {}): ProjectData {
  return {
    id: "p1",
    clientId: "c1",
    name: "Progetto",
    description: null,
    status: ProjectStatus.active,
    startDate: null,
    endDate: null,
    estimatedHours: null,
    actualHours: 0,
    billedHours: 0,
    budgetAmount: null,
    currency: "EUR",
    quoteId: null,
    managerId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

function client(over: Partial<ClientWithContacts> = {}): ClientWithContacts {
  return {
    id: "cl1",
    organizationId: DEFAULT_ORGANIZATION_ID,
    name: "Cliente SRL",
    type: ClientType.company,
    status: ClientStatus.active,
    primaryEmail: null,
    phone: null,
    website: null,
    vatNumber: null,
    taxCode: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    postalCode: null,
    province: null,
    country: "IT",
    notes: null,
    logoAttachmentId: null,
    createdById: null,
    updatedById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    contacts: [],
    ...over,
  };
}

describe("createComment", () => {
  it("crea con l'autore corrente", async () => {
    vi.mocked(commentRepo.create).mockResolvedValue(comment({ body: "ok" }));
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    await createComment(member, { entityType: "task", entityId: "t1", body: "ok" });
    expect(commentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ authorId: "m1", entityId: "t1" }),
    );
  });

  it("mention nel corpo → evento mention con gli id estratti e actorUserId dell'autore", async () => {
    const body =
      '<p>Ciao <span data-type="mention" data-id="u2">@Anna</span></p>';
    vi.mocked(commentRepo.create).mockResolvedValue(
      comment({ entityType: "task", entityId: "t1", body }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", assignedToId: null }));

    await createComment(member, { entityType: "task", entityId: "t1", body });

    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "mention",
        entityType: "task",
        entityId: "t1",
        mentionedUserIds: ["u2"],
        actorUserId: "m1",
      }),
      { actorId: "m1" },
    );
  });

  it("commento su task assegnato ad altri (senza mention) → evento task_comment con snippet", async () => {
    const body = "<p>Ho fatto una cosa</p>";
    vi.mocked(commentRepo.create).mockResolvedValue(
      comment({ id: "c9", entityType: "task", entityId: "t1", body }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ id: "t1", code: "HUB-1", title: "Fare cosa", assignedToId: "m2" }),
    );

    await createComment(member, { entityType: "task", entityId: "t1", body });

    expect(notifyUsers).toHaveBeenCalledTimes(1);
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "task_comment",
        taskId: "t1",
        taskTitle: "Fare cosa",
        taskCode: "HUB-1",
        commentId: "c9",
        snippet: "Ho fatto una cosa",
        assignedToUserId: "m2",
        authorUserId: "m1",
      }),
      { actorId: "m1" },
    );
  });

  it("assegnatario anche menzionato → SOLO evento mention (niente doppia notifica)", async () => {
    const body = '<p><span data-type="mention" data-id="m2">@Assegnatario</span></p>';
    vi.mocked(commentRepo.create).mockResolvedValue(
      comment({ entityType: "task", entityId: "t1", body }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", assignedToId: "m2" }));

    await createComment(member, { entityType: "task", entityId: "t1", body });

    expect(notifyUsers).toHaveBeenCalledTimes(1);
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "mention", mentionedUserIds: ["m2"] }),
      { actorId: "m1" },
    );
  });

  it("assegnatario = autore del commento → nessun evento task_comment (auto-commento)", async () => {
    const body = "<p>Nota per me stesso</p>";
    vi.mocked(commentRepo.create).mockResolvedValue(
      comment({ entityType: "task", entityId: "t1", body, authorId: "m1" }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", assignedToId: "m1" }));

    await createComment(member, { entityType: "task", entityId: "t1", body });

    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("self-mention/attore passati come actorId — l'esclusione dai destinatari è delegata a notifyUsers", async () => {
    const body = '<p><span data-type="mention" data-id="m1">@me</span></p>';
    vi.mocked(commentRepo.create).mockResolvedValue(
      comment({ entityType: "task", entityId: "t1", body, authorId: "m1" }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", assignedToId: null }));

    await createComment(member, { entityType: "task", entityId: "t1", body });

    // comment.service non filtra da sé l'auto-mention: passa mentionedUserIds
    // grezzo + actorId, ed è notifyUsers (Fase 1-2, testato lì) a escludere
    // l'attore dai destinatari finali.
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "mention", mentionedUserIds: ["m1"], actorUserId: "m1" }),
      { actorId: "m1" },
    );
  });

  it("mention su un commento a un progetto → entityType/URL di progetto", async () => {
    const body = '<p><span data-type="mention" data-id="u2">@Anna</span></p>';
    vi.mocked(commentRepo.create).mockResolvedValue(
      comment({ id: "c2", entityType: "project", entityId: "p1", body }),
    );
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ id: "p1", name: "Sito web" }));

    await createComment(member, { entityType: "project", entityId: "p1", body });

    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "mention",
        entityType: "project",
        entityId: "p1",
        entityLabel: "Sito web",
        url: expect.stringContaining("/dashboard/progetti/p1#comment-c2"),
      }),
      { actorId: "m1" },
    );
  });

  it("mention su un commento a un cliente → entityType/URL di cliente", async () => {
    const body = '<p><span data-type="mention" data-id="u2">@Anna</span></p>';
    vi.mocked(commentRepo.create).mockResolvedValue(
      comment({ id: "c3", entityType: "client", entityId: "cl1", body }),
    );
    vi.mocked(clientRepo.findById).mockResolvedValue(client({ id: "cl1", name: "Acme SRL" }));

    await createComment(member, { entityType: "client", entityId: "cl1", body });

    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "mention",
        entityType: "client",
        entityId: "cl1",
        entityLabel: "Acme SRL",
        url: expect.stringContaining("/dashboard/clienti/cl1#comment-c3"),
      }),
      { actorId: "m1" },
    );
  });

  it("nessuna mention e nessun assegnatario → notifyUsers non chiamato", async () => {
    const body = "<p>Solo testo</p>";
    vi.mocked(commentRepo.create).mockResolvedValue(
      comment({ entityType: "task", entityId: "t1", body }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", assignedToId: null }));

    await createComment(member, { entityType: "task", entityId: "t1", body });

    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("il commento resta creato anche se notifyUsers fallisce (best-effort)", async () => {
    const body = '<p><span data-type="mention" data-id="u2">@Anna</span></p>';
    const created = comment({ entityType: "task", entityId: "t1", body });
    vi.mocked(commentRepo.create).mockResolvedValue(created);
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", assignedToId: null }));
    vi.mocked(notifyUsers).mockRejectedValueOnce(new Error("boom"));

    const result = await createComment(member, { entityType: "task", entityId: "t1", body });

    expect(result).toEqual(created);
  });

  it("commentare un task inesistente → NotFound", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(null);
    await expect(
      createComment(member, { entityType: "task", entityId: "tX", body: "<p>x</p>" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(commentRepo.create).not.toHaveBeenCalled();
  });

  it("errore nel controllo d'accesso all'entità → commento NON creato (fail-closed)", async () => {
    vi.mocked(taskRepo.findById).mockRejectedValue(new Error("db down"));
    await expect(
      createComment(member, { entityType: "task", entityId: "t1", body: "<p>x</p>" }),
    ).rejects.toThrow("db down");
    expect(commentRepo.create).not.toHaveBeenCalled();
  });
});

describe("listComments (autorizzazione per-entità)", () => {
  it("member vede i commenti di un task pubblico", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", ownerId: null }));
    vi.mocked(commentRepo.listForEntity).mockResolvedValue([comment()]);
    const list = await listComments(member, { entityType: "task", entityId: "t1" });
    expect(list).toHaveLength(1);
  });

  it("member NON accede ai commenti/non può commentare un task privato altrui → NotFound, nessuna scrittura", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", ownerId: "o2" }));
    await expect(
      listComments(member, { entityType: "task", entityId: "t1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(commentRepo.listForEntity).not.toHaveBeenCalled();

    await expect(
      createComment(member, { entityType: "task", entityId: "t1", body: "<p>x</p>" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(commentRepo.create).not.toHaveBeenCalled();
  });

  it("candidato: le note dei colleghi solo a chi ha il modulo colloqui", async () => {
    vi.mocked(candidateRepo.findById).mockResolvedValue({ id: "c9" } as CandidateData);
    vi.mocked(commentRepo.listForEntity).mockResolvedValue([]);
    await expect(
      listComments(member, { entityType: "candidate", entityId: "c9" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      listComments({ ...member, moduleAccess: { candidates: "read" } }, { entityType: "candidate", entityId: "c9" }),
    ).resolves.toEqual([]);
  });

  it("owner legge i commenti di un task privato altrui (bypass manage)", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ id: "t1", ownerId: "o2" }));
    vi.mocked(commentRepo.listForEntity).mockResolvedValue([]);
    await expect(
      listComments(owner, { entityType: "task", entityId: "t1" }),
    ).resolves.toEqual([]);
  });
});

describe("deleteComment", () => {
  it("inesistente → NotFound", async () => {
    vi.mocked(commentRepo.findById).mockResolvedValue(null);
    await expect(deleteComment(member, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("un member non può cancellare il commento altrui", async () => {
    vi.mocked(commentRepo.findById).mockResolvedValue({ id: "c1", authorId: "other" });
    await expect(deleteComment(member, "c1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("l'autore cancella il proprio", async () => {
    vi.mocked(commentRepo.findById).mockResolvedValue({ id: "c1", authorId: "m1" });
    await deleteComment(member, "c1");
    expect(commentRepo.softDelete).toHaveBeenCalledWith("c1");
  });

  it("owner cancella qualsiasi", async () => {
    vi.mocked(commentRepo.findById).mockResolvedValue({ id: "c1", authorId: "other" });
    await deleteComment(owner, "c1");
    expect(commentRepo.softDelete).toHaveBeenCalledWith("c1");
  });
});
