import "server-only";

import { listAttachments } from "@/modules/attachments/attachment.service";
import { listComments } from "@/modules/comments/comment.service";
import { listNotes } from "@/modules/notes/note.service";
import { getTask, listSubtasks, listTimeEntries } from "@/modules/tasks/task.service";
import type { AuthUser } from "@/lib/permissions";
import type { QuickEditPayload } from "@/app/dashboard/kanban/task-quick-edit-dialog";

/**
 * Assembla il payload del modal di modifica rapida di un task: il task più i
 * suoi dati "pesanti" (commenti, subtask, note collegate, allegati immagine,
 * tempo tracciato). È l'UNICA sorgente per questa forma, condivisa da:
 *  - il render server delle board (`?task=` — deep-link / apertura da hard load);
 *  - la rotta client `GET /api/v1/tasks/[id]/quick-edit`, usata dalla board per
 *    aprire il modal senza un round-trip RSC (nessun re-fetch dell'intera board,
 *    nessun flash dello scheletro).
 * Tenendole allineate, apertura via deep-link e apertura via click restituiscono
 * esattamente gli stessi dati.
 *
 * `ref` può essere il code (`HUB-12`) o l'id del task: `getTask` li risolve
 * entrambi. Ritorna `null` se il task non esiste o non è accessibile all'attore.
 */
export async function loadTaskQuickEditPayload(
  actor: AuthUser,
  ref: string,
): Promise<QuickEditPayload | null> {
  const detail = await getTask(actor, ref).catch(() => null);
  if (!detail) return null;

  const [comments, subtasks, notes, attachments, entries] = await Promise.all([
    listComments(actor, { entityType: "task", entityId: detail.id }).catch(
      () => [],
    ),
    listSubtasks(actor, detail.id).catch(() => []),
    listNotes(actor, { taskId: detail.id, pageSize: 100 })
      .then((r) => r.items.map((n) => ({ id: n.id, title: n.title, type: n.type, content: n.content })))
      .catch(() => []),
    listAttachments(actor, "task", detail.id).catch(() => []),
    listTimeEntries(actor, detail.id).catch(() => []),
  ]);

  const attachmentViews = attachments.map((a) => ({
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    fileSize: a.fileSize,
  }));

  return {
    task: {
      id: detail.id,
      code: detail.code,
      title: detail.title,
      description: detail.description,
      status: detail.status,
      priority: detail.priority,
      type: detail.type,
      assignedToId: detail.assignedToId,
      startDate: detail.startDate ? detail.startDate.toISOString() : null,
      dueDate: detail.dueDate ? detail.dueDate.toISOString() : null,
      estimatedHours: detail.estimatedHours,
      actualHours: detail.actualHours,
      workspaceId: detail.workspaceId,
      clientId: detail.clientId,
      // Il nome cliente non serve al dialog (risolve dai `clients` in prop):
      // lo lasciamo null per non dover ricaricare la lista clienti qui.
      clientName: null,
      projectId: detail.projectId,
      columnId: detail.columnId,
      archivedAt: detail.archivedAt ? detail.archivedAt.toISOString() : null,
      createdAt: detail.createdAt.toISOString(),
      updatedAt: detail.updatedAt.toISOString(),
    },
    comments,
    subtasks,
    notes,
    attachments: attachmentViews,
    entries,
  };
}
