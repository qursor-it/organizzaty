import { TaskStatus, type Prisma } from "@/generated/prisma/client";
import { prisma, type DbClient, batch } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import { CLOSED_TASK_STATUSES } from "@/lib/task-status";
import type {
  ArchivedTask,
  BoardTask,
  CreateTaskInput,
  ListProjectTasksQuery,
  ListTasksQuery,
  PaginatedArchivedTasks,
  PaginatedProjectTasks,
  PaginatedTasks,
  ProjectTaskCounts,
  SubtaskData,
  TaskData,
  UpdateTaskInput,
} from "./task.types";
import { displayUserName } from "@/lib/user-name";

type TaskRow = Prisma.TaskGetPayload<true>;

function mapTask(row: TaskRow): TaskData {
  return {
    id: row.id,
    clientId: row.clientId,
    projectId: row.projectId,
    assignedToId: row.assignedToId,
    ownerId: row.ownerId,
    workspaceId: row.workspaceId,
    columnId: row.columnId,
    code: row.code,
    externalId: row.externalId,
    title: row.title,
    description: row.description,
    status: row.status,
    sortOrder: row.sortOrder,
    plannerOrder: row.plannerOrder,
    priority: row.priority,
    type: row.type,
    startDate: row.startDate,
    dueDate: row.dueDate,
    estimatedHours: row.estimatedHours ? row.estimatedHours.toNumber() : null,
    actualHours: row.actualHours.toNumber(),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
    archivedAt: row.archivedAt,
  };
}

/** Dati di persistenza task: input validati (senza isPrivate) + ownerId/colonna derivati. */
export type TaskCreateData = Omit<CreateTaskInput, "isPrivate"> & {
  /** Calcolato dal service: "HUB-12" o "TASK-n" (contatore dell'azienda). */
  code: string;
  ownerId?: string | null;
  columnId?: string | null;
  sortOrder?: number;
};
export type TaskUpdateData = Omit<UpdateTaskInput, "isPrivate"> & {
  ownerId?: string | null;
  statusChangedAt?: Date;
  columnId?: string | null;
  sortOrder?: number;
};


export async function create(
  data: TaskCreateData,
  userId: string | null,
  db: DbClient = prisma,
): Promise<TaskData> {
  const row = await db.task.create({
    data: { ...data, createdById: userId, updatedById: userId },
  });
  return mapTask(row);
}

/** Massimo sortOrder tra i task attivi di una colonna (per inserire in fondo). */
export async function maxSortOrder(
  columnId: string,
  db: DbClient = prisma,
): Promise<number> {
  const agg = await db.task.aggregate({
    where: { columnId, deletedAt: null },
    _max: { sortOrder: true },
  });
  return agg._max.sortOrder ?? -1;
}

/** Campi minimi dei task per calcolare un riordino/spostamento sulla board. */
export interface ReorderTaskRow {
  id: string;
  columnId: string | null;
  status: TaskStatus;
  clientId: string | null;
  projectId: string | null;
  title: string;
  code: string | null;
  ownerId: string | null;
  assignedToId: string | null;
  workspaceId: string | null;
  deletedAt: Date | null;
}

export async function boardTasksByIds(ids: string[]): Promise<ReorderTaskRow[]> {
  if (ids.length === 0) return [];
  return prisma.task.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      columnId: true,
      status: true,
      clientId: true,
      projectId: true,
      title: true,
      code: true,
      ownerId: true,
      assignedToId: true,
      workspaceId: true,
      deletedAt: true,
    },
  });
}

/**
 * Applica un riordino/spostamento in un'unica transazione: per ogni task imposta
 * sortOrder e columnId; status/statusChangedAt solo se forniti (cambio colonna).
 */
export async function applyReorder(
  updates: {
    id: string;
    sortOrder: number;
    columnId: string;
    status?: TaskStatus;
    statusChangedAt?: Date;
  }[],
): Promise<void> {
  await batch(
    updates.map((u) =>
      prisma.task.update({
        where: { id: u.id },
        data: {
          sortOrder: u.sortOrder,
          columnId: u.columnId,
          ...(u.status ? { status: u.status } : {}),
          // Stesso reset di update(): un nuovo statusChangedAt riparte il
          // promemoria "task fermo" da zero.
          ...(u.statusChangedAt
            ? { statusChangedAt: u.statusChangedAt, staleReminderStep: 0, staleReminderSentAt: null }
            : {}),
        },
      }),
    ),
  );
}

