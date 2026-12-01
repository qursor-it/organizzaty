import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProjectStatus, Role, TaskPriority, TaskStatus, TaskType } from "@/generated/prisma/client";
import { dayKeyInTz, mondayKeyOf } from "@/lib/datetime";
import {
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./task.repository");
vi.mock("@/modules/kanban-columns/kanban-column.repository");
vi.mock("@/modules/projects/project.repository");
vi.mock("@/modules/workspaces/workspace.repository");
vi.mock("@/modules/workspaces/workspace.service");
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
vi.mock("@/lib/collab/publish", () => ({ publishBoardChange: vi.fn() }));
vi.mock("@/modules/notifications/notification.service", () => ({ notifyUsers: vi.fn() }));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));
vi.mock("@/modules/settings/settings.repository", () => ({
  reserveTaskCodeSequence: vi.fn(async () => 7),
}));
vi.mock("@/modules/settings/settings.service", () => ({
  getSettings: vi.fn().mockResolvedValue({ taskAutoArchiveDays: 0, taskStaleReminderDays: 0 }),
}));
// $transaction esegue subito il callback passando il mock stesso come tx.
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});

import * as taskRepo from "./task.repository";
import * as columnRepo from "@/modules/kanban-columns/kanban-column.repository";
import * as projectRepo from "@/modules/projects/project.repository";
import * as workspaceRepo from "@/modules/workspaces/workspace.repository";
import { createWorkspace } from "@/modules/workspaces/workspace.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import { notifyUsers } from "@/modules/notifications/notification.service";
import { writeAuditLog } from "@/modules/audit/audit.service";
import {
  addTimeEntry,
  archiveTask,
  archiveTaskManually,
  deleteTimeEntry,
  listArchivedTasks,
  listPersonalArchivedTasks,
  listPersonalBoardTasks,
  getProjectTaskStats,
  listProjectTasks,
  listTasks,
  listTimeEntries,
  reorderBoardTasks,
  unarchiveTask,
  createPlannerTask,
  createSubtask,
  createTask,
  deleteSubtask,
  getTask,
  listAllArchivedTasks,
  listBoardTasks,
  listPlannerTasks,
  listSubtasks,
  movePlannerTask,
  reorderSubtasks,
  restoreTask,
  updateSubtask,
  updateTask,
} from "./task.service";
import { taskDetailQuerySchema } from "./task.schema";
import { ConflictError } from "@/lib/errors";
import type { SubtaskData, TaskData } from "./task.types";
import type { ProjectData } from "@/modules/projects/project.types";
import type { WorkspaceData } from "@/modules/workspaces/workspace.types";
import type { KanbanColumnData } from "@/modules/kanban-columns/kanban-column.types";
import { publishBoardChange } from "@/lib/collab/publish";
import { getSettings } from "@/modules/settings/settings.service";
import type { AppSettingsData } from "@/modules/settings/settings.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
const other: AuthUser = { id: "m2", role: Role.member, isActive: true };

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

function column(over: Partial<KanbanColumnData> = {}): KanbanColumnData {
  return {
    id: "c1",
    workspaceId: "w1",
    name: "Da fare",
    sortOrder: 0,
    status: TaskStatus.todo,
    isCompletion: false,
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("createTask", () => {
  it("skipBoardPublish salta il bump SSE (il batch pubblica una volta sola)", async () => {
    vi.mocked(publishBoardChange).mockClear();
    vi.mocked(taskRepo.create).mockResolvedValue(task());
    await createTask(member, { title: "Batch" }, { skipBoardPublish: true });
    expect(publishBoardChange).not.toHaveBeenCalled();
    await createTask(member, { title: "Singolo" });
    expect(publishBoardChange).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["workspace con prefisso → KEY-n", { workspaceId: "w1" }, "QRSR", "QRSR-12"],
    ["workspace senza prefisso → TASK-n dal contatore dell'azienda", { workspaceId: "w1" }, null, "TASK-7"],
    ["nessun workspace → TASK-n dal contatore dell'azienda", {}, null, "TASK-7"],
  ])("codice alla creazione: %s", async (_label, extra, key, expected) => {
    vi.mocked(workspaceRepo.incrementTaskCount).mockResolvedValue({ key, taskCount: 12 });
    vi.mocked(taskRepo.create).mockResolvedValue(task());
    await createTask(owner, { title: "Con codice", ...extra });
    expect(vi.mocked(taskRepo.create).mock.calls[0][0].code).toBe(expected);
  });

  it("task senza progetto né cliente è valido (member)", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(task());
    const created = await createTask(member, { title: "Fare cosa" });
    expect(created.id).toBe("t1");
    expect(projectRepo.setActualHours).not.toHaveBeenCalled();
  });

  it("member non può assegnare ad altri", async () => {
    await expect(
      createTask(member, { title: "X", assignedToId: "u2" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("member può assegnare a sé stesso, ma non notifica (auto-assegnazione)", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(task({ assignedToId: "m1" }));
    const created = await createTask(member, { title: "X", assignedToId: "m1" });
    expect(created.assignedToId).toBe("m1");
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("owner che assegna un task pubblico ad altri notifica", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(task({ assignedToId: "m2" }));
    const created = await createTask(owner, { title: "X", assignedToId: "m2" });
    expect(created.assignedToId).toBe("m2");
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "task_assigned", assignedToUserId: "m2" }),
      { actorId: "o1" },
    );
  });

  it("creare un task privato già assegnato non notifica", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(
      task({ assignedToId: "m1", ownerId: "m1" }),
    );
    await createTask(member, { title: "X", assignedToId: "m1", isPrivate: true });
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("con progetto: ricalcola le ore del progetto", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(task({ projectId: "p1", actualHours: 3 }));
    vi.mocked(taskRepo.sumActualHours).mockResolvedValue(8);
    await createTask(owner, { title: "X", projectId: "p1", actualHours: 3 });
    expect(taskRepo.sumActualHours).toHaveBeenCalledWith("p1");
    expect(projectRepo.setActualHours).toHaveBeenCalledWith("p1", 8);
  });

  it("progetto di un altro cliente viene rifiutato", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(
      project({ id: "p1", clientId: "c-altro" }),
    );
    await expect(
      createTask(owner, { title: "X", projectId: "p1", clientId: "c1" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(taskRepo.create).not.toHaveBeenCalled();
  });

  it("riconosce [BUG] a inizio titolo: rimuove il tag e imposta type bug", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(
      task({ title: "Fix login", type: TaskType.bug }),
    );
    await createTask(member, { title: "[BUG] Fix login" });
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Fix login", type: TaskType.bug }),
      member.id,
      expect.anything(),
    );
  });

  it("riconosce [feat] minuscolo e imposta type feature", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(
      task({ title: "Dark mode", type: TaskType.feature }),
    );
    await createTask(member, { title: "[feat] Dark mode" });
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Dark mode", type: TaskType.feature }),
      member.id,
      expect.anything(),
    );
  });

  it("un type esplicito vince sul tag, ma il tag viene comunque rimosso dal titolo", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(
      task({ title: "Fix login", type: TaskType.feature }),
    );
    await createTask(member, { title: "[BUG] Fix login", type: TaskType.feature });
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Fix login", type: TaskType.feature }),
      member.id,
      expect.anything(),
    );
  });

  it("titolo vuoto dopo la rimozione del tag viene rifiutato", async () => {
    await expect(
      createTask(member, { title: "[BUG]" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(taskRepo.create).not.toHaveBeenCalled();
  });

  it("tag non a inizio titolo resta parte del titolo e il tipo è quello di default", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(
      task({ title: "Vedi [BUG] nel log" }),
    );
    await createTask(member, { title: "Vedi [BUG] nel log" });
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Vedi [BUG] nel log", type: TaskType.task }),
      member.id,
      expect.anything(),
    );
  });

  // TASK-100: anche il "nessuno" esplicito di un form nasce `task` — il default
  // del DB da solo non basterebbe, perché un null esplicito lo scavalca.
  it.each([undefined, ""])("senza tipo scelto (%j) il task nasce di tipo task", async (type) => {
    vi.mocked(taskRepo.create).mockResolvedValue(task({ title: "Chiamare Rossi" }));
    await createTask(member, { title: "Chiamare Rossi", type });
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: TaskType.task }),
      member.id,
      expect.anything(),
    );
  });
});

