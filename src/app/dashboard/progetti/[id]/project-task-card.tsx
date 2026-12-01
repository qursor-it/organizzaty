"use client";

import { displayUserName } from "@/lib/user-name";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatRome } from "@/lib/datetime";
import { statusLabel } from "@/lib/status-badge";
import { isTaskClosed, isTaskOverdue } from "@/lib/task-status";
import { cn } from "@/lib/utils";
import {
  TaskList,
  TaskListRow,
  type TaskRowData,
  type TaskRowPatch,
} from "../../_components/task-list-row";
import { EmptyState } from "../../_components/empty-state";
import { SectionCard } from "../../_components/section-card";
import { loadClosedProjectTasksAction, updateProjectTaskAction } from "./actions";
import { groupProjectTasks, type TaskFilter } from "./project-metrics";
import { ProjectTaskAdd } from "./project-task-add";
import { toProjectTaskRow, type ProjectTaskRow } from "./project-task-row";

const FILTERS: { value: TaskFilter; label: string }[] = [
  { value: "aperti", label: "Aperti" },
  { value: "miei", label: "Miei" },
  { value: "scaduti", label: "Scaduti" },
  { value: "tutti", label: "Tutti" },
];

/** I gruppi dei conclusi partono chiusi: si caricano solo se li si apre. */
const INITIALLY_COLLAPSED = ["done", "cancelled"];

/**
 * Card «Task» della pagina progetto: il centro operativo. Task raggruppati per
 * stato nell'ordine di urgenza (v. groupProjectTasks), filtri rapidi, aggiunta
 * rapida in testa e modifica inline di stato/priorità/assegnatario con
 * aggiornamento ottimistico. Il click apre il modal di modifica rapida (?task=),
 * lo stesso della kanban.
 *
 * Gli aperti arrivano tutti con la pagina; i conclusi a blocchi, solo quando
 * si apre il loro gruppo («Mostra altri» per i successivi). I conteggi dei
 * gruppi conclusi vengono dalle statistiche sul DB, non da quanti ne sono
 * stati caricati.
 */
