import Link from "next/link";
import { CalendarClock, CalendarDays, SquareCheck } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { formatRome, timeInRome } from "@/lib/datetime";
import { isTaskOverdue } from "@/lib/task-status";
import { cn } from "@/lib/utils";
import { listEvents } from "@/modules/calendar/calendar.service";
import { EmptyState } from "../../_components/empty-state";
import { SectionCard, SectionLink } from "../../_components/section-card";
import { EVENT_SOLID_CLASS, eventTone } from "../../calendario/event-tone";

/** Orizzonte della card: task e eventi entro due settimane. */
export const UPCOMING_DAYS = 14;
/** Righe mostrate nel rail. */
const MAX_ROWS = 6;

export interface UpcomingTask {
  id: string;
  code: string | null;
  title: string;
  status: string;
  dueDate: string;
}

type Row =
  | { kind: "task"; at: Date; task: UpcomingTask; overdue: boolean }
  | { kind: "event"; at: Date; id: string; title: string; allDay: boolean };

/**
 * Card «Prossime scadenze»: in un'unica lista i task aperti del progetto che
 * scadono entro {@link UPCOMING_DAYS} giorni (gli scaduti in cima, in rosso) e
 * gli eventi di calendario collegati al progetto nello stesso orizzonte.
 *
 * Gli eventi richiedono il calendario (`listEvents` lancia senza permesso):
 * senza, la card mostra i soli task invece di sparire.
 */
export async function ProjectUpcomingCard({
  actor,
  projectId,
  clientId,
  basePath,
  tasks,
  now = new Date(),
}: {
  actor: CurrentUser;
  projectId: string;
  clientId: string;
  basePath: string;
  /** Task aperti con scadenza entro l'orizzonte (scaduti compresi). */
  tasks: UpcomingTask[];
  now?: Date;
}) {
  const until = new Date(now.getTime() + UPCOMING_DAYS * 86_400_000);
  const events = await listEvents(actor, {
    projectId,
    from: now,
    to: until,
    pageSize: MAX_ROWS,
  }).catch(() => null);

  const rows: Row[] = [
    ...tasks.map(
      (t): Row => ({
        kind: "task",
        at: new Date(t.dueDate),
        task: t,
        overdue: isTaskOverdue(t, now),
      }),
    ),
    ...(events?.items ?? []).map(
      (e): Row => ({ kind: "event", at: e.startAt, id: e.id, title: e.title, allDay: e.allDay }),
    ),
  ]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, MAX_ROWS);

  const tone = eventTone(clientId);

  return (
    <SectionCard
      id="scadenze"
      title="Prossime scadenze"
      icon={CalendarClock}
      action={events ? <SectionLink href="/dashboard/calendario" label="Calendario" /> : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState
          title="Niente in scadenza"
          hint={`Task ed eventi dei prossimi ${UPCOMING_DAYS} giorni compariranno qui.`}
        />
      ) : (
        <div className="space-y-2">
          {rows.map((r) =>
            r.kind === "task" ? (
              <Link
                key={`t-${r.task.id}`}
                href={`${basePath}?task=${r.task.code ?? r.task.id}`}
                scroll={false}
                className="flex items-center gap-3 rounded-lg border bg-background p-2.5 transition-colors hover:bg-accent/50"
              >
                <SquareCheck
                  className={cn(
                    "size-4 shrink-0",
                    r.overdue ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground",
                  )}
                />
                <span
                  className={cn(
                    "w-12 shrink-0 text-sm font-semibold tabular-nums",
                    r.overdue && "text-rose-700 dark:text-rose-300",
                  )}
                >
                  {formatRome(r.at, { day: "2-digit", month: "short" })}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {r.task.code ? (
                    <span className="mr-1.5 font-mono text-xs text-muted-foreground">
                      {r.task.code}
                    </span>
                  ) : null}
                  {r.task.title}
                </span>
              </Link>
            ) : (
              <Link
                key={`e-${r.id}`}
                href={`/dashboard/calendario?event=${r.id}`}
                className="flex items-center gap-3 rounded-lg border bg-background p-2.5 transition-colors hover:bg-accent/50"
              >
                <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
                <span className="w-12 shrink-0 text-sm tabular-nums">
                  <span className="block font-semibold">
                    {formatRome(r.at, { day: "2-digit", month: "short" })}
                  </span>
                  {r.allDay ? null : (
                    <span className="text-xs text-muted-foreground">{timeInRome(r.at)}</span>
                  )}
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className={cn("h-4 w-1 shrink-0 rounded-full", EVENT_SOLID_CLASS[tone])}
                  />
                  <span className="truncate text-sm font-medium">{r.title}</span>
                </span>
              </Link>
            ),
          )}
        </div>
      )}
    </SectionCard>
  );
}