describe("updateTask", () => {
  // Default: workspace senza prefisso → nessun codice generato (vedi test dedicati).
  beforeEach(() => {
    vi.mocked(workspaceRepo.incrementTaskCount).mockResolvedValue({
      key: null,
      taskCount: 1,
    });
  });

  it("scarta externalId: l'ancora di idempotenza non e' ri-puntabile via update", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.update).mockResolvedValue(task({ title: "Nuovo" }));
    await updateTask(owner, "t1", { title: "Nuovo", externalId: "claude:doc.md#x" });
    const data = vi.mocked(taskRepo.update).mock.calls.at(-1)?.[1];
    expect(data).not.toHaveProperty("externalId");
  });

  it("aggiornando le ore ricalcola il progetto", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ projectId: "p1" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ projectId: "p1", actualHours: 5 }));
    vi.mocked(taskRepo.sumActualHours).mockResolvedValue(5);
    await updateTask(owner, "t1", { actualHours: 5 });
    expect(projectRepo.setActualHours).toHaveBeenCalledWith("p1", 5);
  });

  it("completando un task su cliente registra un evento timeline", async () => {
    vi.mocked(recordTimelineEvent).mockClear();
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ clientId: "c1", status: TaskStatus.in_progress }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(
      task({ clientId: "c1", status: TaskStatus.done }),
    );
    await updateTask(owner, "t1", { status: TaskStatus.done });
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "task_completed", clientId: "c1" }),
    );
  });

  it("task già done non ri-registra l'evento", async () => {
    vi.mocked(recordTimelineEvent).mockClear();
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ clientId: "c1", status: TaskStatus.done }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(
      task({ clientId: "c1", status: TaskStatus.done }),
    );
    await updateTask(owner, "t1", { status: TaskStatus.done });
    expect(recordTimelineEvent).not.toHaveBeenCalled();
  });

  it("cambio stato azzera statusChangedAt; altri update no", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ status: TaskStatus.todo }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(
      task({ status: TaskStatus.in_progress }),
    );
    await updateTask(owner, "t1", { status: TaskStatus.in_progress });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ statusChangedAt: expect.any(Date) }),
      owner.id,
      undefined,
    );

    vi.mocked(taskRepo.update).mockClear();
    await updateTask(owner, "t1", { status: TaskStatus.todo, title: "X" });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.not.objectContaining({ statusChangedAt: expect.anything() }),
      owner.id,
      undefined,
    );
  });

  it("inoltra expectedUpdatedAt al repository (concorrenza ottimistica)", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.update).mockResolvedValue(task({ title: "Nuovo titolo" }));
    const token = new Date("2026-01-01T10:00:00.000Z");

    await updateTask(owner, "t1", { title: "Nuovo titolo", expectedUpdatedAt: token.toISOString() });

    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ title: "Nuovo titolo" }),
      "o1",
      token,
    );
  });

  it("token di concorrenza ormai vecchio (repo in Conflict) → ConflictError", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.update).mockRejectedValueOnce(
      new ConflictError("Task modificato da un altro utente: ricarica la pagina"),
    );

    await expect(
      updateTask(owner, "t1", { title: "X", expectedUpdatedAt: new Date().toISOString() }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("spostare un task in un altro workspace passa workspaceId al repo", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ workspaceId: "w1" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ workspaceId: "w2" }));
    await updateTask(owner, "t1", { workspaceId: "w2" });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ workspaceId: "w2" }),
      "o1",
      undefined,
    );
  });

  it("workspace 'Nessuno' dal quick-edit (columnId stantio) rimuove davvero il task dalla board", async () => {
    // Il dialog quick-edit invia sempre la colonna vecchia (c1 di w1) anche
    // quando l'utente sceglie workspace "Nessuno" (workspaceId: null): la
    // colonna stantia non deve far "seguire" il workspace vecchio.
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ workspaceId: "w1", columnId: "c1" }),
    );
    vi.mocked(columnRepo.findById).mockResolvedValue(
      column({ id: "c1", workspaceId: "w1" }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(
      task({ workspaceId: null, columnId: null }),
    );
    await updateTask(owner, "t1", { workspaceId: null, columnId: "c1" });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ workspaceId: null, columnId: null }),
      "o1",
      undefined,
    );
  });

  it("cambiando solo workspace (columnId stantio di un altro ws) rimappa alla colonna del nuovo workspace", async () => {
    // Guardia di non-regressione: cambio workspace verso un altro (non null) →
    // la colonna vecchia si rimappa alla colonna corrispondente del nuovo ws.
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ workspaceId: "w1", columnId: "c1" }),
    );
    vi.mocked(columnRepo.findById).mockResolvedValue(
      column({ id: "c1", workspaceId: "w1", status: TaskStatus.todo }),
    );
    vi.mocked(columnRepo.findByStatus).mockResolvedValue(
      column({ id: "c2", workspaceId: "w2", status: TaskStatus.todo }),
    );
    vi.mocked(taskRepo.maxSortOrder).mockResolvedValue(3);
    vi.mocked(taskRepo.update).mockResolvedValue(
      task({ workspaceId: "w2", columnId: "c2" }),
    );
    await updateTask(owner, "t1", { workspaceId: "w2", columnId: "c1" });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ workspaceId: "w2", columnId: "c2" }),
      "o1",
      undefined,
    );
  });

  it("cambiare cliente su un task con progetto ormai incoerente viene rifiutato", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ projectId: "p1", clientId: "c1" }),
    );
    vi.mocked(projectRepo.findById).mockResolvedValue(
      project({ id: "p1", clientId: "c1" }),
    );
    await expect(
      updateTask(owner, "t1", { clientId: "c-altro" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(taskRepo.update).not.toHaveBeenCalled();
  });

  it("svuotare l'assegnatario (select 'Nessuno') lo azzera a null, non lo lascia invariato", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ assignedToId: "m1" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ assignedToId: null }));
    await updateTask(owner, "t1", { assignedToId: "" });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ assignedToId: null }),
      "o1",
      undefined,
    );
  });

  it("aggiornamenti che non toccano progetto/cliente non ricontrollano la coerenza", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ projectId: "p1", clientId: "c1" }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(
      task({ projectId: "p1", clientId: "c1", status: TaskStatus.in_progress }),
    );
    await updateTask(owner, "t1", { status: TaskStatus.in_progress });
    expect(projectRepo.findById).not.toHaveBeenCalled();
  });

  it("assegnare un task pubblico a un nuovo utente notifica Discord", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ assignedToId: null }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ assignedToId: "m2" }));
    await updateTask(owner, "t1", { assignedToId: "m2" });
    expect(notifyUsers).toHaveBeenCalledWith(
      {
        type: "task_assigned",
        taskId: "t1",
        taskTitle: "Fare cosa",
        taskCode: "TASK-1",
        taskUrl: expect.stringContaining("/dashboard/task/TASK-1"),
        assignedToUserId: "m2",
        assignedByUserId: "o1",
      },
      { actorId: "o1" },
    );
  });

  it("auto-assegnazione e riassegnazione allo stesso utente non notificano", async () => {
    // Caso 1: l'owner assegna il task a se stesso.
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ assignedToId: null }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ assignedToId: "o1" }));
    await updateTask(owner, "t1", { assignedToId: "o1" });
    expect(notifyUsers).not.toHaveBeenCalled();

    // Caso 2: l'assegnatario resta lo stesso (l'update tocca solo lo status).
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ assignedToId: "m2" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ assignedToId: "m2" }));
    await updateTask(owner, "t1", { status: TaskStatus.in_progress });
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("assegnare un task privato non notifica", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ ownerId: "m1", assignedToId: null }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(
      task({ ownerId: "m1", assignedToId: "m1" }),
    );
    await updateTask(member, "t1", { assignedToId: "m1" });
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("svuotare l'assegnatario non notifica", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ assignedToId: "m2" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ assignedToId: null }));
    await updateTask(owner, "t1", { assignedToId: "" });
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("svuotare la scadenza (input date vuoto) la azzera a null, non la lascia invariata", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ dueDate: new Date("2026-07-20T00:00:00Z") }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(task({ dueDate: null }));
    await updateTask(owner, "t1", { dueDate: "" });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ dueDate: null }),
      "o1",
      undefined,
    );
  });

  it("un update senza campo dueDate non tocca la scadenza", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ dueDate: new Date("2026-07-20T00:00:00Z") }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(task());
    await updateTask(owner, "t1", { title: "Solo titolo" });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.not.objectContaining({ dueDate: expect.anything() }),
      "o1",
      undefined,
    );
  });

  it("task che ha già un codice non lo cambia cambiando board", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(
      task({ code: "QRSR-3", workspaceId: "w1" }),
    );
    vi.mocked(taskRepo.update).mockResolvedValue(
      task({ code: "QRSR-3", workspaceId: "w2" }),
    );
    await updateTask(owner, "t1", { workspaceId: "w2" });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.not.objectContaining({ code: expect.anything() }),
      "o1",
      undefined,
    );
    expect(workspaceRepo.incrementTaskCount).not.toHaveBeenCalled();
  });
});

