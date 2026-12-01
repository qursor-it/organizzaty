import { Skeleton } from "@/components/ui/skeleton";
import type { KanbanView } from "./board-page-data";
import { KanbanViewTabs } from "./view-tabs";

/**
 * Scheletro del pannello kanban, mostrato mentre il pannello nuovo carica.
 *
 * Include le tab vere, non un loro segnaposto: sono l'elemento appena
 * cliccato, e vederle sparire durante il passaggio farebbe sembrare che il
 * click non sia stato registrato. Restano anche cliccabili, così si può
 * cambiare idea a metà caricamento.
 */
export function KanbanPaneSkeleton({
  view,
  basePath,
  workspaceId,
}: {
  view: KanbanView;
  basePath: string;
  workspaceId: string;
}) {
  const tabs = <KanbanViewTabs basePath={basePath} workspaceId={workspaceId} view={view} />;

  if (view === "archive") {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 flex-col gap-3 border-b px-4 py-3 lg:px-6">
          {tabs}
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-hidden px-4 py-4 lg:px-6">
          {Array.from({ length: 6 }).map((_, r) => (
            <Skeleton key={r} className="h-14 w-full" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 lg:px-6">
      {/* Stessa riga di strumenti della board: ricerca, tab, filtro, ordina. */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 py-3">
        <Skeleton className="h-9 w-40" />
        {tabs}
        <div className="hidden h-5 w-px shrink-0 bg-border sm:block" />
        <Skeleton className="h-9 w-24" />
        <Skeleton className="h-9 w-28" />
      </div>
      <div className="flex min-h-0 flex-1 gap-3 overflow-hidden py-4">
        {Array.from({ length: 5 }).map((_, c) => (
          <div key={c} className="flex w-[calc(100vw-4rem)] shrink-0 flex-col gap-2 sm:w-72">
            <Skeleton className="h-8 w-full" />
            {Array.from({ length: 3 }).map((_, r) => (
              <Skeleton key={r} className="h-20 w-full" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