export async function update(
  id: string,
  data: TaskUpdateData,
  userId: string | null,
  expectedUpdatedAt?: Date,
): Promise<TaskData> {
  // Un nuovo statusChangedAt significa che il task si è mosso: il promemoria
  // "fermo da troppo tempo" deve ripartire da capo (vedi sweepStaleTaskReminders
  // e il commento sul campo in schema.prisma). Centralizzato qui perché è
  // l'unico altro punto (con applyReorder) che scrive statusChangedAt.
  const staleReset = data.statusChangedAt
    ? { staleReminderStep: 0, staleReminderSentAt: null }
    : {};
  const claimed = await prisma.task.updateMany({
    where: { id, ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}) },
    data: { ...data, ...staleReset, updatedById: userId },
  });
  if (claimed.count === 0) {
    throw new ConflictError("Task modificato da un altro utente: ricarica la pagina");
  }
  const row = await prisma.task.findUniqueOrThrow({ where: { id } });
  return mapTask(row);
}

export async function softDelete(
  id: string,
  userId: string | null,
): Promise<TaskData> {
  const row = await prisma.task.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      status: TaskStatus.archived,
      updatedById: userId,
    },
  });
  return mapTask(row);
}

/** Ripristina un task da soft-delete (undo), riportando lo status precedente. */
export async function restoreFromDelete(
  id: string,
  status: TaskStatus,
  userId: string | null,
): Promise<TaskData> {
  const row = await prisma.task.update({
    where: { id },
    data: {
      deletedAt: null,
      status,
      updatedById: userId,
    },
  });
  return mapTask(row);
}

/** Archivia (archivedAt = now) o riapre (archivedAt = null) un task, senza toccarne lo stato. */
export async function setArchived(
  id: string,
  archivedAt: Date | null,
  userId: string | null,
): Promise<TaskData> {
  const row = await prisma.task.update({
    where: { id },
    data: { archivedAt, updatedById: userId },
  });
  return mapTask(row);
}

/** Archivia in blocco i task completati da prima di `cutoff` (ancora non archiviati). Ritorna quanti ne ha toccati. */
export async function archiveStaleDone(cutoff: Date): Promise<number> {
  const { count } = await prisma.task.updateMany({
    where: {
      status: TaskStatus.done,
      archivedAt: null,
      deletedAt: null,
      statusChangedAt: { lte: cutoff },
    },
    data: { archivedAt: new Date() },
  });
  return count;
}

export interface StaleReminderCandidate {
  id: string;
  title: string;
  code: string | null;
  assignedToId: string | null;
  statusChangedAt: Date;
  staleReminderStep: number;
  staleReminderSentAt: Date | null;
}

/** Candidati "task fermo": task aperti (non chiusi/cancellati, non soft-deleted)
 * il cui streak di stallo (a step 0: statusChangedAt, a step>0: l'ultimo invio)
 * ha superato la soglia minima configurata. Filtro SQL grossolano ma
 * indicizzabile — il calcolo esatto della cadenza Fibonacci per-task è lato
 * service (sweepStaleTaskReminders), qui si passa solo un limite inferiore
 * valido per ogni step (FIB[k] >= FIB[0] = 1 per ogni k).
 */
export async function findStaleReminderCandidates(
  minCutoff: Date,
  limit: number,
): Promise<StaleReminderCandidate[]> {
  return prisma.task.findMany({
    where: {
      deletedAt: null,
      status: { notIn: [...CLOSED_TASK_STATUSES] },
      OR: [
        { staleReminderStep: 0, statusChangedAt: { lte: minCutoff } },
        { staleReminderStep: { gt: 0 }, staleReminderSentAt: { lte: minCutoff } },
      ],
    },
    select: {
      id: true,
      title: true,
      code: true,
      assignedToId: true,
      statusChangedAt: true,
      staleReminderStep: true,
      staleReminderSentAt: true,
    },
    orderBy: { statusChangedAt: "asc" },
    take: limit,
  });
}

