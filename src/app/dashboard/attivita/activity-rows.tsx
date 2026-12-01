"use client";

import Link from "next/link";
import { useTransition } from "react";
import { Bell, CalendarDays, CalendarIcon, Check, Repeat } from "lucide-react";
import { toast } from "sonner";
import { TONE_DOT_CLASS, statusLabel, statusTone } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { ActivityItem, AgendaEvent } from "@/modules/activities/activity.types";
import { respondToEventAction, updateActivityAction } from "./actions";
import { recurrenceLabel } from "@/modules/activities/activity.recurrence";
import { PRIORITY_META, eventTimeLabel, relativeDayLabel } from "./agenda";

/** Cerchio colorato per priorità: è anche la spunta di completamento. */
export function PriorityCheck({
  activity,
  onToggled,
  className,
}: {
  activity: Pick<ActivityItem, "id" | "priority" | "completedAt" | "title">;
  onToggled?: (done: boolean) => void;
  className?: string;
}) {
  const [pending, startTransition] = useTransition();
  const done = !!activity.completedAt;
  return (
    <button
      type="button"
      aria-pressed={done}
      aria-label={done ? `Riapri «${activity.title}»` : `Completa «${activity.title}»`}
      disabled={pending}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onToggled?.(!done);
        startTransition(async () => {
          const res = await updateActivityAction(activity.id, { completed: !done });
          if (!res.ok) toast.error(res.error);
        });
      }}
      className={cn(
        "group/check flex size-[18px] shrink-0 items-center justify-center rounded-full border-2 transition-colors",
        done ? "border-muted-foreground/40 bg-muted-foreground/40 text-background" : PRIORITY_META[activity.priority].ring,
        className,
      )}
    >
      <Check className={cn("size-3", done ? "opacity-100" : "opacity-0 group-hover/check:opacity-60")} strokeWidth={3} />
    </button>
  );
}

export function TaskChip({ task }: { task: NonNullable<ActivityItem["task"]> }) {
  return (
    <Link
      href={`/dashboard/task/${task.code}`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded border bg-background px-1.5 py-px text-[11.5px] hover:bg-muted",
        task.gone && "opacity-50",
      )}
      title={task.title}
    >
      <span className="font-mono text-[11px] font-semibold">{task.code}</span>
      <span className={cn("size-1.5 rounded-full", TONE_DOT_CLASS[statusTone("task", task.status)])} />
      {statusLabel("task", task.status)}
    </Link>
  );
}

