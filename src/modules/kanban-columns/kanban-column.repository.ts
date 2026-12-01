import { TaskStatus } from "@/generated/prisma/client";
import { prisma, batch, type DbClient } from "@/lib/db";
import type { KanbanColumnData } from "./kanban-column.types";

function mapColumn(row: {
  id: string;
  workspaceId: string;
  name: string;
  sortOrder: number;
  status: TaskStatus;
}): KanbanColumnData {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    sortOrder: row.sortOrder,
    status: row.status,
    isCompletion: row.status === TaskStatus.done,
  };
}

/**
 * Colonne di default seminate alla creazione di ogni workspace: rispecchiano gli
 * stati storici della board (stessi nomi/etichette). "Fatto" è la colonna di
 * completamento (status = done). Deve restare allineato al seed della migration
 * `20260716120000_kanban_custom_columns`.
 */
export const DEFAULT_COLUMNS: { name: string; status: TaskStatus }[] = [
  { name: "Da fare", status: TaskStatus.todo },
  { name: "In corso", status: TaskStatus.in_progress },
  { name: "Bloccato", status: TaskStatus.blocked },
  { name: "In revisione", status: TaskStatus.review },
  { name: "Fatto", status: TaskStatus.done },
];

/** Semina le colonne di default per un workspace appena creato (dentro la tx). */
export async function seedDefaults(
  workspaceId: string,
  db: DbClient = prisma,
): Promise<void> {
  await db.kanbanColumn.createMany({
    data: DEFAULT_COLUMNS.map((c, index) => ({
      workspaceId,
      name: c.name,
      status: c.status,
      sortOrder: index,
    })),
  });
}

export async function list(workspaceId: string): Promise<KanbanColumnData[]> {
  const rows = await prisma.kanbanColumn.findMany({
    where: { workspaceId, deletedAt: null },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(mapColumn);
}

export async function findById(id: string): Promise<KanbanColumnData | null> {
  const row = await prisma.kanbanColumn.findFirst({ where: { id, deletedAt: null } });
  return row ? mapColumn(row) : null;
}

/** Prima colonna (sortOrder minore) di un workspace — usata come fallback. */
export async function firstColumn(workspaceId: string): Promise<KanbanColumnData | null> {
  const row = await prisma.kanbanColumn.findFirst({
    where: { workspaceId, deletedAt: null },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return row ? mapColumn(row) : null;
}

/** Colonna del workspace il cui status combacia (per preservare la semantica in cross-workspace). */
export async function findByStatus(
  workspaceId: string,
  status: TaskStatus,
): Promise<KanbanColumnData | null> {
  const row = await prisma.kanbanColumn.findFirst({
    where: { workspaceId, status, deletedAt: null },
    orderBy: [{ sortOrder: "asc" }],
  });
  return row ? mapColumn(row) : null;
}

export async function countActive(workspaceId: string): Promise<number> {
  return prisma.kanbanColumn.count({ where: { workspaceId, deletedAt: null } });
}

/** Crea una colonna in coda (sortOrder = max+1). */
export async function create(
  workspaceId: string,
  name: string,
): Promise<KanbanColumnData> {
  const agg = await prisma.kanbanColumn.aggregate({
    where: { workspaceId, deletedAt: null },
    _max: { sortOrder: true },
  });
  const row = await prisma.kanbanColumn.create({
    data: { workspaceId, name, sortOrder: (agg._max.sortOrder ?? -1) + 1 },
  });
  return mapColumn(row);
}

export async function rename(id: string, name: string): Promise<KanbanColumnData> {
  const row = await prisma.kanbanColumn.update({ where: { id }, data: { name } });
  return mapColumn(row);
}

export async function reorder(orderedIds: string[]): Promise<void> {
  await batch(
    orderedIds.map((id, index) =>
      prisma.kanbanColumn.update({ where: { id }, data: { sortOrder: index } }),
    ),
  );
}

/**
 * Cambia lo status mappato della colonna (completamento on/off) e allinea in
 * blocco lo status dei task che vi si trovano — così le viste non-board restano
 * coerenti. Nessun evento timeline per l'operazione di massa.
 */
export async function setStatus(id: string, status: TaskStatus): Promise<void> {
  await batch([
    prisma.kanbanColumn.update({ where: { id }, data: { status } }),
    prisma.task.updateMany({ where: { columnId: id, deletedAt: null }, data: { status } }),
  ]);
}

/**
 * Soft delete della colonna: prima sposta i suoi task nella colonna di
 * destinazione (columnId + status allineati), poi marca la colonna eliminata.
 */
export async function softDeleteAndReassign(
  id: string,
  target: { id: string; status: TaskStatus },
): Promise<void> {
  await batch([
    prisma.task.updateMany({
      where: { columnId: id, deletedAt: null },
      data: { columnId: target.id, status: target.status },
    }),
    prisma.kanbanColumn.update({ where: { id }, data: { deletedAt: new Date() } }),
  ]);
}

/** Id dei task attivi in una colonna (per catturare lo snapshot prima di eliminarla, ai fini dell'undo). */
export async function taskIdsInColumn(id: string): Promise<string[]> {
  const rows = await prisma.task.findMany({
    where: { columnId: id, deletedAt: null },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Ripristina una colonna eliminata (undo): riporta i task indicati (quelli
 * spostati al momento della cancellazione) su questa colonna con lo status
 * originale. I task nel frattempo spostati altrove o eliminati non vengono
 * toccati (update best-effort, coerente con la semantica di un undo).
 */
export async function restoreAndReassign(
  id: string,
  taskIds: string[],
  status: TaskStatus,
): Promise<void> {
  await batch([
    prisma.kanbanColumn.update({ where: { id }, data: { deletedAt: null } }),
    prisma.task.updateMany({
      where: { id: { in: taskIds }, deletedAt: null },
      data: { columnId: id, status },
    }),
  ]);
}
