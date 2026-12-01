import { Button } from "@/components/ui/button";
import { formatRome } from "@/lib/datetime";
import { ToastForm } from "../_components/toast-form";
import { TaskList, TaskListRow } from "../_components/task-list-row";
import { unarchiveTaskAction } from "./actions";

export interface ArchivedTaskView {
  id: string;
  code: string | null;
  title: string;
  priority: string;
  clientName: string | null;
  assigneeName: string | null;
  statusChangedAt: Date;
  archivedAt: Date;
}

function archiveDate(d: Date): string {
  return formatRome(d, { day: "2-digit", month: "short", year: "numeric" });
}

/** Archivio del workspace kanban in riga stile Jira, read-only. */
export function TaskArchiveList({ tasks }: { tasks: ArchivedTaskView[] }) {
  if (tasks.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        Nessun task archiviato in questo workspace.
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <TaskList>
        {tasks.map((t) => (
          <TaskListRow
            key={t.id}
            task={{
              id: t.id,
              code: t.code,
              title: t.title,
              status: "done",
              priority: t.priority,
              isPrivate: false,
              assignedToId: null,
              assigneeName: t.assigneeName,
              clientName: t.clientName,
              projectName: null,
            }}
            href={`/dashboard/task/${t.code ?? t.id}`}
            showStatus={false}
            meta={
              <>
                Completato il {archiveDate(t.statusChangedAt)} · Archiviato il {archiveDate(t.archivedAt)}
              </>
            }
            actions={
              // `key`: React tratta questo slot come figlio di una lista e
              // senza chiave avvisa una volta per riga — sessanta avvisi ogni
              // volta che si apre l'archivio.
              <ToastForm key="riapri" action={unarchiveTaskAction} success="Task riaperto">
                <input type="hidden" name="id" value={t.id} />
                <Button type="submit" variant="ghost" size="sm" className="h-7 px-2 text-xs">
                  Riapri
                </Button>
              </ToastForm>
            }
          />
        ))}
      </TaskList>
    </div>
  );
}
