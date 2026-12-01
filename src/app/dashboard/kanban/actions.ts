"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import {
  archiveTask,
  archiveTaskManually,
  createTask,
  reorderBoardTasks,
  restoreTask,
  unarchiveTask,
  updateTask,
} from "@/modules/tasks/task.service";

export interface MovedTask {
  id: string;
  code: string | null;
  title: string;
  status: string;
  priority: string;
  type: string | null;
  clientId: string | null;
  projectId: string | null;
  assignedToId: string | null;
  dueDate: string | null;
  isPrivate: boolean;
  workspaceId: string | null;
  columnId: string | null;
  sortOrder: number;
}

const KANBAN_PATHS = ["/dashboard/kanban", "/dashboard/kanban-personale"];

function revalidateBoards() {
  for (const p of KANBAN_PATHS) revalidatePath(p);
}

export type KanbanResult =
  | { ok: true }
  | { ok: false; error: string };

export type CreateResult =
  | { ok: true; task: MovedTask }
  | { ok: false; error: string };

/**
 * Riordina/sposta i task di una colonna dopo un drag: `orderedIds` è l'ordine
 * finale della colonna di destinazione (include il task appena spostato). Gestisce
 * sia il riordino nella stessa colonna sia lo spostamento tra colonne.
 */
export async function reorderTasksAction(
  columnId: string,
  orderedIds: string[],
): Promise<KanbanResult> {
  try {
    const actor = await requireUser();
    await reorderBoardTasks(actor, { columnId, orderedIds });
    // Nessun revalidatePath: la card è già stata spostata in modo ottimistico
    // e BoardSyncProvider ignora l'eco SSE della propria mutation (vedi
    // kanban-board.tsx, expectOwnBumpRef) — un secondo render qui sarebbe
    // solo sprecato.
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Sposta un task in un altro workspace (drag della card su un tab). */
export async function moveTaskWorkspaceAction(
  taskId: string,
  workspaceId: string,
): Promise<KanbanResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, { workspaceId });
    // A differenza di reorderTasksAction qui serve: i tab dei workspace sono
    // <Link prefetch> e la board di destinazione è già nella cache del router
    // SENZA il task. L'eco SSE propria è ignorata (expectOwnBumpRef), quindi
    // nessuno la invaliderebbe e aprendo quel tab il task non comparirebbe
    // fino a un refresh (BOARD-44). revalidatePath da una Server Action
    // svuota la cache del router lato client.
    revalidateBoards();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export interface TaskQuickEditState {
  error?: string;
  success?: string;
}

/** Modifica rapida di un task dal modal della kanban. */
export async function updateTaskKanbanAction(
  _prev: TaskQuickEditState,
  formData: FormData,
): Promise<TaskQuickEditState> {
  const id = String(formData.get("id") ?? "");
  try {
    const actor = await requireUser();
    // La descrizione è di norma un documento collaborativo live (Yjs +
    // Hocuspocus, vedi RichField in task-quick-edit-dialog.tsx): in quel caso
    // il form non porta "description" e questa Server Action non deve
    // leggerlo/inviarlo. Se il sidecar/WS non è raggiungibile arriva davvero
    // col form (fallback, vedi readCollabField — stesso pattern di
    // updateNoteAction).
    await updateTask(actor, id, {
      title: String(formData.get("title") ?? ""),
      description: readCollabField(formData, "description"),
      columnId: String(formData.get("columnId") ?? ""),
      priority: String(formData.get("priority") ?? ""),
      type: String(formData.get("type") ?? ""),
      assignedToId: String(formData.get("assignedToId") ?? ""),
      clientId: String(formData.get("clientId") ?? ""),
      projectId: String(formData.get("projectId") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      dueDate: String(formData.get("dueDate") ?? ""),
      estimatedHours: String(formData.get("estimatedHours") ?? ""),
      workspaceId: String(formData.get("workspaceId") ?? ""),
    });
    return { success: "Task aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/** Elimina un task direttamente dal modal kanban. */
export async function archiveTaskKanbanAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const actor = await requireUser();
  await archiveTask(actor, id);
  revalidateBoards();
}

/** Archivia un task (esce dalla board, resta consultabile nell'archivio). */
export async function archiveTaskManuallyAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const actor = await requireUser();
  await archiveTaskManually(actor, id);
  revalidateBoards();
}

/** Riapre un task archiviato. */
export async function unarchiveTaskAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const actor = await requireUser();
  await unarchiveTask(actor, id);
  revalidateBoards();
}

/** Ripristina un task appena eliminato (undo dal toast "Annulla"). */
export async function restoreTaskAction(
  id: string,
  status: string,
): Promise<KanbanResult> {
  try {
    const actor = await requireUser();
    await restoreTask(actor, id, status);
    // Nessuna revalidatePath: il chiamante fa già router.refresh() al successo
    // (task-quick-edit-dialog.tsx, undo dal toast di eliminazione).
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Assegna un task a un utente. */
export async function assignTaskAction(
  taskId: string,
  assignedToId: string,
): Promise<KanbanResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, { assignedToId });
    // Vedi il commento in reorderTasksAction: ottimistico + eco SSE ignorata.
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Cambia la priorità di un task (click diretto sull'icona in card). */
export async function updateTaskPriorityAction(
  taskId: string,
  priority: string,
): Promise<KanbanResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, { priority });
    // Vedi il commento in reorderTasksAction: ottimistico + eco SSE ignorata.
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Cambia il tipo (bug/feature) di un task; stringa vuota = azzera. */
export async function updateTaskTypeAction(
  taskId: string,
  type: string,
): Promise<KanbanResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, { type });
    // Vedi il commento in reorderTasksAction: ottimistico + eco SSE ignorata.
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Creazione rapida di un task in fondo a una colonna. */
export async function createBoardTaskAction(input: {
  title: string;
  columnId: string;
  clientId?: string;
  assignedToId?: string;
  isPrivate?: boolean;
  workspaceId?: string;
}): Promise<CreateResult> {
  try {
    const actor = await requireUser();
    const t = await createTask(actor, {
      title: input.title,
      columnId: input.columnId,
      clientId: input.clientId ?? "",
      assignedToId: input.assignedToId ?? "",
      isPrivate: input.isPrivate ?? false,
      workspaceId: input.workspaceId,
    });
    // Vedi il commento in reorderTasksAction: ottimistico + eco SSE ignorata.
    return {
      ok: true,
      task: {
        id: t.id,
        code: t.code,
        title: t.title,
        status: t.status,
        priority: t.priority,
        type: t.type,
        clientId: t.clientId,
        projectId: t.projectId,
        assignedToId: t.assignedToId,
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
        isPrivate: t.ownerId !== null,
        workspaceId: t.workspaceId ?? null,
        columnId: t.columnId,
        sortOrder: t.sortOrder,
      },
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