export function ProjectTaskCard({
  projectId,
  clientId,
  basePath,
  actorId,
  initialOpenTasks,
  openTotal,
  closedCounts,
  users,
  userNames,
  canEdit,
  canAdd,
  workspaces,
  defaultWorkspaceId,
}: {
  projectId: string;
  clientId: string;
  basePath: string;
  actorId: string;
  initialOpenTasks: ProjectTaskRow[];
  /** Aperti sul DB: se supera quelli caricati la card lo dice. */
  openTotal: number;
  closedCounts: { done: number; cancelled: number };
  users: { id: string; name: string }[];
  /** Nomi di tutti i membri che compaiono come assegnatari (anche disattivati), da `resolveUserNames`. */
  userNames: Record<string, string>;
  canEdit: boolean;
  canAdd: boolean;
  workspaces: { id: string; name: string }[];
  defaultWorkspaceId: string | null;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<TaskFilter>("aperti");
  const [openTasks, setOpenTasks] = useState(initialOpenTasks);
  /** Conclusi caricati finora; null = da (ri)caricare alla prossima apertura. */
  const [closedNames, setClosedNames] = useState<Record<string, string>>({});
  const [closedTasks, setClosedTasks] = useState<ProjectTaskRow[] | null>(null);
  const [closedPage, setClosedPage] = useState(0);
  /**
   * Ultimo caricamento dei conclusi fallito: l'effect qui sotto non riprova da
   * solo (ripartirebbe a ogni fine transizione, all'infinito), si riprova dal
   * bottone «Riprova».
   */
  const [closedFailed, setClosedFailed] = useState(false);
  const [collapsed, setCollapsed] = useState(() => new Set(INITIALLY_COLLAPSED));
  const [loadingClosed, startLoadingClosed] = useTransition();
  const [, startPatch] = useTransition();

  // Dopo un refresh della pagina (task creato, modificato dal modal…) i dati
  // del server vincono; i conclusi si ricaricano se il loro gruppo è aperto.
  useEffect(() => {
    setOpenTasks(initialOpenTasks);
    setClosedTasks(null);
    setClosedPage(0);
    setClosedFailed(false);
  }, [initialOpenTasks]);

  const closedTotal = closedCounts.done + closedCounts.cancelled;
  const closedGroupOpen = INITIALLY_COLLAPSED.some(
    (s) => !collapsed.has(s) && (s !== "cancelled" || filter === "tutti"),
  );

  function loadClosed(page: number) {
    startLoadingClosed(async () => {
      const res = await loadClosedProjectTasksAction(projectId, page);
      if (!res.ok) {
        setClosedFailed(true);
        toast.error(res.error);
        return;
      }
      setClosedFailed(false);
      setClosedNames((prev) => ({ ...prev, ...res.userNames }));
      const rows = res.data.items.map(toProjectTaskRow);
      setClosedTasks((prev) => (page === 1 || !prev ? rows : [...prev, ...rows]));
      setClosedPage(page);
    });
  }

  useEffect(() => {
    if (
      closedGroupOpen &&
      closedTasks === null &&
      closedTotal > 0 &&
      !loadingClosed &&
      !closedFailed
    ) {
      loadClosed(1);
    }
    // loadClosed è ricreata a ogni render ma non dipende da stato proprio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closedGroupOpen, closedTasks, closedTotal, loadingClosed, closedFailed]);

  const now = useMemo(() => new Date(), []);
  const allTasks = useMemo(() => {
    const openIds = new Set(openTasks.map((t) => t.id));
    return [...openTasks, ...(closedTasks ?? []).filter((t) => !openIds.has(t.id))];
  }, [openTasks, closedTasks]);
  const groups = groupProjectTasks(allTasks, filter, { actorId, now });

  function patch(taskId: string, p: TaskRowPatch) {
    const prevOpen = openTasks;
    const prevClosed = closedTasks;
    const apply = (ts: ProjectTaskRow[]) =>
      ts.map((t) =>
        t.id === taskId
          ? {
              ...t,
              ...(p.status !== undefined ? { status: p.status } : {}),
              ...(p.priority !== undefined ? { priority: p.priority } : {}),
              ...(p.assignedToId !== undefined ? { assignedToId: p.assignedToId } : {}),
            }
          : t,
      );
    setOpenTasks(apply);
    setClosedTasks((ts) => (ts ? apply(ts) : ts));
    startPatch(async () => {
      const res = await updateProjectTaskAction(projectId, taskId, {
        ...(p.status !== undefined ? { status: p.status } : {}),
        ...(p.priority !== undefined ? { priority: p.priority } : {}),
        ...(p.assignedToId !== undefined ? { assignedToId: p.assignedToId ?? "" } : {}),
      });
      if (!res.ok) {
        setOpenTasks(prevOpen);
        setClosedTasks(prevClosed);
        toast.error(res.error);
      }
    });
  }

  function toggle(status: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  }

  function toRowData(t: ProjectTaskRow): TaskRowData {
    return {
      id: t.id,
      code: t.code,
      title: t.title,
      status: t.status,
      priority: t.priority,
      isPrivate: t.isPrivate,
      assignedToId: t.assignedToId,
      assigneeName: t.assignedToId
        ? displayUserName(
            closedNames[t.assignedToId] ??
              userNames[t.assignedToId] ??
              users.find((u) => u.id === t.assignedToId)?.name,
          )
        : null,
      // Cliente e progetto sono impliciti nella pagina.
      clientName: null,
      projectName: null,
    };
  }

  const openCount = openTasks.filter((t) => !isTaskClosed(t.status)).length;
  const hasAnyTask = openTotal + closedTotal > 0;
  const visibleCount = groups.reduce(
    (n, g) => n + (isTaskClosed(g.status) ? closedCountFor(g.status) : g.tasks.length),
    0,
  );

  function closedCountFor(status: string): number {
    return status === "done" ? closedCounts.done : closedCounts.cancelled;
  }

  return (
    <SectionCard
      id="task"
      title="Task"
      icon={ListChecks}
      count={openCount}
      action={
        <div
          role="group"
          aria-label="Filtra i task"
          className="inline-flex h-8 items-center rounded-lg bg-muted p-[3px] text-muted-foreground"
        >
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={cn(
                "inline-flex h-full items-center rounded-md px-2 text-xs font-medium whitespace-nowrap transition-all",
                filter === f.value
                  ? "bg-background text-foreground shadow-sm"
                  : "text-foreground/60 hover:text-foreground",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      }
      contentClassName="space-y-4"
    >
      {canAdd ? (
        <ProjectTaskAdd
          projectId={projectId}
          clientId={clientId}
          users={users}
          workspaces={workspaces}
          defaultWorkspaceId={defaultWorkspaceId}
        />
      ) : null}

      {!hasAnyTask ? (
        <EmptyState title="Nessun task in questo progetto" />
      ) : visibleCount === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          Nessun task per questo filtro.
        </p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => {
            const closedGroup = isTaskClosed(g.status);
            const count = closedGroup ? closedCountFor(g.status) : g.tasks.length;
            if (count === 0) return null;
            const isCollapsed = collapsed.has(g.status);
            return (
              <section key={g.status} aria-label={statusLabel("task", g.status)}>
                <button
                  type="button"
                  onClick={() => toggle(g.status)}
                  aria-expanded={!isCollapsed}
                  className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground"
                >
                  {isCollapsed ? (
                    <ChevronRight className="size-3.5" />
                  ) : (
                    <ChevronDown className="size-3.5" />
                  )}
                  {statusLabel("task", g.status)}
                  <span className="tabular-nums">· {count}</span>
                </button>
                {isCollapsed ? null : (
                  <>
                    {g.tasks.length > 0 ? (
                      <TaskList>
                        {g.tasks.map((t) => (
                          <TaskListRow
                            key={t.id}
                            task={toRowData(t)}
                            onOpen={() =>
                              router.push(`${basePath}?task=${t.code ?? t.id}`, { scroll: false })
                            }
                            users={users}
                            onPatch={canEdit ? patch : undefined}
                            meta={<TaskMeta task={t} now={now} />}
                          />
                        ))}
                      </TaskList>
                    ) : null}
                    {closedGroup && loadingClosed && g.tasks.length === 0 ? (
                      <p className="px-3 py-2 text-sm text-muted-foreground">Caricamento…</p>
                    ) : null}
                    {closedGroup && closedFailed && !loadingClosed && closedTasks === null ? (
                      <p className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
                        Impossibile caricare i task conclusi.
                        <Button type="button" variant="ghost" size="sm" onClick={() => loadClosed(1)}>
                          Riprova
                        </Button>
                      </p>
                    ) : null}
                    {closedGroup &&
                    g.status === "done" &&
                    closedTasks !== null &&
                    closedTasks.length < closedTotal ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="mt-1"
                        disabled={loadingClosed}
                        onClick={() => loadClosed(closedPage + 1)}
                      >
                        {loadingClosed ? "Caricamento…" : "Mostra altri"}
                      </Button>
                    ) : null}
                  </>
                )}
              </section>
            );
          })}
          {openTotal > openTasks.length ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              Mostrati {openTasks.length} task aperti su {openTotal}: gli altri sono nella lista
              Task.
            </p>
          ) : null}
        </div>
      )}
    </SectionCard>
  );
}

/** Scadenza (rossa se superata), subtask fatti/totali e ore registrate. */
function TaskMeta({ task, now }: { task: ProjectTaskRow; now: Date }) {
  const overdue = isTaskOverdue(task, now);
  return (
    <span className="flex items-center gap-3">
      {task.dueDate ? (
        <span className={cn(overdue && "font-medium text-rose-700 dark:text-rose-300")}>
          {formatRome(new Date(task.dueDate), { day: "numeric", month: "short" })}
        </span>
      ) : null}
      {task.subtasksTotal > 0 ? (
        <span className="flex items-center gap-1" title="Subtask completati">
          <ListChecks className="size-3" />
          {task.subtasksDone}/{task.subtasksTotal}
        </span>
      ) : null}
      {task.actualHours > 0 ? (
        <span title="Ore registrate">
          {task.actualHours.toLocaleString("it-IT", { maximumFractionDigits: 1 })}h
        </span>
      ) : null}
    </span>
  );
}