/** Bump atomico post-invio: incrementa lo step corrente per-riga (non un valore fisso). */
export async function bumpStaleReminders(ids: string[], sentAt: Date): Promise<void> {
  if (ids.length === 0) return;
  await prisma.task.updateMany({
    where: { id: { in: ids } },
    data: { staleReminderStep: { increment: 1 }, staleReminderSentAt: sentAt },
  });
}

export async function findById(id: string): Promise<TaskData | null> {
  const row = await prisma.task.findFirst({ where: { id, deletedAt: null } });
  return row ? mapTask(row) : null;
}

/**
 * Proprietario e assegnatario di piu' task, anche cancellati (soft delete): serve a decidere chi
 * vede l'evento di timeline di un task privato, che resta anche dopo la cancellazione.
 */
export async function accessInfoByIds(
  ids: string[],
): Promise<Map<string, { ownerId: string | null; assignedToId: string | null }>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.task.findMany({
    where: { id: { in: ids } },
    select: { id: true, ownerId: true, assignedToId: true },
  });
  return new Map(rows.map((r) => [r.id, { ownerId: r.ownerId, assignedToId: r.assignedToId }]));
}

/**
 * Riepilogo di più task per i collegamenti (vista Attività), anche cancellati
 * o archiviati: chi li mostra li rende in grigio invece di perderli.
 */
export async function summariesByIds(ids: string[]): Promise<
  Array<{
    id: string;
    code: string;
    title: string;
    status: TaskStatus;
    ownerId: string | null;
    assignedToId: string | null;
    deletedAt: Date | null;
    archivedAt: Date | null;
  }>
> {
  if (ids.length === 0) return [];
  return prisma.task.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      ownerId: true,
      assignedToId: true,
      deletedAt: true,
      archivedAt: true,
    },
  });
}

export async function findByCode(code: string): Promise<TaskData | null> {
  const row = await prisma.task.findFirst({ where: { code, deletedAt: null } });
  return row ? mapTask(row) : null;
}

/**
 * Lookup per ID esterno (import idempotenti). Nessun filtro su deletedAt:
 * l'unique vale dentro l'azienda, il chiamante deve vedere anche i record cancellati o
 * archiviati per decidere (skip, mai ricreare: un create cieco fallirebbe P2002).
 */
export async function findByExternalId(externalId: string): Promise<TaskData | null> {
  const row = await prisma.task.findUnique({
    where: { organizationId_externalId: { organizationId: await currentOrganizationId(), externalId } },
  });
  return row ? mapTask(row) : null;
}

/** Task con externalId che inizia per `prefix` (es. "claude:docs/x.md#"), inclusi cancellati/archiviati. */
export async function listByExternalIdPrefix(prefix: string): Promise<TaskData[]> {
  const rows = await prisma.task.findMany({
    where: { externalId: { startsWith: prefix } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(mapTask);
}

/** Riancora (o azzera) l'ID esterno: usato dal rekey/adopt del doc-import. */
export async function setExternalId(
  id: string,
  externalId: string | null,
  db: DbClient = prisma,
): Promise<TaskData> {
  const row = await db.task.update({ where: { id }, data: { externalId } });
  return mapTask(row);
}

/** Somma delle ore effettive dei task non cancellati del progetto. */
export async function sumActualHours(projectId: string): Promise<number> {
  const agg = await prisma.task.aggregate({
    where: { projectId, deletedAt: null },
    _sum: { actualHours: true },
  });
  return agg._sum.actualHours ? agg._sum.actualHours.toNumber() : 0;
}

export async function setActualHours(
  taskId: string,
  hours: number,
): Promise<void> {
  await prisma.task.update({ where: { id: taskId }, data: { actualHours: hours } });
}

// --- Time entries (tempo lavorato) ---

export interface TimeEntryRow {
  id: string;
  taskId: string;
  userId: string | null;
  userName: string | null;
  minutes: number;
  note: string | null;
  workedAt: Date;
}

export async function createTimeEntry(data: {
  taskId: string;
  userId: string | null;
  minutes: number;
  note: string | null;
  workedAt: Date;
}): Promise<void> {
  await prisma.taskTimeEntry.create({ data });
}

export async function listTimeEntries(taskId: string): Promise<TimeEntryRow[]> {
  const rows = await prisma.taskTimeEntry.findMany({
    where: { taskId, deletedAt: null },
    orderBy: { workedAt: "desc" },
  });
  const ids = [
    ...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x)),
  ];
  const users = ids.length
    ? await prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id,
    taskId: r.taskId,
    userId: r.userId,
    userName: r.userId ? displayUserName(nameById.get(r.userId)) : null,
    minutes: r.minutes,
    note: r.note,
    workedAt: r.workedAt,
  }));
}

