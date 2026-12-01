"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createPlannerTask,
  movePlannerTask,
  updateTask,
} from "@/modules/tasks/task.service";

/**
 * Server action della vista mobile planner: orchestrano i service dei task
 * (zero business logic qui) e rinfrescano planner + board kanban, dato che
 * titolo/scadenza/stato sono visibili anche sulle card delle board.
 */
const PLANNER_PATHS = [
  "/kanban/mobile",
  "/dashboard/kanban",
  "/dashboard/kanban-personale",
];

function revalidatePlanner() {
  for (const p of PLANNER_PATHS) revalidatePath(p);
}

export type PlannerResult = { ok: true } | { ok: false; error: string };

/** Task appena creato, serializzato per l'inserimento ottimistico nella lista. */
export interface PlannerCreatedTask {
  id: string;
  title: string;
  status: string;
  isPrivate: boolean;
  dueDate: string | null;
  plannerOrder: number;
}

export type PlannerCreateResult =
  | { ok: true; task: PlannerCreatedTask }
  | { ok: false; error: string };

/** Crea un task dal composer di un giorno (o di "Senza data"), col toggle pubblico/privato. */
export async function createPlannerTaskAction(input: {
  title: string;
  dueDay: string | null;
  isPrivate: boolean;
}): Promise<PlannerCreateResult> {
  try {
    const actor = await requireUser();
    const t = await createPlannerTask(actor, input);
    revalidatePlanner();
    return {
      ok: true,
      task: {
        id: t.id,
        title: t.title,
        status: t.status,
        isPrivate: t.ownerId !== null,
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
        plannerOrder: t.plannerOrder,
      },
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Rinomina inline dal planner (unico campo di testo modificabile da mobile). */
export async function updateTaskTitleAction(
  taskId: string,
  title: string,
): Promise<PlannerResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, { title });
    revalidatePlanner();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Sposta il task su un giorno ("YYYY-MM-DD") o su "Senza data" (null), dalla DateSheet. */
export async function setTaskDueDayAction(
  taskId: string,
  dueDay: string | null,
): Promise<PlannerResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, { dueDate: dueDay ?? "" });
    revalidatePlanner();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Drop del drag: riordino nel giorno e/o cambio giorno in un'unica mutazione. */
export async function movePlannerTaskAction(
  taskId: string,
  dueDay: string | null,
  orderedIds: string[],
): Promise<PlannerResult> {
  try {
    const actor = await requireUser();
    await movePlannerTask(actor, { taskId, dueDay, orderedIds });
    revalidatePlanner();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Spunta/riapre un task: done ↔ todo, con la sincronizzazione colonna esistente. */
export async function toggleTaskDoneAction(
  taskId: string,
  done: boolean,
): Promise<PlannerResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, { status: done ? "done" : "todo" });
    revalidatePlanner();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
