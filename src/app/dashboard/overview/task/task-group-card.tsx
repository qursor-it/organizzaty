import Link from "next/link";
import { Equal, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRome } from "@/lib/datetime";
import { PRIORITY_ICON, statusLabel, statusTone, TONE_TEXT_CLASS, SOFT_TONE_CLASS, TONE_FG_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { TaskOverviewItem } from "@/modules/dashboard/dashboard.service";
import { TaskList, TaskListRow } from "../../_components/task-list-row";
import { daysInColumn } from "../../_components/staleness-bar";

/** Priorità come glifo, uguale alle card kanban e alle righe backlog. */
function PriorityGlyph({ priority }: { priority: string }) {
  const Icon = PRIORITY_ICON[priority] ?? Equal;
  const label = statusLabel("priority", priority);
  return (
    <span
      title={`Priorità: ${label}`}
      aria-label={`Priorità: ${label}`}
      className={cn("shrink-0", TONE_TEXT_CLASS[statusTone("priority", priority)])}
    >
      <Icon className="size-3.5" aria-hidden />
    </span>
  );
}

/** Quante righe mostrare per gruppo prima di rimandare all'elenco completo. */
const MAX_ROWS = 6;

export type GroupTone = "danger" | "warning" | "neutral";

const TONE_TITLE: Record<GroupTone, string> = {
  danger: TONE_FG_CLASS.danger,
  warning: TONE_FG_CLASS.warning,
  neutral: "",
};

const TONE_COUNT: Record<GroupTone, string> = {
  danger: SOFT_TONE_CLASS.danger,
  warning: SOFT_TONE_CLASS.warning,
  neutral: SOFT_TONE_CLASS.muted,
};

/** Data di scadenza in forma breve, o da quanto un task è fermo. */
function meta(task: TaskOverviewItem, mode: "due" | "stale"): string | null {
  if (mode === "stale") {
    const giorni = daysInColumn(task.statusChangedAt);
    return giorni <= 0 ? "fermo da oggi" : `fermo da ${giorni} g`;
  }
  if (!task.dueDate) return null;
  return formatRome(new Date(task.dueDate), { day: "2-digit", month: "short" });
}

/**
 * Un gruppo della dashboard task: intestazione con conteggio e righe in stile
 * backlog. Le righe sono in sola lettura (nessun `onPatch`): qui si guarda e
 * si apre, si modifica nel task o sulla board.
 */
export function TaskGroupCard({
  title,
  icon: Icon,
  tone = "neutral",
  tasks,
  empty,
  metaMode = "due",
  compact = false,
  className,
  moreHref,
}: {
  title: string;
  icon: LucideIcon;
  tone?: GroupTone;
  tasks: TaskOverviewItem[];
  empty: string;
  metaMode?: "due" | "stale";
  /** Colonna stretta: riga a una sola linea, senza i controlli di lato. */
  compact?: boolean;
  className?: string;
  moreHref?: string;
}) {
  const visibili = tasks.slice(0, MAX_ROWS);
  const restanti = tasks.length - visibili.length;

  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className={cn("flex items-center gap-2 text-base", TONE_TITLE[tone])}>
          <Icon className="size-4" aria-hidden />
          {title}
        </CardTitle>
        <span
          className={cn(
            "rounded-md px-2 py-0.5 text-xs font-medium tabular-nums",
            TONE_COUNT[tone],
          )}
        >
          {tasks.length}
        </span>
      </CardHeader>
      <CardContent>
        {visibili.length === 0 ? (
          <p className="py-1 text-sm text-muted-foreground">{empty}</p>
        ) : compact ? (
          <ul className="divide-y rounded-lg border">
            {visibili.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/dashboard/task/${t.code ?? t.id}`}
                  className="flex items-center gap-2 px-3 py-2 transition-colors hover:bg-muted/40"
                >
                  <PriorityGlyph priority={t.priority} />
                  <span className="min-w-0 flex-1 truncate text-sm">{t.title}</span>
                  {t.columnName ? (
                    <span className="max-w-24 shrink-0 truncate text-xs text-muted-foreground">
                      {t.columnName}
                    </span>
                  ) : null}
                  {meta(t, metaMode) ? (
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {meta(t, metaMode)}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <TaskList>
              {visibili.map((t) => (
                <TaskListRow
                  key={t.id}
                  task={{
                    id: t.id,
                    code: t.code,
                    title: t.title,
                    status: t.status,
                    priority: t.priority,
                    isPrivate: t.isPrivate,
                    assignedToId: t.assignedToId,
                    assigneeName: null,
                    clientName: t.clientName,
                    projectName: t.projectName,
                    columnName: t.columnName,
                  }}
                  href={`/dashboard/task/${t.code ?? t.id}`}
                  meta={meta(t, metaMode)}
                />
              ))}
            </TaskList>
            {restanti > 0 ? (
              <p className="pt-2 text-xs text-muted-foreground">
                e altri {restanti}
                {moreHref ? (
                  <>
                    {" · "}
                    <Link href={moreHref} className="underline underline-offset-2">
                      vedi tutti
                    </Link>
                  </>
                ) : null}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