export async function sumMinutes(taskId: string): Promise<number> {
  const agg = await prisma.taskTimeEntry.aggregate({
    where: { taskId, deletedAt: null },
    _sum: { minutes: true },
  });
  return agg._sum.minutes ?? 0;
}

export async function findTimeEntryById(
  id: string,
): Promise<{ id: string; taskId: string; userId: string | null } | null> {
  return prisma.taskTimeEntry.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, taskId: true, userId: true },
  });
}

export async function softDeleteTimeEntry(id: string): Promise<void> {
  await prisma.taskTimeEntry.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// --- Subtasks ---

const SUBTASK_SELECT = {
  id: true,
  taskId: true,
  title: true,
  done: true,
  sortOrder: true,
  createdAt: true,
} as const;

export async function listSubtasks(taskId: string): Promise<SubtaskData[]> {
  return prisma.subtask.findMany({
    where: { taskId, deletedAt: null },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: SUBTASK_SELECT,
  });
}

export async function maxSubtaskSortOrder(taskId: string): Promise<number> {
  const agg = await prisma.subtask.aggregate({
    where: { taskId, deletedAt: null },
    _max: { sortOrder: true },
  });
  return agg._max.sortOrder ?? -1;
}

export async function createSubtask(
  data: { taskId: string; title: string; sortOrder: number },
  userId: string | null,
): Promise<SubtaskData> {
  return prisma.subtask.create({
    data: { ...data, createdById: userId, updatedById: userId },
    select: SUBTASK_SELECT,
  });
}

export async function findSubtaskById(id: string): Promise<SubtaskData | null> {
  return prisma.subtask.findFirst({
    where: { id, deletedAt: null },
    select: SUBTASK_SELECT,
  });
}

export async function updateSubtask(
  id: string,
  data: { title?: string; done?: boolean },
  userId: string | null,
): Promise<SubtaskData> {
  return prisma.subtask.update({
    where: { id },
    data: { ...data, updatedById: userId },
    select: SUBTASK_SELECT,
  });
}

export async function softDeleteSubtask(
  id: string,
  userId: string | null,
): Promise<void> {
  await prisma.subtask.update({
    where: { id },
    data: { deletedAt: new Date(), updatedById: userId },
  });
}

/** Riordino: orderedIds è l'ordine finale, sortOrder = indice (vedi note.repository.reorder). */
export async function reorderSubtasks(orderedIds: string[]): Promise<void> {
  await batch(
    orderedIds.map((id, index) =>
      prisma.subtask.update({ where: { id }, data: { sortOrder: index } }),
    ),
  );
}

export async function list(
  query: ListTasksQuery,
  actorId: string,
): Promise<PaginatedTasks> {
  // Scoping privacy: si vedono i task pubblici (ownerId null) e i propri privati.
  const where: Prisma.TaskWhereInput = {
    deletedAt: null,
    archivedAt: null,
    OR: [{ ownerId: null }, { ownerId: actorId }],
  };
  if (query.status) where.status = query.status;
  else if (query.openOnly) {
    // "Aperto" = non done e non cancelled; i task archiviati sono già esclusi
    // da `archivedAt: null` qui sopra.
    where.status = { notIn: ["done", "cancelled"] };
  }
  if (query.priority) where.priority = query.priority;
  if (query.assignedToId) where.assignedToId = query.assignedToId;
  if (query.projectId) where.projectId = query.projectId;
  if (query.clientId) where.clientId = query.clientId;
  if (query.search) {
    where.title = { contains: query.search, mode: "insensitive" };
  }

  const orderBy: Prisma.TaskOrderByWithRelationInput[] =
    query.sort === "title"
      ? [{ title: query.dir ?? "asc" }]
      : [{ dueDate: "asc" }, { createdAt: "desc" }];

  const listSelect = {
    id: true, code: true, title: true, status: true, priority: true,
    type: true, clientId: true, projectId: true, assignedToId: true,
    ownerId: true, dueDate: true, actualHours: true,
  } as const;

  const [rows, total] = await Promise.all([
    prisma.task.findMany({
      where,
      orderBy,
      select: listSelect,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.task.count({ where }),
  ]);

  return {
    items: rows.map((r) => ({ ...r, actualHours: r.actualHours.toNumber() })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Conclusi caricati a ogni «Mostra altri» nella card Task del progetto. */
export const PROJECT_CLOSED_PAGE_SIZE = 20;
/**
 * Tetto degli aperti nella card Task del progetto, che li mostra tutti
 * raggruppati per stato: solo una rete di sicurezza, la card dice quanti
 * ne mancano se mai lo si supera.
 */
export const PROJECT_OPEN_LIMIT = 300;

/** Task di un progetto visibili all'attore: pubblici + propri privati, non archiviati. */
function projectTasksWhere(projectId: string, actorId: string): Prisma.TaskWhereInput {
  return {
    projectId,
    deletedAt: null,
    archivedAt: null,
    OR: [{ ownerId: null }, { ownerId: actorId }],
  };
}

/** Subtask fatti/totali per task: UNA groupBy indicizzata su taskId, niente N+1. */
async function countSubtasks(
  taskIds: string[],
): Promise<{ done: Map<string, number>; total: Map<string, number> }> {
  const done = new Map<string, number>();
  const total = new Map<string, number>();
  if (taskIds.length === 0) return { done, total };
  const groups = await prisma.subtask.groupBy({
    by: ["taskId", "done"],
    where: { taskId: { in: taskIds }, deletedAt: null },
    _count: { _all: true },
  });
  for (const g of groups) {
    const count = g._count._all;
    total.set(g.taskId, (total.get(g.taskId) ?? 0) + count);
    if (g.done) done.set(g.taskId, count);
  }
  return { done, total };
}

/**
 * Task di un progetto per la card Task della pagina progetto. `open`: tutti gli
 * aperti (fino a PROJECT_OPEN_LIMIT), per scadenza; `closed`: fatti e annullati
 * a blocchi di PROJECT_CLOSED_PAGE_SIZE, dal cambio di stato più recente.
 */
export async function listForProject(
  projectId: string,
  actorId: string,
  query: ListProjectTasksQuery,
): Promise<PaginatedProjectTasks> {
  const open = query.scope === "open";
  const where: Prisma.TaskWhereInput = {
    ...projectTasksWhere(projectId, actorId),
    status: open
      ? { notIn: [...CLOSED_TASK_STATUSES] }
      : { in: [TaskStatus.done, TaskStatus.cancelled] },
  };
  const pageSize = open ? PROJECT_OPEN_LIMIT : PROJECT_CLOSED_PAGE_SIZE;
  const page = open ? 1 : query.page;
  const orderBy: Prisma.TaskOrderByWithRelationInput[] = open
    ? [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }]
    : [{ statusChangedAt: "desc" }, { id: "asc" }];

  const [rows, total] = await Promise.all([
    prisma.task.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, code: true, title: true, status: true, priority: true,
        type: true, assignedToId: true, ownerId: true, dueDate: true,
        actualHours: true, statusChangedAt: true,
      },
    }),
    prisma.task.count({ where }),
  ]);
  const subtasks = await countSubtasks(rows.map((r) => r.id));

  return {
    items: rows.map(({ ownerId, ...r }) => ({
      ...r,
      actualHours: r.actualHours.toNumber(),
      isPrivate: ownerId !== null,
      subtasksDone: subtasks.done.get(r.id) ?? 0,
      subtasksTotal: subtasks.total.get(r.id) ?? 0,
    })),
    total,
    page,
    pageSize,
  };
}

/**
 * Conteggi dei task di un progetto visibili all'attore: per stato, in ritardo
 * (aperti con scadenza prima di `overdueBefore`) e per workspace. Quest'ultimo
 * conta i soli task pubblici su una board: serve a scegliere la board del
 * progetto, e i privati di ciascuno non dicono dove lavora il team.
 */
export async function projectTaskStats(
  projectId: string,
  actorId: string,
  overdueBefore: Date,
): Promise<ProjectTaskCounts> {
  const where = projectTasksWhere(projectId, actorId);
  const [byStatus, overdue, byWorkspace] = await Promise.all([
    prisma.task.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.task.count({
      where: {
        ...where,
        status: { notIn: [...CLOSED_TASK_STATUSES] },
        dueDate: { lt: overdueBefore },
      },
    }),
    prisma.task.groupBy({
      by: ["workspaceId"],
      where: {
        projectId,
        deletedAt: null,
        archivedAt: null,
        ownerId: null,
        workspaceId: { not: null },
      },
      _count: { _all: true },
    }),
  ]);
  return {
    byStatus: Object.fromEntries(byStatus.map((g) => [g.status, g._count._all])),
    overdue,
    byWorkspace: byWorkspace.flatMap((g) =>
      g.workspaceId ? [{ workspaceId: g.workspaceId, count: g._count._all }] : [],
    ),
  };
}

/** Esegue una query task con un dato filtro/ordinamento e arricchisce coi nomi. */
async function fetchBoard(
  where: Prisma.TaskWhereInput,
  orderBy: Prisma.TaskOrderByWithRelationInput[] = [
    { sortOrder: "asc" },
    { createdAt: "desc" },
  ],
  page?: { skip: number; take: number },
): Promise<(BoardTask & { archivedAt: Date | null })[]> {
  const rows = await prisma.task.findMany({
    where,
    orderBy,
    ...page,
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      priority: true,
      type: true,
      clientId: true,
      projectId: true,
      assignedToId: true,
      ownerId: true,
      workspaceId: true,
      columnId: true,
      sortOrder: true,
      plannerOrder: true,
      dueDate: true,
      statusChangedAt: true,
      archivedAt: true,
    },
  });

  const clientIds = [
    ...new Set(rows.map((r) => r.clientId).filter((x): x is string => !!x)),
  ];
  const projectIds = [
    ...new Set(rows.map((r) => r.projectId).filter((x): x is string => !!x)),
  ];
  const userIds = [
    ...new Set(rows.map((r) => r.assignedToId).filter((x): x is string => !!x)),
  ];
  const [clients, projects, users, subtasks] = await Promise.all([
    clientIds.length
      ? prisma.client.findMany({
          where: { id: { in: clientIds } },
          select: { id: true, name: true },
        })
      : [],
    projectIds.length
      ? prisma.project.findMany({
          where: { id: { in: projectIds } },
          select: { id: true, name: true },
        })
      : [],
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true },
        })
      : [],
    // Badge "fatti/totali" per tutta la board in una query.
    countSubtasks(rows.map((r) => r.id)),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const userName = new Map(users.map((u) => [u.id, u.name]));

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    title: r.title,
    status: r.status,
    priority: r.priority,
    type: r.type,
    clientId: r.clientId,
    clientName: r.clientId ? (clientName.get(r.clientId) ?? null) : null,
    projectId: r.projectId,
    projectName: r.projectId ? (projectName.get(r.projectId) ?? null) : null,
    assignedToId: r.assignedToId,
    assigneeName: r.assignedToId ? displayUserName(userName.get(r.assignedToId)) : null,
    dueDate: r.dueDate,
    statusChangedAt: r.statusChangedAt,
    isPrivate: r.ownerId !== null,
    workspaceId: r.workspaceId,
    columnId: r.columnId,
    sortOrder: r.sortOrder,
    plannerOrder: r.plannerOrder,
    subtasksDone: subtasks.done.get(r.id) ?? 0,
    subtasksTotal: subtasks.total.get(r.id) ?? 0,
    archivedAt: r.archivedAt,
  }));
}

