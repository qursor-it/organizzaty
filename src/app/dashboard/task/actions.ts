"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  archiveTask,
  createTask,
  unarchiveTask,
  updateTask,
} from "@/modules/tasks/task.service";

export interface TaskFormState {
  error?: string;
  success?: string;
}

const FIELDS = [
  "title",
  "description",
  "projectId",
  "clientId",
  "assignedToId",
  "status",
  "priority",
  "dueDate",
  "estimatedHours",
  "actualHours",
] as const;

export async function createTaskAction(
  _prev: TaskFormState,
  formData: FormData,
): Promise<TaskFormState> {
  try {
    const actor = await requireUser();
    const data: Record<string, unknown> = {};
    for (const f of FIELDS) data[f] = String(formData.get(f) ?? "");
    data.isPrivate = formData.get("isPrivate") === "on";
    await createTask(actor, data);
    return { success: "Task creato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}


/** Riapre un task archiviato (torna in board). */
export async function unarchiveTaskAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await unarchiveTask(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: task-archive-table.tsx fa già router.refresh() al successo.
}

export interface TaskInlineActionResult {
  ok: boolean;
  error?: string;
}

/** Elimina (soft delete) un task dalla lista. Permessi e audit nel service. */
export async function deleteTaskAction(taskId: string): Promise<TaskInlineActionResult> {
  try {
    const actor = await requireUser();
    await archiveTask(actor, taskId);
    revalidatePath("/dashboard/task");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/**
 * Aggiornamento inline dalla lista task (stato/priorità/assegnatario, riga
 * stile Jira). Permessi e validazione restano nel service (updateTask).
 * `assignedToId: ""` = rimuovi assegnatario (come updateProjectTaskAction).
 */
export async function updateTaskInlineAction(
  taskId: string,
  patch: { status?: string; priority?: string; assignedToId?: string },
): Promise<TaskInlineActionResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, patch);
    revalidatePath("/dashboard/task");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
