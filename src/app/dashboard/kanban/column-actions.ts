"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createColumn,
  deleteColumn,
  renameColumn,
  reorderColumns,
  restoreColumn,
  setColumnCompletion,
} from "@/modules/kanban-columns/kanban-column.service";

// Nessuna revalidatePath in queste azioni: sono chiamate solo da
// kanban-board.tsx, che le applica in modo ottimistico e arma
// BoardSyncProvider (expectOwnBumpRef) prima di lanciarle — l'eco SSE della
// propria mutation non rifà un render, quindi non serve invalidare qui.

export type ColumnResult = { ok: true; columnId?: string } | { ok: false; error: string };

export interface ColumnRestorePayload {
  id: string;
  workspaceId: string;
  taskIds: string[];
  status: string;
}

export type DeleteColumnResult =
  | { ok: true; restore: ColumnRestorePayload }
  | { ok: false; error: string };

export async function createColumnAction(
  workspaceId: string,
  name: string,
): Promise<ColumnResult> {
  try {
    const actor = await requireUser();
    const column = await createColumn(actor, { workspaceId, name });
    return { ok: true, columnId: column.id };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function renameColumnAction(id: string, name: string): Promise<ColumnResult> {
  try {
    const actor = await requireUser();
    await renameColumn(actor, { id, name });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function reorderColumnsAction(
  workspaceId: string,
  orderedIds: string[],
): Promise<ColumnResult> {
  try {
    const actor = await requireUser();
    await reorderColumns(actor, { workspaceId, orderedIds });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function deleteColumnAction(id: string): Promise<DeleteColumnResult> {
  try {
    const actor = await requireUser();
    const result = await deleteColumn(actor, { id });
    return { ok: true, restore: result.restore };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Ripristina una colonna appena eliminata (undo dal toast "Annulla"). */
export async function restoreColumnAction(
  restore: ColumnRestorePayload,
): Promise<ColumnResult> {
  try {
    const actor = await requireUser();
    await restoreColumn(actor, restore);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function setColumnCompletionAction(
  id: string,
  isCompletion: boolean,
): Promise<ColumnResult> {
  try {
    const actor = await requireUser();
    await setColumnCompletion(actor, { id, isCompletion });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