/** Board di team: solo task pubblici (ownerId null) non archiviati, in una colonna. */
export async function listBoard(workspaceId: string): Promise<BoardTask[]> {
  return fetchBoard({
    deletedAt: null,
    archivedAt: null,
    columnId: { not: null },
    ownerId: null,
    workspaceId,
  });
}

/**
 * Board personale: i propri task privati + i task pubblici assegnati all'utente,
 * filtrati per workspace.
 */
export async function listPersonalBoard(
  actorId: string,
  workspaceId: string,
): Promise<BoardTask[]> {
  return fetchBoard({
    deletedAt: null,
    archivedAt: null,
    columnId: { not: null },
    workspaceId,
    OR: [{ ownerId: actorId }, { ownerId: null, assignedToId: actorId }],
  });
}

/** Filtro base della vista planner: i task "miei" (privati propri + pubblici assegnati). */
function plannerScope(actorId: string): Prisma.TaskWhereInput {
  return {
    deletedAt: null,
    archivedAt: null,
    status: { notIn: [TaskStatus.cancelled, TaskStatus.archived] },
    OR: [{ ownerId: actorId }, { ownerId: null, assignedToId: actorId }],
  };
}

/**
 * Vista mobile planner: task dell'utente in TUTTI i workspace (privati propri +
 * pubblici assegnati), con scadenza nella finestra [from, to) oppure senza
 * scadenza ("Senza data"). Include i done (mostrati barrati), esclude
 * cancelled/archiviati. Nessun filtro su columnId: anche i task fuori board.
 */
