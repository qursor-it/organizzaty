import { prisma, type DbClient } from "@/lib/db";
import type { WorkspaceData } from "./workspace.types";

function mapWorkspace(row: {
  id: string;
  name: string;
  key: string | null;
  taskCount: number;
  isPrivate: boolean;
  createdById: string;
  sortOrder: number;
  createdAt: Date;
}): WorkspaceData {
  return {
    id: row.id,
    name: row.name,
    key: row.key,
    taskCount: row.taskCount,
    isPrivate: row.isPrivate,
    createdById: row.createdById,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
  };
}

/**
 * Lista workspace attivi. Se `isPrivate=true` filtra per `createdById = actorId`.
 * Se `isPrivate=false` restituisce tutti i workspace pubblici.
 */
export async function list(
  isPrivate: boolean,
  actorId?: string,
): Promise<WorkspaceData[]> {
  const rows = await prisma.kanbanWorkspace.findMany({
    where: isPrivate
      ? { isPrivate: true, createdById: actorId, deletedAt: null }
      : { isPrivate: false, deletedAt: null },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(mapWorkspace);
}

export async function findById(id: string): Promise<WorkspaceData | null> {
  const row = await prisma.kanbanWorkspace.findFirst({
    where: { id, deletedAt: null },
  });
  return row ? mapWorkspace(row) : null;
}

export async function create(
  data: {
    name: string;
    key?: string | null;
    isPrivate: boolean;
    createdById: string;
  },
  db: DbClient = prisma,
): Promise<WorkspaceData> {
  const row = await db.kanbanWorkspace.create({
    data: {
      name: data.name,
      key: data.key ?? null,
      isPrivate: data.isPrivate,
      createdById: data.createdById,
    },
  });
  return mapWorkspace(row);
}

/**
 * Incrementa atomicamente il contatore dei task e restituisce il nuovo valore
 * insieme al prefisso del workspace. Usato da task.service per generare il codice.
 */
export async function incrementTaskCount(
  workspaceId: string,
  db: DbClient = prisma,
): Promise<{ key: string | null; taskCount: number }> {
  const row = await db.kanbanWorkspace.update({
    where: { id: workspaceId },
    data: { taskCount: { increment: 1 } },
    select: { key: true, taskCount: true },
  });
  return { key: row.key, taskCount: row.taskCount };
}

export async function update(
  id: string,
  data: { name: string; key?: string | null },
): Promise<WorkspaceData> {
  const row = await prisma.kanbanWorkspace.update({
    where: { id },
    data: {
      name: data.name,
      ...(data.key !== undefined ? { key: data.key } : {}),
    },
  });
  return mapWorkspace(row);
}

export async function softDelete(id: string): Promise<void> {
  await prisma.kanbanWorkspace.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
