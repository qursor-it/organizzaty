import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Columns3 } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { canEditWorkspace } from "@/modules/workspaces/workspace.permissions";
import { loadKanbanShell, resolveProjectFilter, type KanbanSearchParams } from "./board-page-data";
import { KanbanPane } from "./kanban-pane";
import { KanbanPaneSkeleton } from "./kanban-pane-skeleton";
import { WorkspaceBar, WorkspaceControls } from "./workspace-bar";

const BASE_PATH = "/dashboard/kanban";

export default async function KanbanPage({
  searchParams,
}: {
  searchParams: Promise<KanbanSearchParams>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const sp = await searchParams;
  const { view, workspaces, selectedId, selectedWs } = await loadKanbanShell(
    actor,
    sp,
    { personal: false },
  );

  const canManage = selectedWs ? canEditWorkspace(actor, selectedWs) : false;
  const workspaceOptions = workspaces.map((w) => ({ id: w.id, name: w.name, key: w.key }));

  return (
    // `data-full-width`: la board usa tutta la larghezza dello schermo
    // (vedi il commento in dashboard/layout.tsx).
    <div
      data-full-width
      className="flex h-[calc(100dvh-5rem)] min-h-0 flex-col gap-0 overflow-hidden md:h-[calc(100dvh-6rem)]"
    >
      <WorkspaceBar
        workspaces={workspaces}
        selectedId={selectedId}
        personal={false}
        basePath={BASE_PATH}
        right={
          selectedId && selectedWs ? (
            <WorkspaceControls
              key={selectedId}
              workspaceId={selectedId}
              workspaceName={selectedWs.name}
              workspaceKey={selectedWs.key}
              basePath={BASE_PATH}
              canEdit={canManage}
            />
          ) : null
        }
      />
      {selectedId ? (
        // La chiave porta workspace e vista: cambiandoli il boundary riparte e
        // lo scheletro compare subito, invece di lasciare a schermo il
        // pannello precedente finché il server non risponde. È anche il motivo
        // per cui la board riparte pulita al cambio workspace — filtri e
        // ricerca sono relativi alla board che si stava guardando.
        <Suspense
          key={`${selectedId}:${view}`}
          fallback={
            <KanbanPaneSkeleton
              view={view}
              basePath={BASE_PATH}
              workspaceId={selectedId}
            />
          }
        >
          <KanbanPane
            actor={actor}
            view={view}
            workspaceId={selectedId}
            taskId={sp.task}
            initialProjectId={resolveProjectFilter(sp.project)}
            personal={false}
            basePath={BASE_PATH}
            canManage={canManage}
            workspaces={workspaceOptions}
          />
        </Suspense>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-center">
          <Columns3 className="h-8 w-8 text-muted-foreground/50" aria-hidden />
          <p className="text-muted-foreground">
            Nessun workspace. Crea il primo per iniziare.
          </p>
        </div>
      )}
    </div>
  );
}
