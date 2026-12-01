"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { messageFromError, ValidationError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import { deleteAttachment, uploadAttachment } from "@/modules/attachments/attachment.service";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { addTimeEntry, archiveTask, updateTask } from "@/modules/tasks/task.service";

export interface TaskDetailState {
  error?: string;
  success?: string;
  updatedAt?: string;
}

export async function updateTaskDetailAction(
  _prev: TaskDetailState,
  formData: FormData,
): Promise<TaskDetailState> {
  const id = String(formData.get("id") ?? "");
  try {
    const actor = await requireUser();
    // La descrizione è di norma un documento collaborativo live (Yjs +
    // Hocuspocus, vedi RichField in task-detail.tsx): in quel caso il form non
    // porta alcun campo "description" e questa Server Action non deve
    // leggerlo/inviarlo, altrimenti sovrascriverebbe con un valore stantio la
    // colonna Task.description che il sidecar persiste in autonomia. Se
    // invece il sidecar/WS non è raggiungibile, RichField degrada a un editor
    // classico form-submitted e "description" arriva davvero col form (vedi
    // readCollabField, stesso pattern di updateNoteAction).
    const updated = await updateTask(actor, id, {
      title: String(formData.get("title") ?? ""),
      description: readCollabField(formData, "description"),
      status: String(formData.get("status") ?? ""),
      priority: String(formData.get("priority") ?? ""),
      type: String(formData.get("type") ?? ""),
      assignedToId: String(formData.get("assignedToId") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      dueDate: String(formData.get("dueDate") ?? ""),
      estimatedHours: String(formData.get("estimatedHours") ?? ""),
      workspaceId: String(formData.get("workspaceId") ?? ""),
      clientId: String(formData.get("clientId") ?? ""),
      projectId: String(formData.get("projectId") ?? ""),
      expectedUpdatedAt: String(formData.get("expectedUpdatedAt") ?? ""),
    });
    return { success: "Task aggiornato", updatedAt: updated.updatedAt.toISOString() };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function addTimeEntryAction(
  _prev: TaskDetailState,
  formData: FormData,
): Promise<TaskDetailState> {
  const taskId = String(formData.get("taskId") ?? "");
  try {
    const actor = await requireUser();
    const hours = Number(formData.get("hours") ?? 0) || 0;
    const minutes = Number(formData.get("minutes") ?? 0) || 0;
    await addTimeEntry(actor, {
      taskId,
      minutes: hours * 60 + minutes,
      note: String(formData.get("note") ?? ""),
      workedAt: String(formData.get("workedAt") ?? ""),
    });
    return { success: "Tempo registrato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function archiveTaskAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  const actor = await requireUser();
  await archiveTask(actor, id);
  revalidatePath("/dashboard/task");
}

export async function uploadTaskImageAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const taskId = String(formData.get("taskId") ?? "");
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    // Controllo sulla dimensione dichiarata PRIMA di bufferizzare l'intero
    // file con arrayBuffer(): il service rifà lo stesso controllo, ma solo
    // dopo aver già materializzato il Buffer in memoria (vedi lo stesso
    // controllo in api/v1/attachments/route.ts).
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ValidationError("File troppo grande");
    }
    await uploadAttachment(actor, {
      entityType: "task",
      entityId: taskId,
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      data: Buffer.from(await file.arrayBuffer()),
    });
  }
  // Nessuna revalidatePath: TaskAttachmentButton fa già router.refresh() al successo.
}

export async function deleteTaskImageAction(
  taskId: string,
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  await deleteAttachment(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: TaskAttachmentsPanel/Menu fa già router.refresh() al successo.
}