describe("listAllArchivedTasks", () => {
  it("delega al repository l'archivio generale per l'utente corrente, paginato", async () => {
    vi.mocked(taskRepo.listArchivedAll).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
    await listAllArchivedTasks(owner, { page: "2" });
    expect(taskRepo.listArchivedAll).toHaveBeenCalledWith("o1", 2, 20);
  });
});

describe("privacy task", () => {
  it("createTask con isPrivate imposta ownerId = creatore", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(task({ ownerId: "m1" }));
    await createTask(member, { title: "Privato", isPrivate: true });
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "m1" }),
      "m1",
      expect.anything(),
    );
  });

  it("createTask senza isPrivate lascia ownerId null (pubblico)", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(task());
    await createTask(member, { title: "Pubblico" });
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: null }),
      "m1",
      expect.anything(),
    );
  });

  it("getTask di un privato altrui lancia NotFound", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m1" }));
    await expect(getTask(other, "t1")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("getTask di un privato altrui è consentito a chi ha 'manage' sul modulo (owner/admin)", async () => {
    // Comportamento intenzionale: chi ha "manage" sul modulo bypassa sempre
    // la privacy di un item (vedi canAccessItem), owner/admin inclusi —
    // prima di questa modifica un task privato era invisibile a chiunque
    // non ne fosse il proprietario, owner/admin compresi.
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m1" }));
    const t = await getTask(owner, "t1");
    expect(t.ownerId).toBe("m1");
  });

  it("getTask del proprio privato è consentito", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m1" }));
    const t = await getTask(member, "t1");
    expect(t.ownerId).toBe("m1");
  });

  it("updateTask su privato altrui lancia NotFound per chi non ha 'manage'", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m1" }));
    await expect(
      updateTask(other, "t1", { title: "hack" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("updateTask su privato altrui è consentito a chi ha 'manage' (owner/admin)", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m1" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ ownerId: "m1", title: "aggiornato" }));
    const t = await updateTask(owner, "t1", { title: "aggiornato" });
    expect(t.title).toBe("aggiornato");
  });

  it("conversione di privacy: pubblico→privato imposta ownerId = attore, privato→pubblico lo azzera", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.update).mockResolvedValue(task({ ownerId: "m1" }));
    await updateTask(member, "t1", { isPrivate: true });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ ownerId: "m1" }),
      "m1",
      undefined,
    );

    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m1" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task());
    await updateTask(member, "t1", { isPrivate: false });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ ownerId: null }),
      "m1",
      undefined,
    );
  });

  it("un member non può rendere privato un task assegnato ad altri", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ assignedToId: "m2" }));
    await expect(
      updateTask(member, "t1", { isPrivate: true }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner può rendere privato anche un task assegnato ad altri", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ assignedToId: "m2" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ ownerId: "o1" }));
    await updateTask(owner, "t1", { isPrivate: true });
    expect(taskRepo.update).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ ownerId: "o1" }),
      "o1",
      undefined,
    );
  });
});

