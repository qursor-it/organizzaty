import { canDownloadAttachment } from "@/modules/attachments/attachment.permissions";
import { canReadNotes } from "@/modules/notes/note.permissions";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { hasModuleAccess } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { listAttachments } from "@/modules/attachments/attachment.service";
import { listClientOptions } from "@/modules/clients/client.service";
import { canComment } from "@/modules/comments/comment.permissions";
import { listComments } from "@/modules/comments/comment.service";
import { listNotes } from "@/modules/notes/note.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import { canAssignToOthers } from "@/modules/tasks/task.permissions";
import { taskDetailQuerySchema } from "@/modules/tasks/task.schema";
import { getTask, listSubtasks, listTimeEntries } from "@/modules/tasks/task.service";
import { canListUsers } from "@/modules/users/user.permissions";
import { listUsers } from "@/modules/users/user.service";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";
import { PageDropZone } from "../../_components/page-drop-zone";
import { TaskDetail } from "./task-detail";

export default async function TaskDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { id } = await params;
  // Aperto dal planner mobile: "Indietro" riporta alla stessa settimana.
  const query = taskDetailQuerySchema.parse(await searchParams);
  const backHref =
    query.from === "planner"
      ? `/kanban/mobile${query.week ? `?week=${query.week}` : ""}`
      : undefined;
  const task = await getTask(actor, id).catch((e) => {
    if (e instanceof NotFoundError) return null;
    throw e;
  });
  if (!task) notFound();

  const [usersRaw, comments, entries, workspacesRaw, clients, projects, subtasks, notesRaw, attachmentsRaw] =
    await Promise.all([
      canAssignToOthers(actor) && canListUsers(actor) ? listUsers(actor) : Promise.resolve(null),
      listComments(actor, { entityType: "task", entityId: task.id }),
      listTimeEntries(actor, task.id),
      listWorkspaces(actor, task.ownerId !== null),
      listClientOptions(actor),
      canReadProjects(actor) ? listProjectOptions(actor) : [],
      listSubtasks(actor, task.id),
      canReadNotes(actor) ? listNotes(actor, { taskId: task.id, pageSize: 100 }) : { items: [] },
      canDownloadAttachment(actor, "task") ? listAttachments(actor, "task", task.id) : [],
    ]);

  const users = usersRaw
    ? usersRaw.map((u) => ({ id: u.id, name: u.name }))
    : [{ id: actor.id, name: actor.name }];
  const workspaces = workspacesRaw.map((w) => ({ id: w.id, name: w.name }));
  const notes = notesRaw.items.map((n) => ({ id: n.id, title: n.title, type: n.type, content: n.content }));
  const attachments = attachmentsRaw.map((a) => ({
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    fileSize: a.fileSize,
  }));

  return (
    <PageDropZone entityType="task" entityId={task.id} clientId={task.clientId ?? undefined} canUpload={hasModuleAccess(actor, "attachments", "write")}>
    {/* Mobile: flusso naturale, la pagina scorre col dashboard (niente altezza
        fissa che schiaccerebbe le colonne). Da lg: shell a due pannelli con
        altezza piena e scroll interno. */}
    <div className="-m-4 flex flex-col gap-0 md:-m-6 lg:h-[calc(100dvh-3rem)] lg:min-h-0 lg:overflow-hidden">
      <TaskDetail
        task={{
          id: task.id,
          code: task.code,
          title: task.title,
          description: task.description,
          status: task.status,
          priority: task.priority,
          type: task.type,
          assignedToId: task.assignedToId,
          clientId: task.clientId,
          projectId: task.projectId,
          startDate: task.startDate,
          dueDate: task.dueDate,
          estimatedHours: task.estimatedHours,
          actualHours: task.actualHours ?? 0,
          workspaceId: task.workspaceId,
          createdAt: task.createdAt,
          updatedAt: task.updatedAt,
        }}
        users={users}
        workspaces={workspaces}
        clients={clients}
        projects={projects}
        entries={entries}
        comments={comments}
        subtasks={subtasks}
        notes={notes}
        attachments={attachments}
        canManageAttachments={hasModuleAccess(actor, "attachments", "write")}
        maxUploadBytes={MAX_UPLOAD_BYTES}
        currentUserId={actor.id}
        canDeleteAny={hasModuleAccess(actor, "comments", "manage")}
        canComment={canComment(actor)}
        canCreateProject={hasModuleAccess(actor, "projects", "manage")}
        path={`/dashboard/task/${id}`}
        boardBasePath={task.ownerId !== null ? "/dashboard/kanban-personale" : "/dashboard/kanban"}
        backHref={backHref}
      />
    </div>
    </PageDropZone>
  );
}
