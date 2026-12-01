import { hasModuleAccess, type AuthUser } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { loadKanbanPane, type KanbanView } from "./board-page-data";
import { KanbanBoard } from "./kanban-board";
import { TaskArchiveList } from "./task-archive-list";
import { KanbanViewTabs } from "./view-tabs";

/**
 * Pannello della kanban: board o archivio del workspace scelto.
 *
 * È l'unico pezzo lento della pagina, quindi vive dentro un `Suspense` con
 * chiave `workspace:vista` (vedi le due page). Cambiando vista o workspace la
 * chiave cambia, il boundary riparte e React mostra subito lo scheletro
 * invece di lasciare a schermo il pannello vecchio finché il server non
 * risponde. Le due board (team e personale) differiscono solo per `personal`,
 * quindi condividono questo componente invece di ripeterlo.
 */
export async function KanbanPane({
  actor,
  view,
  workspaceId,
  taskId,
  initialProjectId = null,
  personal,
  basePath,
  canManage,
  workspaces,
}: {
  actor: AuthUser;
  view: KanbanView;
  workspaceId: string;
  taskId?: string;
  /** Filtro progetto iniziale (da `?project=`), inoltrato alla board. */
  initialProjectId?: string | null;
  personal: boolean;
  basePath: string;
  canManage: boolean;
  workspaces: { id: string; name: string; key: string | null }[];
}) {
  const { tasks, columns, archived, clients, users, projects, quickEdit } =
    await loadKanbanPane(actor, { view, workspaceId, taskId, personal });

  const tabs = (
    <KanbanViewTabs
      key="kanban-view-tabs"
      basePath={basePath}
      workspaceId={workspaceId}
      view={view}
    />
  );

  if (view === "archive") {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 flex-col gap-3 border-b px-4 py-3 lg:px-6">
          {tabs}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 lg:px-6">
          <TaskArchiveList tasks={archived} />
        </div>
      </div>
    );
  }

  return (
    <KanbanBoard
      initialTasks={tasks}
      columns={columns}
      clients={clients}
      projects={projects}
      users={users}
      currentUserId={actor.id}
      personal={personal}
      workspaceId={workspaceId}
      initialProjectId={initialProjectId}
      workspaces={workspaces}
      basePath={basePath}
      selectedTask={quickEdit?.task ?? null}
      taskComments={quickEdit?.comments ?? []}
      taskSubtasks={quickEdit?.subtasks ?? []}
      taskNotes={quickEdit?.notes ?? []}
      taskAttachments={quickEdit?.attachments ?? []}
      canManageAttachments={hasModuleAccess(actor, "attachments", "write")}
      maxUploadBytes={MAX_UPLOAD_BYTES}
      taskEntries={quickEdit?.entries ?? []}
      canDeleteAnyComment={hasModuleAccess(actor, "comments", "manage")}
      canCreateProject={hasModuleAccess(actor, "projects", "manage")}
      canManageColumns={canManage}
      viewTabs={tabs}
    />
  );
}