describe("restoreTask", () => {
  it("ripristina un task eliminato riportando lo status precedente (undo)", async () => {
    vi.mocked(taskRepo.restoreFromDelete).mockResolvedValue(
      task({ status: TaskStatus.in_progress, deletedAt: null }),
    );
    await restoreTask(owner, "t1", TaskStatus.in_progress);
    expect(taskRepo.restoreFromDelete).toHaveBeenCalledWith(
      "t1",
      TaskStatus.in_progress,
      "o1",
    );
  });

  it("nega il ripristino a chi non ha permesso di gestire i task", async () => {
    await expect(restoreTask(member, "t1", TaskStatus.todo)).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(taskRepo.restoreFromDelete).not.toHaveBeenCalled();
  });
});

function workspace(over: Partial<WorkspaceData> = {}): WorkspaceData {
  return {
    id: "w1",
    name: "Team",
    key: null,
    taskCount: 0,
    isPrivate: false,
    createdById: "o1",
    sortOrder: 0,
    createdAt: new Date(),
    ...over,
  };
}

function reorderRow(
  over: Partial<taskRepo.ReorderTaskRow> = {},
): taskRepo.ReorderTaskRow {
  return {
    id: "t1",
    columnId: null,
    status: TaskStatus.todo,
    clientId: null,
    projectId: null,
    title: "Fare cosa",
    code: "TASK-1",
    ownerId: null,
    assignedToId: null,
    workspaceId: null,
    deletedAt: null,
    ...over,
  };
}

describe("listPlannerTasks", () => {
  it("finestra settimanale Rome-aware: week qualsiasi → [lun 00:00, lun+7 00:00) in UTC (CEST)", async () => {
    vi.mocked(taskRepo.listPlanner).mockResolvedValue([]);
    // 2026-07-22 è mercoledì: lunedì = 2026-07-20; Rome in luglio è UTC+2.
    const res = await listPlannerTasks(owner, { week: "2026-07-22" });
    expect(res.weekStart).toBe("2026-07-20");
    expect(taskRepo.listPlanner).toHaveBeenCalledWith(
      "o1",
      new Date("2026-07-19T22:00:00.000Z"),
      new Date("2026-07-26T22:00:00.000Z"),
    );
  });

  it("settimana con fine dell'ora legale: to è calcolato in CET (UTC+1)", async () => {
    vi.mocked(taskRepo.listPlanner).mockResolvedValue([]);
    // DST finisce domenica 2026-10-25: from in CEST (+2), to lunedì 26 in CET (+1).
    await listPlannerTasks(owner, { week: "2026-10-22" });
    expect(taskRepo.listPlanner).toHaveBeenCalledWith(
      "o1",
      new Date("2026-10-18T22:00:00.000Z"),
      new Date("2026-10-25T23:00:00.000Z"),
    );
  });

  it("senza week usa la settimana corrente", async () => {
    vi.mocked(taskRepo.listPlanner).mockResolvedValue([]);
    const res = await listPlannerTasks(owner, {});
    expect(res.weekStart).toBe(mondayKeyOf(dayKeyInTz(new Date())));
  });

  it("week invalida viene ignorata (settimana corrente, nessun errore)", async () => {
    vi.mocked(taskRepo.listPlanner).mockResolvedValue([]);
    const res = await listPlannerTasks(owner, { week: "non-una-data" });
    expect(res.weekStart).toBe(mondayKeyOf(dayKeyInTz(new Date())));
  });

  it("ritorna i task del repository", async () => {
    const rows = [
      {
        id: "t1",
        code: "TASK-1",
        title: "X",
        status: TaskStatus.todo,
        priority: TaskPriority.medium,
        type: null,
        clientId: null,
        clientName: null,
        projectId: null,
        projectName: null,
        assignedToId: "o1",
        assigneeName: "Owner",
        dueDate: null,
        statusChangedAt: new Date(),
        isPrivate: false,
        workspaceId: null,
        columnId: null,
        sortOrder: 0,
        plannerOrder: 0,
        subtasksDone: 0,
        subtasksTotal: 0,
      },
    ];
    vi.mocked(taskRepo.listPlanner).mockResolvedValue(rows);
    const res = await listPlannerTasks(owner, {});
    expect(res.tasks).toBe(rows);
  });
});

