"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createSubtask,
  deleteSubtask,
  reorderSubtasks,
  updateSubtask,
} from "@/modules/tasks/task.service";

export type SubtaskResult = { ok: true } | { ok: false; error: string };
export type SubtaskCreateResult =
  | { ok: true; subtask: { id: string; title: string; done: boolean } }
  | { ok: false; error: string };

export async function addSubtaskAction(
  taskId: string,
  title: string,
): Promise<SubtaskCreateResult> {
  try {
    const actor = await requireUser();
    const subtask = await createSubtask(actor, { taskId, title });
    return {
      ok: true,
      subtask: { id: subtask.id, title: subtask.title, done: subtask.done },
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function toggleSubtaskAction(
  id: string,
  done: boolean,
): Promise<SubtaskResult> {
  try {
    const actor = await requireUser();
    await updateSubtask(actor, id, { done });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function renameSubtaskAction(
  id: string,
  title: string,
): Promise<SubtaskResult> {
  try {
    const actor = await requireUser();
    await updateSubtask(actor, id, { title });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function deleteSubtaskAction(id: string): Promise<SubtaskResult> {
  try {
    const actor = await requireUser();
    await deleteSubtask(actor, id);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function reorderSubtasksAction(
  taskId: string,
  orderedIds: string[],
): Promise<SubtaskResult> {
  try {
    const actor = await requireUser();
    await reorderSubtasks(actor, { taskId, orderedIds });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
