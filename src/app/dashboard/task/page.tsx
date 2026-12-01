import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { statusOptions } from "@/lib/status-badge";
import { listClientOptions } from "@/modules/clients/client.service";
import { canReadClients } from "@/modules/clients/client.permissions";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { listProjects } from "@/modules/projects/project.service";
import { canArchiveTasks, canAssignToOthers } from "@/modules/tasks/task.permissions";
import { listAllArchivedTasks, listTasks } from "@/modules/tasks/task.service";
import { canListUsers } from "@/modules/users/user.permissions";
import { listUsers, resolveUserNames } from "@/modules/users/user.service";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";
import { PageHeader } from "../_components/page-header";
import { TaskArchiveTable } from "./task-archive-table";
import { TaskCreateDialog } from "./task-create-dialog";
import { TaskDataTable } from "./task-data-table";
import { mapTaskRows } from "./task-rows";
import { TaskViewTabs } from "./view-tabs";

const TASK_STATUSES = statusOptions("task", ["archived"]);
const TASK_PRIORITIES = statusOptions("priority");

const BASE_PATH = "/dashboard/task";

export default async function TaskPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    priority?: string;
    search?: string;
    page?: string;
    pageSize?: string;
    sort?: string;
    dir?: string;
    view?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const sp = await searchParams;
  const view = sp.view === "archive" ? "archive" : "task";
  const sort = sp.sort === "title" ? "title" : undefined;
  const dir = sp.dir === "desc" ? "desc" : sp.dir === "asc" ? "asc" : undefined;
  // Convert empty string filter values to undefined (empty string = "all")
  // Query indipendenti in parallelo: riduce la latenza alla più lenta.
  const [result, projectsRes, usersRes, archived, teamWorkspaces, personalWorkspaces, clients] =
    await Promise.all([
      view === "task"
        ? listTasks(actor, {
            status: sp.status || undefined,
            priority: sp.priority || undefined,
            search: sp.search,
            page: sp.page,
            pageSize: sp.pageSize,
            sort,
            dir,
          })
        : null,
      canReadProjects(actor) ? listProjects(actor, { pageSize: 100 }) : { items: [] },
      canAssignToOthers(actor) && canListUsers(actor) ? listUsers(actor) : null,
      view === "archive"
        ? listAllArchivedTasks(actor, { page: sp.page, pageSize: sp.pageSize })
        : null,
      view === "archive" ? listWorkspaces(actor, false) : null,
      view === "archive" ? listWorkspaces(actor, true) : null,
      view === "task" && canReadClients(actor) ? listClientOptions(actor) : null,
    ]);

  const projects = projectsRes.items.map((p) => ({ id: p.id, name: p.name }));
  const users = usersRes
    ? usersRes.map((u) => ({ id: u.id, name: u.name }))
    : [{ id: actor.id, name: actor.name }];

  const clientName = new Map((clients ?? []).map((c) => [c.id, c.name]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const userNames = await resolveUserNames(
    (result?.items ?? []).flatMap((t) => (t.assignedToId ? [t.assignedToId] : [])),
  );
  const rows = mapTaskRows(result?.items ?? [], { userNames, clientName, projectName });

  const workspaceName = new Map(
    [...(teamWorkspaces ?? []), ...(personalWorkspaces ?? [])].map((w) => [w.id, w.name]),
  );
  const archivedView = (archived?.items ?? []).map((t) => ({
    ...t,
    projectName: t.projectId ? (projectName.get(t.projectId) ?? null) : null,
    workspaceName: t.workspaceId ? (workspaceName.get(t.workspaceId) ?? null) : null,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Task"
        description={
          view === "task"
            ? `${result?.total ?? 0} task.`
            : `${archived?.total ?? 0} task archiviati.`
        }
        actions={
          <>
            <TaskCreateDialog projects={projects} users={users} />
          </>
        }
      />

      <TaskViewTabs basePath={BASE_PATH} view={view} />

      {view === "archive" ? (
        <TaskArchiveTable
          tasks={archivedView}
          basePath={BASE_PATH}
          searchParams={{ view: "archive", pageSize: sp.pageSize }}
          page={archived?.page ?? 1}
          pageSize={archived?.pageSize ?? 20}
          total={archived?.total ?? 0}
        />
      ) : (
        <TaskDataTable
          initialTasks={rows}
          users={users}
          basePath={BASE_PATH}
          searchParams={{
            status: sp.status,
            priority: sp.priority,
            search: sp.search,
            sort: sp.sort,
            dir: sp.dir,
            pageSize: sp.pageSize,
          }}
          sort={sort}
          dir={dir}
          page={result!.page}
          pageSize={result!.pageSize}
          total={result!.total}
          search={sp.search ?? ""}
          status={sp.status ?? ""}
          priority={sp.priority ?? ""}
          statusOptions={TASK_STATUSES}
          priorityOptions={TASK_PRIORITIES}
          canDelete={canArchiveTasks(actor)}
        />
      )}
    </div>
  );
}