describe("createPlannerTask", () => {
  beforeEach(() => {
    vi.mocked(taskRepo.maxPlannerOrderForDay).mockResolvedValue(-1);
    // createTask incrementa il contatore del workspace per generare il codice:
    // qui nessun prefisso (key null), quindi codice di riserva dal DB.
    vi.mocked(workspaceRepo.incrementTaskCount).mockResolvedValue(
      workspace({ key: null, taskCount: 1 }),
    );
  });

  it("privato: usa il primo workspace privato dell'utente e va in coda al giorno", async () => {
    vi.mocked(workspaceRepo.list).mockResolvedValue([
      workspace({ id: "w-priv", isPrivate: true, createdById: "m1" }),
    ]);
    vi.mocked(taskRepo.maxPlannerOrderForDay).mockResolvedValue(2);
    vi.mocked(taskRepo.create).mockResolvedValue(
      task({ ownerId: "m1", workspaceId: "w-priv" }),
    );
    await createPlannerTask(member, {
      title: "X",
      dueDay: "2026-07-21",
      isPrivate: true,
    });
    expect(workspaceRepo.list).toHaveBeenCalledWith(true, "m1");
    expect(createWorkspace).not.toHaveBeenCalled();
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: "m1",
        workspaceId: "w-priv",
        plannerOrder: 3,
        dueDate: new Date("2026-07-21T00:00:00.000Z"),
      }),
      "m1",
      expect.anything(),
    );
  });

  it("privato senza workspace privato: ne crea uno \"Personale\"", async () => {
    vi.mocked(workspaceRepo.list).mockResolvedValue([]);
    vi.mocked(createWorkspace).mockResolvedValue(
      workspace({ id: "w-new", isPrivate: true, createdById: "m1" }),
    );
    vi.mocked(taskRepo.create).mockResolvedValue(
      task({ ownerId: "m1", workspaceId: "w-new" }),
    );
    await createPlannerTask(member, { title: "X", dueDay: null, isPrivate: true });
    expect(createWorkspace).toHaveBeenCalledWith(member, {
      name: "Personale",
      isPrivate: true,
    });
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "m1", workspaceId: "w-new" }),
      "m1",
      expect.anything(),
    );
  });

  it("privato senza permesso workspaces: task fluttuante senza board", async () => {
    const limited: AuthUser = {
      id: "m1",
      role: Role.member,
      isActive: true,
      moduleAccess: { workspaces: "read" },
    };
    vi.mocked(workspaceRepo.list).mockResolvedValue([]);
    vi.mocked(taskRepo.create).mockResolvedValue(task({ ownerId: "m1" }));
    await createPlannerTask(limited, { title: "X", dueDay: null, isPrivate: true });
    expect(createWorkspace).not.toHaveBeenCalled();
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "m1", workspaceId: null }),
      "m1",
      expect.anything(),
    );
  });

  it("pubblico: primo workspace pubblico e auto-assegnazione all'attore", async () => {
    vi.mocked(workspaceRepo.list).mockResolvedValue([
      workspace({ id: "w-pub", isPrivate: false }),
    ]);
    vi.mocked(taskRepo.create).mockResolvedValue(
      task({ ownerId: null, assignedToId: "m1", workspaceId: "w-pub" }),
    );
    await createPlannerTask(member, { title: "X", dueDay: null, isPrivate: false });
    expect(workspaceRepo.list).toHaveBeenCalledWith(false);
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: null,
        assignedToId: "m1",
        workspaceId: "w-pub",
      }),
      "m1",
      expect.anything(),
    );
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("senza dueDay interroga il max della sezione \"Senza data\"", async () => {
    vi.mocked(workspaceRepo.list).mockResolvedValue([]);
    vi.mocked(taskRepo.create).mockResolvedValue(task({ ownerId: "o1" }));
    await createPlannerTask(owner, { title: "X", dueDay: null, isPrivate: true });
    expect(taskRepo.maxPlannerOrderForDay).toHaveBeenCalledWith("o1", null, null);
    expect(taskRepo.create).toHaveBeenCalledWith(
      expect.not.objectContaining({ dueDate: expect.anything() }),
      "o1",
      expect.anything(),
    );
  });

  it("senza permesso write sui task: negato", async () => {
    const readOnly: AuthUser = {
      id: "m1",
      role: Role.member,
      isActive: true,
      moduleAccess: { tasks: "read" },
    };
    await expect(
      createPlannerTask(readOnly, { title: "X", dueDay: null, isPrivate: true }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("movePlannerTask", () => {
  it("riordino nello stesso giorno: plannerOrder = indice, dueDate sul task spostato", async () => {
    vi.mocked(taskRepo.boardTasksByIds).mockResolvedValue([
      reorderRow({ id: "t1", assignedToId: "m1" }),
      reorderRow({ id: "t2", assignedToId: "m1" }),
    ]);
    await movePlannerTask(member, {
      taskId: "t1",
      dueDay: "2026-07-21",
      orderedIds: ["t2", "t1"],
    });
    expect(taskRepo.updatePlannerPositions).toHaveBeenCalledWith(
      ["t2", "t1"],
      { id: "t1", dueDate: new Date("2026-07-21T00:00:00.000Z") },
      "m1",
    );
  });

  it("spostamento su \"Senza data\": dueDate null", async () => {
    vi.mocked(taskRepo.boardTasksByIds).mockResolvedValue([
      reorderRow({ id: "t1", ownerId: "m1" }),
    ]);
    await movePlannerTask(member, {
      taskId: "t1",
      dueDay: null,
      orderedIds: ["t1"],
    });
    expect(taskRepo.updatePlannerPositions).toHaveBeenCalledWith(
      ["t1"],
      { id: "t1", dueDate: null },
      "m1",
    );
  });

  it("id inesistente nell'ordine: rifiutato senza scritture", async () => {
    vi.mocked(taskRepo.boardTasksByIds).mockResolvedValue([
      reorderRow({ id: "t1", ownerId: "m1" }),
    ]);
    await expect(
      movePlannerTask(member, {
        taskId: "t1",
        dueDay: null,
        orderedIds: ["t1", "t-ghost"],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(taskRepo.updatePlannerPositions).not.toHaveBeenCalled();
  });

  it("task privato altrui nell'ordine: negato", async () => {
    vi.mocked(taskRepo.boardTasksByIds).mockResolvedValue([
      reorderRow({ id: "t1", ownerId: "m1" }),
      reorderRow({ id: "t2", ownerId: "a1" }),
    ]);
    await expect(
      movePlannerTask(member, {
        taskId: "t1",
        dueDay: null,
        orderedIds: ["t1", "t2"],
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(taskRepo.updatePlannerPositions).not.toHaveBeenCalled();
  });

  it("il task spostato deve stare in orderedIds", async () => {
    await expect(
      movePlannerTask(member, {
        taskId: "t1",
        dueDay: null,
        orderedIds: ["t2"],
      }),
    ).rejects.toThrow();
    expect(taskRepo.boardTasksByIds).not.toHaveBeenCalled();
  });
});

// --- Subtask ---

function subtask(over: Partial<SubtaskData> = {}): SubtaskData {
  return {
    id: "s1",
    taskId: "t1",
    title: "Passo 1",
    done: false,
    sortOrder: 0,
    createdAt: new Date(),
    ...over,
  };
}

describe("createSubtask", () => {
  it("member senza write sul modulo: PermissionDeniedError", async () => {
    const reduced: AuthUser = {
      id: "m1",
      role: Role.member,
      isActive: true,
      moduleAccess: { tasks: "read" },
    };
    await expect(
      createSubtask(reduced, { taskId: "t1", title: "X" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("task privato altrui: NotFoundError (privacy 404)", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m2" }));
    await expect(
      createSubtask(member, { taskId: "t1", title: "X" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(taskRepo.createSubtask).not.toHaveBeenCalled();
  });

  it("appende in coda: sortOrder = max + 1", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.maxSubtaskSortOrder).mockResolvedValue(2);
    vi.mocked(taskRepo.createSubtask).mockResolvedValue(subtask({ sortOrder: 3 }));
    const created = await createSubtask(member, { taskId: "t1", title: "Passo" });
    expect(taskRepo.createSubtask).toHaveBeenCalledWith(
      { taskId: "t1", title: "Passo", sortOrder: 3 },
      "m1",
    );
    expect(created.sortOrder).toBe(3);
  });
});

describe("updateSubtask / deleteSubtask", () => {
  it("toggle done passa al repository", async () => {
    vi.mocked(taskRepo.findSubtaskById).mockResolvedValue(subtask());
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.updateSubtask).mockResolvedValue(subtask({ done: true }));
    const updated = await updateSubtask(member, "s1", { done: true });
    expect(taskRepo.updateSubtask).toHaveBeenCalledWith("s1", { done: true }, "m1");
    expect(updated.done).toBe(true);
  });

  it("subtask inesistente: NotFoundError", async () => {
    vi.mocked(taskRepo.findSubtaskById).mockResolvedValue(null);
    await expect(updateSubtask(member, "sX", { done: true })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("delete su task privato altrui: NotFoundError, niente soft delete", async () => {
    vi.mocked(taskRepo.findSubtaskById).mockResolvedValue(subtask());
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m2" }));
    await expect(deleteSubtask(member, "s1")).rejects.toBeInstanceOf(NotFoundError);
    expect(taskRepo.softDeleteSubtask).not.toHaveBeenCalled();
  });

  it("delete ok: soft delete", async () => {
    vi.mocked(taskRepo.findSubtaskById).mockResolvedValue(subtask());
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    await deleteSubtask(member, "s1");
    expect(taskRepo.softDeleteSubtask).toHaveBeenCalledWith("s1", "m1");
  });
});

describe("reorderSubtasks", () => {
  it("id estraneo al task: ValidationError, niente riordino", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.listSubtasks).mockResolvedValue([
      subtask({ id: "s1" }),
      subtask({ id: "s2" }),
    ]);
    await expect(
      reorderSubtasks(member, { taskId: "t1", orderedIds: ["s2", "intruso"] }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(taskRepo.reorderSubtasks).not.toHaveBeenCalled();
  });

  it("ordine valido applicato", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.listSubtasks).mockResolvedValue([
      subtask({ id: "s1" }),
      subtask({ id: "s2" }),
    ]);
    await reorderSubtasks(member, { taskId: "t1", orderedIds: ["s2", "s1"] });
    expect(taskRepo.reorderSubtasks).toHaveBeenCalledWith(["s2", "s1"]);
  });
});

describe("listSubtasks", () => {
  it("task privato altrui: NotFoundError", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "m2" }));
    await expect(listSubtasks(member, "t1")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lista del task accessibile", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.listSubtasks).mockResolvedValue([subtask()]);
    const rows = await listSubtasks(owner, "t1");
    expect(rows).toHaveLength(1);
  });
});

describe("listBoardTasks (accesso al workspace)", () => {
  function workspace(over: Partial<WorkspaceData> = {}): WorkspaceData {
    return {
      id: "w1",
      name: "Team",
      key: null,
      taskCount: 0,
      isPrivate: false,
      createdById: "m2",
      sortOrder: 0,
      createdAt: new Date(),
      ...over,
    };
  }

  it("workspace pubblico: consentito", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(workspace());
    vi.mocked(taskRepo.listBoard).mockResolvedValue([]);
    await expect(listBoardTasks(member, "w1")).resolves.toEqual([]);
  });

  it("workspace privato di un altro utente: NotFound, nessuna query board", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ isPrivate: true, createdById: "m2" }),
    );
    await expect(listBoardTasks(member, "w1")).rejects.toBeInstanceOf(NotFoundError);
    expect(taskRepo.listBoard).not.toHaveBeenCalled();
  });

  it("workspace privato proprio: consentito", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ isPrivate: true, createdById: "m1" }),
    );
    vi.mocked(taskRepo.listBoard).mockResolvedValue([]);
    await expect(listBoardTasks(member, "w1")).resolves.toEqual([]);
  });

  it("workspace inesistente: NotFound", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(null);
    await expect(listBoardTasks(member, "wX")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("owner accede anche al workspace privato altrui (bypass manage)", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue(
      workspace({ isPrivate: true, createdById: "m2" }),
    );
    vi.mocked(taskRepo.listBoard).mockResolvedValue([]);
    await expect(listBoardTasks(owner, "w1")).resolves.toEqual([]);
  });
});

/**
 * Sweep lazy dei promemoria "task fermo" (cadenza Fibonacci), esercitato
 * tramite listBoardTasks come sweepAutoArchive qui sopra: sweepStaleTaskReminders
 * non è esportata, è housekeeping interno allo stesso pattern.
 */
describe("sweepStaleTaskReminders (via listBoardTasks)", () => {
  beforeEach(() => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue({
      id: "w1", name: "Team", key: null, taskCount: 0, isPrivate: false,
      createdById: "o1", sortOrder: 0, createdAt: new Date(),
    });
    vi.mocked(taskRepo.listBoard).mockResolvedValue([]);
  });

  /** sweepAutoArchive e sweepStaleTaskReminders leggono getSettings() in
   * parallelo (stesso Promise.all): vanno accodati due valori identici,
   * uno per ciascuna chiamata. Cast perché il mock (vedi vi.mock in cima al
   * file) espone solo i due campi che il sweep legge davvero. */
  function withStaleReminderDays(taskStaleReminderDays: number) {
    const settings = { taskAutoArchiveDays: 0, taskStaleReminderDays } as AppSettingsData;
    vi.mocked(getSettings).mockResolvedValueOnce(settings).mockResolvedValueOnce(settings);
  }

  function daysAgo(n: number): Date {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d;
  }

  it.each([
    ["step 0, oltre soglia (1x): dovuto", 0, null, 6, true],
    ["step 0, sotto soglia (1x): non dovuto", 0, null, 4, false],
    ["step 2, oltre soglia (Fibonacci 2x): dovuto", 2, 11, null, true],
    ["step 2, sotto soglia (Fibonacci 2x): non dovuto", 2, 9, null, false],
  ])("%s", async (_label, step, sentDaysAgo, changedDaysAgo, expectDue) => {
    withStaleReminderDays(5);
    vi.mocked(taskRepo.findStaleReminderCandidates).mockResolvedValue([
      {
        id: "t1",
        title: "Task fermo",
        code: "HUB-1",
        assignedToId: "u1",
        // A step 0 l'ancora è statusChangedAt; a step > 0 è staleReminderSentAt
        // (vedi sweepStaleTaskReminders) — solo uno dei due è popolato per caso.
        statusChangedAt: changedDaysAgo !== null ? daysAgo(changedDaysAgo) : new Date("2020-01-01"),
        staleReminderStep: step,
        staleReminderSentAt: sentDaysAgo !== null ? daysAgo(sentDaysAgo) : null,
      },
    ]);

    await listBoardTasks(member, "w1");

    if (expectDue) {
      expect(notifyUsers).toHaveBeenCalledWith(
        expect.objectContaining({ type: "task_stale", taskId: "t1", assignedToUserId: "u1" }),
      );
      expect(taskRepo.bumpStaleReminders).toHaveBeenCalledWith(["t1"], expect.any(Date));
    } else {
      expect(notifyUsers).not.toHaveBeenCalled();
      expect(taskRepo.bumpStaleReminders).not.toHaveBeenCalled();
    }
  });

  it("soglia disattivata (0): nessuna query dei candidati", async () => {
    withStaleReminderDays(0);
    await listBoardTasks(member, "w1");
    expect(taskRepo.findStaleReminderCandidates).not.toHaveBeenCalled();
  });
});

describe("listTasks / archivi", () => {
  const senzaAccesso: AuthUser = { ...member, moduleAccess: { tasks: "none" } };

  beforeEach(() => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue({
      id: "w1", name: "W", key: null, taskCount: 0, isPrivate: false,
      createdById: "o1", sortOrder: 0, createdAt: new Date(),
    });
  });

  it("chi non ha lettura sui task è respinto prima di ogni query", async () => {
    await expect(listTasks(senzaAccesso, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listArchivedTasks(senzaAccesso, "w1")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listPersonalArchivedTasks(senzaAccesso, "w1")).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(taskRepo.list).not.toHaveBeenCalled();
  });

  it("la lista è filtrata per l'attore (i privati altrui non compaiono)", async () => {
    vi.mocked(taskRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listTasks(member, {});
    expect(taskRepo.list).toHaveBeenCalledWith(expect.anything(), member.id);
  });

  it("query assente usa i default di paginazione", async () => {
    vi.mocked(taskRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listTasks(member, undefined);
    expect(taskRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
      member.id,
    );
  });

  it("l'archivio personale è chiesto per l'attore, quello di team no", async () => {
    vi.mocked(taskRepo.listPersonalArchived).mockResolvedValue([]);
    vi.mocked(taskRepo.listArchived).mockResolvedValue([]);
    await listPersonalArchivedTasks(member, "w1");
    expect(taskRepo.listPersonalArchived).toHaveBeenCalledWith(member.id, "w1");
    await listArchivedTasks(member, "w1");
    expect(taskRepo.listArchived).toHaveBeenCalledWith("w1");
  });

  it("la board personale non è leggibile su un workspace privato altrui", async () => {
    vi.mocked(workspaceRepo.findById).mockResolvedValue({
      id: "w1", name: "W", key: null, taskCount: 0, isPrivate: true,
      createdById: "o1", sortOrder: 0, createdAt: new Date(),
    });
    await expect(listPersonalBoardTasks(member, "w1")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("archiveTask / archiveTaskManually / unarchiveTask", () => {
  it("member non può archiviare (né manualmente, né ripristinare)", async () => {
    await expect(archiveTask(member, "t1")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(archiveTaskManually(member, "t1")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(unarchiveTask(member, "t1")).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(taskRepo.softDelete).not.toHaveBeenCalled();
  });

  it("task inesistente → NotFound su tutte e tre", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(null);
    await expect(archiveTask(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
    await expect(archiveTaskManually(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
    await expect(unarchiveTask(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("archiviare è un soft delete che ricalcola le ore del progetto", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ projectId: "p1" }));
    vi.mocked(taskRepo.softDelete).mockResolvedValue(task({ deletedAt: new Date() }));
    vi.mocked(taskRepo.sumActualHours).mockResolvedValue(4);
    await archiveTask(owner, "t1");
    expect(taskRepo.softDelete).toHaveBeenCalledWith("t1", owner.id);
    expect(projectRepo.setActualHours).toHaveBeenCalledWith("p1", 4);
  });

  it("archiviazione manuale: imposta archivedAt senza cancellare il task", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    vi.mocked(taskRepo.setArchived).mockResolvedValue(task({ archivedAt: new Date() }));
    await archiveTaskManually(owner, "t1");
    expect(taskRepo.setArchived).toHaveBeenCalledWith("t1", expect.any(Date), owner.id);
    expect(taskRepo.softDelete).not.toHaveBeenCalled();
  });

  it("ripristinare azzera archivedAt", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ archivedAt: new Date() }));
    vi.mocked(taskRepo.setArchived).mockResolvedValue(task({ archivedAt: null }));
    await unarchiveTask(owner, "t1");
    expect(taskRepo.setArchived).toHaveBeenCalledWith("t1", null, owner.id);
  });
});

describe("reorderBoardTasks", () => {
  it("colonna inesistente → NotFound", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(null);
    await expect(
      reorderBoardTasks(owner, { columnId: "c1", orderedIds: ["t1"] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("un task eliminato nel frattempo blocca tutto il riordino", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(
      column({ id: "c1", workspaceId: "w1" }),
    );
    vi.mocked(taskRepo.boardTasksByIds).mockResolvedValue([
      { id: "t1", ownerId: null, assignedToId: null, deletedAt: new Date() } as never,
    ]);
    await expect(
      reorderBoardTasks(owner, { columnId: "c1", orderedIds: ["t1"] }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(taskRepo.applyReorder).not.toHaveBeenCalled();
  });

  it("un id sconosciuto blocca il riordino invece di ignorarlo", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(column({ id: "c1" }));
    vi.mocked(taskRepo.boardTasksByIds).mockResolvedValue([]);
    await expect(
      reorderBoardTasks(owner, { columnId: "c1", orderedIds: ["fantasma"] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("un task privato altrui nella lista fa fallire il riordino", async () => {
    vi.mocked(columnRepo.findById).mockResolvedValue(column({ id: "c1" }));
    vi.mocked(taskRepo.boardTasksByIds).mockResolvedValue([
      { id: "t1", ownerId: "altro", assignedToId: null, deletedAt: null } as never,
    ]);
    await expect(
      reorderBoardTasks(member, { columnId: "c1", orderedIds: ["t1"] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(taskRepo.applyReorder).not.toHaveBeenCalled();
  });
});

describe("tempo lavorato", () => {
  it("task privato altrui: né lettura né inserimento del tempo", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ ownerId: "altro" }));
    await expect(listTimeEntries(member, "t1")).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      addTimeEntry(member, { taskId: "t1", minutes: 30 }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(taskRepo.createTimeEntry).not.toHaveBeenCalled();
  });

  it("la voce è registrata a nome dell'attore e ricalcola le ore", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ projectId: "p1" }));
    vi.mocked(taskRepo.sumMinutes).mockResolvedValue(90);
    vi.mocked(taskRepo.sumActualHours).mockResolvedValue(1.5);
    await addTimeEntry(member, { taskId: "t1", minutes: 90, note: "sviluppo" });
    expect(taskRepo.createTimeEntry).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "t1", userId: member.id, minutes: 90, note: "sviluppo" }),
    );
    expect(taskRepo.setActualHours).toHaveBeenCalledWith("t1", 1.5);
  });

  it("voce inesistente → NotFound", async () => {
    vi.mocked(taskRepo.findTimeEntryById).mockResolvedValue(null);
    await expect(deleteTimeEntry(member, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("si cancella la propria voce", async () => {
    vi.mocked(taskRepo.findTimeEntryById).mockResolvedValue({
      id: "te1", taskId: "t1", userId: member.id, minutes: 30,
    } as never);
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    await deleteTimeEntry(member, "te1");
    expect(taskRepo.softDeleteTimeEntry).toHaveBeenCalledWith("te1");
  });

  it("la voce altrui si cancella solo con il permesso di assegnare ad altri", async () => {
    vi.mocked(taskRepo.findTimeEntryById).mockResolvedValue({
      id: "te1", taskId: "t1", userId: "altro", minutes: 30,
    } as never);
    vi.mocked(taskRepo.findById).mockResolvedValue(task());
    await expect(deleteTimeEntry(member, "te1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await deleteTimeEntry(owner, "te1");
    expect(taskRepo.softDeleteTimeEntry).toHaveBeenCalledWith("te1");
  });
});

/**
 * Chi ha fatto cosa, da qualunque canale: i tool MCP e l'agente in-app passano
 * da questi stessi service, quindi l'audit sta qui e non al confine — nessun
 * ingresso può scavalcarlo. Il riordino della board resta fuori di proposito
 * (`reorderBoardTasks`): è un gesto continuo, non una decisione.
 */
describe("audit dei task", () => {
  const CORPO = "<p>Descrizione lunga del task</p>";

  it("la creazione lascia una entry con l'attore e il task", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(task({ description: CORPO }));
    await createTask(owner, { title: "Nuovo" });
    expect(vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0]).toMatchObject({
      userId: owner.id,
      action: "task.created",
      entityType: "Task",
      entityId: "t1",
    });
  });

  // "Chi" da solo non basta: lo stesso utente scrive dal browser, dalle API o
  // dal connettore, e le tre cose non si equivalgono quando si ricostruisce
  // cos'è successo.
  it("l'entry dice da quale porta è arrivata la scrittura", async () => {
    vi.mocked(taskRepo.create).mockResolvedValue(task());
    await createTask({ ...owner, via: "mcp" }, { title: "Dal connettore" });
    expect(vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0]).toMatchObject({
      userId: owner.id,
      channel: "mcp",
    });

    await createTask(owner, { title: "Da uno script senza contesto" });
    expect(vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0]).toMatchObject({ channel: null });
  });

  it("la modifica registra before e after", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ title: "Vecchio" }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ title: "Nuovo" }));
    await updateTask(owner, "t1", { title: "Nuovo" });
    expect(vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0]).toMatchObject({
      action: "task.updated",
      before: { title: "Vecchio" },
      after: { title: "Nuovo" },
    });
  });

  // L'audit è un registro di chi ha fatto cosa, non una seconda copia dei
  // contenuti: il corpo è lungo, è HTML ed è il campo collaborativo.
  it("la descrizione non finisce nell'audit", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ description: CORPO }));
    vi.mocked(taskRepo.update).mockResolvedValue(task({ description: CORPO }));
    await updateTask(owner, "t1", { title: "Nuovo" });
    expect(JSON.stringify(vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0])).not.toContain(
      "Descrizione lunga",
    );
  });

  it("l'eliminazione lascia traccia di cosa c'era prima", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(task({ code: "HUB-9" }));
    vi.mocked(taskRepo.softDelete).mockResolvedValue(task({ code: "HUB-9" }));
    await archiveTask(owner, "t1");
    expect(vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0]).toMatchObject({
      action: "task.deleted",
      before: { code: "HUB-9" },
    });
  });
});

describe("task del progetto (pagina progetto)", () => {
  const senzaAccesso: AuthUser = { ...member, moduleAccess: { tasks: "none" } };
  function teamWs(id: string, sortOrder = 0): WorkspaceData {
    return {
      id, name: id, key: null, taskCount: 0, isPrivate: false,
      createdById: "o1", sortOrder, createdAt: new Date(),
    };
  }

  it("chi non ha lettura sui task è respinto prima di ogni query", async () => {
    await expect(getProjectTaskStats(senzaAccesso, "p1")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listProjectTasks(senzaAccesso, "p1", { scope: "open" })).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(taskRepo.projectTaskStats).not.toHaveBeenCalled();
    expect(taskRepo.listForProject).not.toHaveBeenCalled();
  });

  it("statistiche e lista sono filtrate per l'attore (i privati altrui non contano)", async () => {
    vi.mocked(taskRepo.projectTaskStats).mockResolvedValue({ byStatus: {}, overdue: 0, byWorkspace: [] });
    vi.mocked(workspaceRepo.list).mockResolvedValue([]);
    vi.mocked(taskRepo.listForProject).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await getProjectTaskStats(member, "p1");
    await listProjectTasks(member, "p1", { scope: "closed", page: 2 });
    expect(taskRepo.projectTaskStats).toHaveBeenCalledWith("p1", member.id, expect.any(Date));
    expect(taskRepo.listForProject).toHaveBeenCalledWith("p1", member.id, { scope: "closed", page: 2 });
  });

  // Il "workspace principale" è la board su cui finiscono i task creati dalla
  // pagina progetto e dove porta «Apri in kanban».
  it.each([
    {
      caso: "vince la board di team con più task del progetto",
      byWorkspace: [{ workspaceId: "w1", count: 2 }, { workspaceId: "w2", count: 5 }],
      atteso: "w2",
    },
    {
      caso: "un workspace che non è di team (privato o eliminato) non conta",
      byWorkspace: [{ workspaceId: "wPriv", count: 9 }, { workspaceId: "w2", count: 1 }],
      atteso: "w2",
    },
    {
      caso: "senza task su una board di team: la prima board di team",
      byWorkspace: [],
      atteso: "w1",
    },
  ])("workspace principale: $caso", async ({ byWorkspace, atteso }) => {
    vi.mocked(taskRepo.projectTaskStats).mockResolvedValue({ byStatus: {}, overdue: 0, byWorkspace });
    vi.mocked(workspaceRepo.list).mockResolvedValue([teamWs("w1", 0), teamWs("w2", 1)]);
    const stats = await getProjectTaskStats(member, "p1");
    expect(stats.mainWorkspaceId).toBe(atteso);
  });

  it("nessuna board di team: nessun workspace principale", async () => {
    vi.mocked(taskRepo.projectTaskStats).mockResolvedValue({ byStatus: {}, overdue: 0, byWorkspace: [] });
    vi.mocked(workspaceRepo.list).mockResolvedValue([]);
    expect((await getProjectTaskStats(member, "p1")).mainWorkspaceId).toBeNull();
  });

  // In ritardo dal giorno dopo la scadenza, in fuso Roma (come isTaskOverdue):
  // il limite passato al repository è la mezzanotte di oggi a Roma.
  it("il limite dei task in ritardo è l'inizio di oggi in fuso Roma", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-23T21:30:00Z") }); // 23:30 a Roma
    try {
      vi.mocked(taskRepo.projectTaskStats).mockResolvedValue({ byStatus: {}, overdue: 0, byWorkspace: [] });
      vi.mocked(workspaceRepo.list).mockResolvedValue([]);
      await getProjectTaskStats(member, "p1");
      expect(vi.mocked(taskRepo.projectTaskStats).mock.calls[0][2]).toEqual(
        new Date("2026-09-22T22:00:00Z"),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("taskDetailQuerySchema", () => {
  it("con from=planner tiene la settimana, che torna al planner", () => {
    expect(
      taskDetailQuerySchema.parse({ from: "planner", week: "2026-10-12" }),
    ).toEqual({ from: "planner", week: "2026-10-12" });
  });

  it.each([
    [{ from: "/altro" }, {}],
    [{ from: ["planner", "planner"] }, {}],
    [{ from: "planner", week: "domani" }, { from: "planner" }],
  ])("ignora i valori sconosciuti invece di rifiutare la pagina: %j", (query, expected) => {
    expect(taskDetailQuerySchema.parse(query)).toEqual(expected);
  });
});
