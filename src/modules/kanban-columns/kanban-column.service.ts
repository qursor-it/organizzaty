import { TaskStatus } from "@/generated/prisma/client";
import { publishBoardChange } from "@/lib/collab/publish";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import * as workspaceRepo from "@/modules/workspaces/workspace.repository";
import * as columnRepo from "./kanban-column.repository";
import { canManageColumns } from "./kanban-column.permissions";
import {
  createColumnSchema,
  deleteColumnSchema,
  renameColumnSchema,
  reorderColumnsSchema,
  restoreColumnSchema,
  setColumnCompletionSchema,
} from "./kanban-column.schema";
import type { KanbanColumnData } from "./kanban-column.types";

async function requireWorkspaceManage(actor: AuthUser, workspaceId: string) {
  const ws = await workspaceRepo.findById(workspaceId);
  if (!ws) throw new NotFoundError("Workspace non trovato");
  requirePermission(canManageColumns(actor, ws), "Non puoi gestire le colonne di questo workspace");
  return ws;
}

async function requireColumnManage(actor: AuthUser, columnId: string): Promise<KanbanColumnData> {
  const column = await columnRepo.findById(columnId);
  if (!column) throw new NotFoundError("Colonna non trovata");
  await requireWorkspaceManage(actor, column.workspaceId);
  return column;
}

export async function listColumns(workspaceId: string): Promise<KanbanColumnData[]> {
  return columnRepo.list(workspaceId);
}

export async function createColumn(
  actor: AuthUser,
  input: unknown,
): Promise<KanbanColumnData> {
  const data = createColumnSchema.parse(input);
  await requireWorkspaceManage(actor, data.workspaceId);
  const column = await columnRepo.create(data.workspaceId, data.name);
  void publishBoardChange(data.workspaceId);
  return column;
}

export async function renameColumn(
  actor: AuthUser,
  input: unknown,
): Promise<KanbanColumnData> {
  const data = renameColumnSchema.parse(input);
  const column = await requireColumnManage(actor, data.id);
  const renamed = await columnRepo.rename(data.id, data.name);
  void publishBoardChange(column.workspaceId);
  return renamed;
}

export async function reorderColumns(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  const data = reorderColumnsSchema.parse(input);
  await requireWorkspaceManage(actor, data.workspaceId);
  const existing = await columnRepo.list(data.workspaceId);
  const validIds = new Set(existing.map((c) => c.id));
  if (!data.orderedIds.every((id) => validIds.has(id))) {
    throw new ValidationError("Una o più colonne non esistono più");
  }
  await columnRepo.reorder(data.orderedIds);
  void publishBoardChange(data.workspaceId);
}

/** Marca/smarca la colonna come "di completamento" (status done ↔ in_progress). */
export async function setColumnCompletion(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  const data = setColumnCompletionSchema.parse(input);
  const column = await requireColumnManage(actor, data.id);
  await columnRepo.setStatus(
    data.id,
    data.isCompletion ? TaskStatus.done : TaskStatus.in_progress,
  );
  void publishBoardChange(column.workspaceId);
}

export interface DeleteColumnResult {
  restore: {
    id: string;
    workspaceId: string;
    taskIds: string[];
    status: TaskStatus;
  };
}

/**
 * Elimina una colonna (soft): i suoi task vengono spostati nella prima colonna
 * rimasta. Non si può eliminare l'ultima colonna del workspace. Ritorna lo
 * snapshot necessario per un eventuale undo (`restoreColumn`).
 */
export async function deleteColumn(
  actor: AuthUser,
  input: unknown,
): Promise<DeleteColumnResult> {
  const data = deleteColumnSchema.parse(input);
  const column = await requireColumnManage(actor, data.id);
  const total = await columnRepo.countActive(column.workspaceId);
  if (total <= 1) {
    throw new ValidationError("Non puoi eliminare l'ultima colonna del workspace");
  }
  const remaining = (await columnRepo.list(column.workspaceId)).find((c) => c.id !== data.id);
  if (!remaining) throw new ValidationError("Nessuna colonna di destinazione disponibile");
  const taskIds = await columnRepo.taskIdsInColumn(data.id);
  await columnRepo.softDeleteAndReassign(data.id, {
    id: remaining.id,
    status: remaining.status,
  });
  void publishBoardChange(column.workspaceId);
  return {
    restore: {
      id: data.id,
      workspaceId: column.workspaceId,
      taskIds,
      status: column.status,
    },
  };
}

/** Ripristina una colonna eliminata (undo), coi task che vi erano stati spostati. */
export async function restoreColumn(actor: AuthUser, input: unknown): Promise<void> {
  const data = restoreColumnSchema.parse(input);
  await requireWorkspaceManage(actor, data.workspaceId);
  await columnRepo.restoreAndReassign(data.id, data.taskIds, data.status);
  void publishBoardChange(data.workspaceId);
}