export function ActivityRow({
  activity,
  todayKey,
  showDay,
  selected,
  dragging,
  onSelect,
  onPointerDown,
}: {
  activity: ActivityItem;
  todayKey: string;
  /** Mostra il giorno (scadute, completate); nelle sezioni per giorno basta l'ora. */
  showDay?: boolean;
  selected?: boolean;
  dragging?: boolean;
  onSelect: (id: string) => void;
  onPointerDown?: (e: React.PointerEvent, item: { id: string; title: string }) => void;
}) {
  const late = activity.dayKey !== null && activity.dayKey < todayKey && !activity.completedAt;
  const links = [activity.clientName, activity.leadName, activity.projectName].filter(Boolean);
  return (
    <div
      data-planner-task-id={activity.id}
      // Con il drag attivo il click arriva dal "tap" dell'hook (usePlannerDrag).
      onClick={onPointerDown ? undefined : () => onSelect(activity.id)}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, activity) : undefined}
      className={cn(
        "flex cursor-pointer touch-pan-y select-none items-start gap-3 border-b px-1.5 py-2.5 hover:bg-muted/40 has-[:focus-visible]:bg-muted/60",
        selected && "rounded-lg border-transparent bg-muted/50 ring-1 ring-border",
        dragging && "opacity-40",
      )}
    >
      <PriorityCheck activity={activity} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        {/* Il titolo è il bottone (tastiera, screen reader); col mouse vale tutta la riga. */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(activity.id);
          }}
          className={cn("block text-left text-sm leading-5 outline-none", activity.completedAt && "text-muted-foreground line-through")}
        >
          {activity.title}
        </button>
        {activity.notes ? <div className="truncate text-xs text-muted-foreground">{activity.notes}</div> : null}
        {(showDay && activity.dayKey) || activity.time || activity.task || activity.recurrence || activity.reminderAt || links.length > 0 ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
            {(showDay && activity.dayKey) || activity.time ? (
              <span className={cn("inline-flex items-center gap-1", late ? "text-red-600" : "text-emerald-700 dark:text-emerald-400")}>
                <CalendarIcon className="size-3" />
                {[showDay && activity.dayKey ? relativeDayLabel(activity.dayKey, todayKey) : null, activity.time]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            ) : null}
            {activity.recurrence ? (
              <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400">
                <Repeat className="size-3" />
                {recurrenceLabel(activity.recurrence)}
              </span>
            ) : null}
            {activity.reminderAt && !activity.reminderSentAt ? (
              <Bell className="size-3" aria-label="Promemoria impostato" />
            ) : null}
            {activity.task ? <TaskChip task={activity.task} /> : null}
            {links.map((name) => (
              <span key={name} className="inline-flex items-center gap-1">
                <span className="size-2.5 rounded-[3px] bg-muted-foreground/25" />
                {name}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const STATUS_TEXT: Record<string, string> = {
  accepted: "Accettato",
  tentative: "Forse",
  invited: "Invito",
};

export function EventRow({ event, now }: { event: AgendaEvent; now: Date }) {
  const [pending, startTransition] = useTransition();
  const past = event.endAt < now;
  const respond = (status: "accepted" | "tentative" | "declined") =>
    startTransition(async () => {
      const res = await respondToEventAction(event.id, status);
      if (!res.ok) toast.error(res.error);
    });
  const meta = [
    "Evento",
    event.myStatus && event.myStatus !== "invited" ? STATUS_TEXT[event.myStatus] : null,
    event.participantCount > 0 ? `${event.participantCount} ${event.participantCount === 1 ? "partecipante" : "partecipanti"}` : null,
  ].filter(Boolean);

  return (
    <div
      className={cn(
        "flex flex-wrap items-start gap-3 border-b bg-gradient-to-r from-violet-500/[0.06] to-transparent px-1.5 py-2.5",
        past && "opacity-55",
      )}
    >
      <CalendarDays className="mt-0.5 size-[18px] shrink-0 text-violet-600 dark:text-violet-400" aria-hidden />
      <Link href={`/dashboard/calendario?event=${event.id}`} className="min-w-0 flex-1 hover:underline-offset-2">
        <div className="text-sm leading-5">
          <span className="mr-2 font-semibold tabular-nums text-violet-700 dark:text-violet-400">{eventTimeLabel(event)}</span>
          {event.title}
          {event.myStatus === "invited" ? (
            <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-px text-[10.5px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
              Invito
            </span>
          ) : null}
        </div>
        <div className="mt-1 text-xs text-muted-foreground">{meta.join(" · ")}</div>
      </Link>
      {event.myStatus === "invited" && !past ? (
        <div className="flex gap-1.5 self-center max-sm:basis-full max-sm:pl-[30px]">
          <RsvpButton primary disabled={pending} onClick={() => respond("accepted")}>Accetta</RsvpButton>
          <RsvpButton disabled={pending} onClick={() => respond("tentative")}>Forse</RsvpButton>
          <RsvpButton disabled={pending} onClick={() => respond("declined")}>Rifiuta</RsvpButton>
        </div>
      ) : null}
    </div>
  );
}

function RsvpButton({
  primary,
  ...props
}: React.ComponentProps<"button"> & { primary?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50",
        primary ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90" : "bg-background hover:bg-muted",
      )}
    />
  );
}
