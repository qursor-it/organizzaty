"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { CalendarIcon, CheckCircle2, ChevronRight, Circle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PlannerTask } from "./week-planner";
import { TONE_TEXT_CLASS, TONE_DOT_CLASS } from "@/lib/status-badge";

/**
 * Riga minimale del planner: spunta done, titolo (tap → edit inline),
 * pallino privato/pubblico, affordance per la DateSheet e apertura del task
 * (descrizione, subtask, commenti: dal planner non si vedevano). Il drag parte dal
 * pointerdown sulla riga (gestito dal genitore); i controlli interni fermano
 * la propagazione per non avviare drag/edit involontari.
 */
export function TaskRow({
  task,
  dragging,
  editing,
  openHref,
  onPointerDown,
  onToggleDone,
  onOpenDate,
  onCommitTitle,
  onCancelEdit,
}: {
  task: PlannerTask;
  dragging: boolean;
  editing: boolean;
  /** Pagina del task, con il ritorno al planner. */
  openHref: string;
  onPointerDown: (e: React.PointerEvent, task: PlannerTask) => void;
  onToggleDone: (t: PlannerTask) => void;
  onOpenDate: (t: PlannerTask) => void;
  onCommitTitle: (t: PlannerTask, title: string) => void;
  onCancelEdit: () => void;
}) {
  const done = task.status === "done";

  return (
    <div
      data-planner-task-id={task.id}
      onPointerDown={(e) => {
        if (!editing) onPointerDown(e, task);
      }}
      className={cn(
        "group flex min-h-10 touch-pan-y select-none items-center gap-2.5 rounded-md px-1 py-1.5",
        !editing && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
      )}
    >
      <button
        type="button"
        aria-pressed={done}
        aria-label={done ? "Riapri task" : "Completa task"}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => onToggleDone(task)}
        className="shrink-0 text-muted-foreground/60 transition-colors hover:text-foreground"
      >
        {done ? (
          <CheckCircle2 className={cn("size-[18px]", TONE_TEXT_CLASS.success)} />
        ) : (
          <Circle className="size-[18px]" />
        )}
      </button>

      {editing ? (
        <TitleInput
          initial={task.title}
          onCommit={(v) => onCommitTitle(task, v)}
          onCancel={onCancelEdit}
        />
      ) : (
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm leading-snug",
            done && "text-muted-foreground line-through",
          )}
        >
          {task.title}
        </span>
      )}

      <span
        aria-hidden
        title={task.isPrivate ? "Privato" : "Pubblico"}
        className={cn(
          "size-2 shrink-0 rounded-full",
          task.isPrivate ? TONE_DOT_CLASS.accent : TONE_DOT_CLASS.success,
        )}
      />
      <button
        type="button"
        aria-label="Sposta su un'altra data"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => onOpenDate(task)}
        className="shrink-0 rounded p-1 text-muted-foreground/50 transition-colors hover:bg-muted hover:text-foreground"
      >
        <CalendarIcon className="size-4" />
      </button>
      <Link
        href={openHref}
        aria-label="Apri task"
        onPointerDown={(e) => e.stopPropagation()}
        className="shrink-0 rounded p-1 text-muted-foreground/50 transition-colors hover:bg-muted hover:text-foreground"
      >
        <ChevronRight className="size-4" />
      </Link>
    </div>
  );
}

function TitleInput({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  // Enter fa blur a cascata: il guard evita il doppio commit.
  const doneRef = useRef(false);

  function commit() {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit(value);
  }

  return (
    <input
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          doneRef.current = true;
          onCancel();
        }
      }}
      className="h-7 min-w-0 flex-1 rounded border-none bg-muted/50 px-1.5 text-sm outline-none ring-1 ring-ring/30 focus:ring-ring"
    />
  );
}
