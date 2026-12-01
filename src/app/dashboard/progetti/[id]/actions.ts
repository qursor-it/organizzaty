"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createTask,
  listProjectTasks,
  updateTask,
} from "@/modules/tasks/task.service";
import { updateProject } from "@/modules/projects/project.service";
import { resolveUserNames } from "@/modules/users/user.service";
import type { PaginatedProjectTasks } from "@/modules/tasks/task.types";

export interface ProjectTaskState {
  error?: string;
  success?: string;
}

/**
 * Aggiunta rapida dalla card Task. Il task nasce nel workspace indicato (la
 * board del progetto, o quella scelta accanto al campo): senza, non
 * comparirebbe su nessuna kanban.
 */
export async function createProjectTaskAction(
  _prev: ProjectTaskState,
  formData: FormData,
): Promise<ProjectTaskState> {
  const projectId = String(formData.get("projectId") ?? "");
  try {
    const actor = await requireUser();
    await createTask(actor, {
      title: String(formData.get("title") ?? ""),
      projectId,
      clientId: String(formData.get("clientId") ?? ""),
      assignedToId: String(formData.get("assignedToId") ?? ""),
      priority: String(formData.get("priority") ?? "medium"),
      dueDate: String(formData.get("dueDate") ?? ""),
      workspaceId: String(formData.get("workspaceId") ?? ""),
    });
    return { success: "Task creato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export interface ProjectHeaderState {
  error?: string;
  success?: string;
}

/** Salvataggio inline di titolo e responsabile dalla pagina di dettaglio progetto. */
export async function updateProjectHeaderAction(
  _prev: ProjectHeaderState,
  formData: FormData,
): Promise<ProjectHeaderState> {
  const id = String(formData.get("id") ?? "");
  try {
    const actor = await requireUser();
    await updateProject(actor, id, {
      name: String(formData.get("name") ?? ""),
      managerId: String(formData.get("managerId") ?? ""),
    });
    // Nessun revalidatePath: il chiamante (project-header-fields.tsx) mostra
    // titolo e manager dal proprio stato locale, già aggiornato — un render qui
    // non servirebbe a nulla, solo a rifare la pagina ad ogni pausa di digitazione.
    return { success: "Progetto salvato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/** Cambio stato dall'header (StatusAutoSelect): lancia in caso di errore. */
export async function changeProjectStatusAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await updateProject(actor, String(formData.get("id") ?? ""), {
    status: String(formData.get("status") ?? ""),
  });
}

export type ProjectActionResult = { ok: true } | { ok: false; error: string };

/** Preventivo di riferimento dalla card Dettagli; "" lo toglie. */
export async function setProjectQuoteAction(
  projectId: string,
  quoteId: string,
): Promise<ProjectActionResult> {
  try {
    const actor = await requireUser();
    await updateProject(actor, projectId, { quoteId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** «Mostra altri» dei task conclusi nella card Task. */
export async function loadClosedProjectTasksAction(
  projectId: string,
  page: number,
): Promise<
  | { ok: true; data: PaginatedProjectTasks; userNames: Record<string, string> }
  | { ok: false; error: string }
> {
  try {
    const actor = await requireUser();
    const data = await listProjectTasks(actor, projectId, { scope: "closed", page });
    const names = await resolveUserNames(
      data.items.flatMap((t) => (t.assignedToId ? [t.assignedToId] : [])),
    );
    return { ok: true, data, userNames: Object.fromEntries(names) };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export type ProjectTaskActionResult =
  | { ok: true }
  | { ok: false; error: string };

/** Modifica rapida (stato/priorità/assegnatario) di un task dalla card Task. */
export async function updateProjectTaskAction(
  projectId: string,
  taskId: string,
  patch: { status?: string; priority?: string; assignedToId?: string },
): Promise<ProjectTaskActionResult> {
  try {
    const actor = await requireUser();
    await updateTask(actor, taskId, patch);
    revalidatePath(`/dashboard/progetti/${projectId}`);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