export async function listPlanner(
  actorId: string,
  from: Date,
  to: Date,
): Promise<BoardTask[]> {
  return fetchBoard(
    {
      AND: [
        plannerScope(actorId),
        { OR: [{ dueDate: { gte: from, lt: to } }, { dueDate: null }] },
      ],
    },
    [{ plannerOrder: "asc" }, { dueDate: "asc" }, { createdAt: "asc" }],
  );
}

/**
 * Massimo plannerOrder tra i task planner dell'utente nel giorno [from, to)
 * (o senza scadenza, se from/to sono null): per appendere in coda alla creazione.
 */
export async function maxPlannerOrderForDay(
  actorId: string,
  from: Date | null,
  to: Date | null,
): Promise<number> {
  const agg = await prisma.task.aggregate({
    where: {
      AND: [
        plannerScope(actorId),
        from && to ? { dueDate: { gte: from, lt: to } } : { dueDate: null },
      ],
    },
    _max: { plannerOrder: true },
  });
  return agg._max.plannerOrder ?? -1;
}

/**
 * Applica un drop del planner in un'unica transazione: plannerOrder = indice
 * per tutti i task della sezione di destinazione, e dueDate sul task spostato.
 */
export async function updatePlannerPositions(
  orderedIds: string[],
  moved: { id: string; dueDate: Date | null },
  userId: string | null,
): Promise<void> {
  await batch(
    orderedIds.map((id, index) =>
      prisma.task.update({
        where: { id },
        data: {
          plannerOrder: index,
          ...(id === moved.id
            ? { dueDate: moved.dueDate, updatedById: userId }
            : {}),
        },
      }),
    ),
  );
}

