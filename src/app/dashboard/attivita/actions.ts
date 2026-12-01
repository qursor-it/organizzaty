"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import {
  createActivity,
  deleteActivity,
  moveActivity,
  promoteToTask,
  rescheduleOverdueToToday,
  respondFromActivities,
  updateActivity,
} from "@/modules/activities/activity.service";

/**
 * Server action della sezione Attività: orchestrano il service (zero logica
 * qui) e rinfrescano anche il Calendario, che mostra le attività con data.
 */
function revalidate() {
  // Tutto il layout: oltre a Attività e Calendario cambia il contatore nel menu.
  revalidatePath("/dashboard", "layout");
}

async function run(fn: () => Promise<unknown>): Promise<ActionResult> {
  try {
    await fn();
    revalidate();
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function createActivityAction(input: unknown): Promise<ActionResult> {
  return run(async () => createActivity(await requireUser(), input));
}

export async function updateActivityAction(id: string, input: unknown): Promise<ActionResult> {
  return run(async () => updateActivity(await requireUser(), id, input));
}

export async function deleteActivityAction(id: string): Promise<ActionResult> {
  return run(async () => deleteActivity(await requireUser(), id));
}

export async function moveActivityAction(id: string, input: unknown): Promise<ActionResult> {
  return run(async () => moveActivity(await requireUser(), id, input));
}

/** Crea il task dall'attività; restituisce il codice per il messaggio di conferma. */
export async function promoteToTaskAction(id: string): Promise<ActionResult & { code?: string }> {
  try {
    const task = await promoteToTask(await requireUser(), id);
    revalidate();
    return { ok: true, code: task.code };
  } catch (error) {
    return actionError(error);
  }
}

export async function rescheduleOverdueAction(): Promise<ActionResult> {
  return run(async () => rescheduleOverdueToToday(await requireUser()));
}

export async function respondToEventAction(eventId: string, status: string): Promise<ActionResult> {
  return run(async () => respondFromActivities(await requireUser(), eventId, status));
}