const ARCHIVE_ORDER: Prisma.TaskOrderByWithRelationInput[] = [
  { archivedAt: "desc" },
];

/** Archivio di team: task pubblici archiviati del workspace, più recenti prima. */
export async function listArchived(workspaceId: string): Promise<ArchivedTask[]> {
  const rows = await fetchBoard(
    { deletedAt: null, archivedAt: { not: null }, ownerId: null, workspaceId },
    ARCHIVE_ORDER,
  );
  return rows as ArchivedTask[];
}

/** Archivio personale: propri task privati + pubblici assegnati, archiviati, nel workspace. */
export async function listPersonalArchived(
  actorId: string,
  workspaceId: string,
): Promise<ArchivedTask[]> {
  const rows = await fetchBoard(
    {
      deletedAt: null,
      archivedAt: { not: null },
      workspaceId,
      OR: [{ ownerId: actorId }, { ownerId: null, assignedToId: actorId }],
    },
    ARCHIVE_ORDER,
  );
  return rows as ArchivedTask[];
}

/** Archivio generale: tutti i task pubblici archiviati + i propri privati archiviati, di ogni workspace (paginato). */
export async function listArchivedAll(
  actorId: string,
  page: number,
  pageSize: number,
): Promise<PaginatedArchivedTasks> {
  const where: Prisma.TaskWhereInput = {
    deletedAt: null,
    archivedAt: { not: null },
    OR: [{ ownerId: null }, { ownerId: actorId }],
  };
  const [rows, total] = await Promise.all([
    fetchBoard(where, ARCHIVE_ORDER, { skip: (page - 1) * pageSize, take: pageSize }),
    prisma.task.count({ where }),
  ]);
  return { items: rows as ArchivedTask[], total, page, pageSize };
}
