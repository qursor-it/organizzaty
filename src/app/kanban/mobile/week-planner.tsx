"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Plus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { addDaysToKey, dayKeyInTz, formatRome } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import {
  createPlannerTaskAction,
  movePlannerTaskAction,
  setTaskDueDayAction,
  toggleTaskDoneAction,
  updateTaskTitleAction,
} from "./actions";
import { DateSheet } from "./date-sheet";
import { TaskRow } from "./task-row";
import { usePlannerDrag } from "./use-planner-drag";
import { TONE_TEXT_CLASS } from "@/lib/status-badge";

/** Task del planner, serializzato dalla pagina server (date in ISO string). */
export interface PlannerTask {
  id: string;
  title: string;
  status: string;
  isPrivate: boolean;
  dueDate: string | null;
}

export interface PlannerNav {
  prevHref: string;
  nextHref: string;
  todayHref: string;
  label: string;
}

/** Chiave-giorno Rome di un task (null = sezione "Senza data"). */
function taskDayKey(t: PlannerTask): string | null {
  return t.dueDate ? dayKeyInTz(new Date(t.dueDate)) : null;
}

// Indice di inserimento dalla mezzeria verticale delle righe (pattern note-board).
function dropIndexAt(selector: string, y: number): number {
  const rows = [...document.querySelectorAll(selector)];
  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) return rows.indexOf(row);
  }
  return rows.length;
}

export function WeekPlanner({
  weekStart,
  todayKey,
  tasks,
  nav,
}: {
  weekStart: string;
  todayKey: string;
  tasks: PlannerTask[];
  nav: PlannerNav;
}) {
  const [items, setItems] = useState(tasks);
  useEffect(() => setItems(tasks), [tasks]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sheetTask, setSheetTask] = useState<PlannerTask | null>(null);
  const [, startTransition] = useTransition();

  const dayKeys = Array.from({ length: 7 }, (_, i) => addDaysToKey(weekStart, i));

  // Bucket per giorno preservando l'ordine del server (plannerOrder). Task con
  // data fuori settimana (possibili solo transitoriamente dopo uno spostamento
  // ottimistico via sheet) non hanno sezione: spariscono dalla vista.
  const byDay = new Map<string, PlannerTask[]>(dayKeys.map((k) => [k, []]));
  const someday: PlannerTask[] = [];
  for (const t of items) {
    const key = taskDayKey(t);
    if (key === null) someday.push(t);
    else byDay.get(key)?.push(t);
  }

  const toggleDone = useCallback(
    (task: PlannerTask) => {
      const done = task.status !== "done";
      const prev = items;
      setItems((ts) =>
        ts.map((t) =>
          t.id === task.id ? { ...t, status: done ? "done" : "todo" } : t,
        ),
      );
      startTransition(async () => {
        const res = await toggleTaskDoneAction(task.id, done);
        if (!res.ok) {
          setItems(prev);
          toast.error(res.error);
        }
      });
    },
    [items],
  );

  const commitTitle = useCallback(
    (task: PlannerTask, value: string) => {
      setEditingId(null);
      const title = value.trim();
      if (!title || title === task.title) return;
      const prev = items;
      setItems((ts) =>
        ts.map((t) => (t.id === task.id ? { ...t, title } : t)),
      );
      startTransition(async () => {
        const res = await updateTaskTitleAction(task.id, title);
        if (!res.ok) {
          setItems(prev);
          toast.error(res.error);
        }
      });
    },
    [items],
  );

  const createTask = useCallback(
    async (dayKey: string | null, title: string, isPrivate: boolean) => {
      let res: Awaited<ReturnType<typeof createPlannerTaskAction>>;
      try {
        res = await createPlannerTaskAction({ title, dueDay: dayKey, isPrivate });
      } catch {
        // Rete giù: senza catch il Composer restava "in invio" e ignorava
        // ogni invio successivo fino al refresh.
        toast.error("Creazione non riuscita");
        return false;
      }
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      // In coda al suo giorno: l'append in coda a items lo mette in fondo al bucket.
      setItems((ts) => [
        ...ts,
        {
          id: res.task.id,
          title: res.task.title,
          status: res.task.status,
          isPrivate: res.task.isPrivate,
          dueDate: res.task.dueDate,
        },
      ]);
      return true;
    },
    [],
  );

  /** Sposta `taskId` nella sezione `dayKey` (null = "Senza data") alla posizione `index`. */
  const moveTask = useCallback(
    (taskId: string, dayKey: string | null, index: number) => {
      const task = items.find((t) => t.id === taskId);
      if (!task) return;
      const prev = items;
      const updated: PlannerTask = {
        ...task,
        // Convenzione degli input date: giorno = mezzanotte UTC.
        dueDate: dayKey ? `${dayKey}T00:00:00.000Z` : null,
      };
      const rest = items.filter((t) => t.id !== taskId);
      const bucket = rest.filter((t) => taskDayKey(t) === dayKey);
      const others = rest.filter((t) => taskDayKey(t) !== dayKey);
      const clamped = Math.max(0, Math.min(index, bucket.length));
      const bucketNew = [
        ...bucket.slice(0, clamped),
        updated,
        ...bucket.slice(clamped),
      ];
      // L'ordine relativo tra bucket non conta (il render raggruppa per giorno):
      // basta che l'ordine INTERNO di ogni bucket sia quello voluto.
      setItems([...others, ...bucketNew]);
      const orderedIds = bucketNew.map((t) => t.id);
      startTransition(async () => {
        const res = await movePlannerTaskAction(taskId, dayKey, orderedIds);
        if (!res.ok) {
          setItems(prev);
          toast.error(res.error);
        }
      });
    },
    [items],
  );

  /** Scelta dalla DateSheet: dentro la vista riusa il move (persiste la posizione), fuori cambia solo la data. */
  const pickDate = useCallback(
    (task: PlannerTask, dayKey: string | null) => {
      setSheetTask(null);
      if (taskDayKey(task) === dayKey) return;
      if (dayKey === null || dayKeys.includes(dayKey)) {
        const bucketLen = items.filter(
          (t) => t.id !== task.id && taskDayKey(t) === dayKey,
        ).length;
        moveTask(task.id, dayKey, bucketLen);
        return;
      }
      const prev = items;
      setItems((ts) =>
        ts.map((t) =>
          t.id === task.id
            ? { ...t, dueDate: `${dayKey}T00:00:00.000Z` }
            : t,
        ),
      );
      startTransition(async () => {
        const res = await setTaskDueDayAction(task.id, dayKey);
        if (!res.ok) {
          setItems(prev);
          toast.error(res.error);
        }
      });
    },
    [items, dayKeys, moveTask],
  );

  const { drag, overKey, ghostRef, dragPosRef, onRowPointerDown } = usePlannerDrag({
    onDrop: (taskId, sectionKey, y) => {
      const index = dropIndexAt(
        `[data-day-key="${sectionKey}"] [data-planner-task-id]:not([data-planner-task-id="${taskId}"])`,
        y,
      );
      moveTask(taskId, sectionKey === "" ? null : sectionKey, index);
    },
    onTap: (taskId) => setEditingId(taskId),
  });

  const sectionProps = {
    draggingId: drag?.taskId ?? null,
    editingId,
    taskHref: (t: PlannerTask) =>
      `/dashboard/task/${t.id}?from=planner&week=${weekStart}`,
    onRowPointerDown,
    onToggleDone: toggleDone,
    onOpenDate: setSheetTask,
    onCommitTitle: commitTitle,
    onCancelEdit: () => setEditingId(null),
    onCreate: createTask,
  };

  return (
    <div className="flex h-dvh flex-col bg-background">
      {/* ── Barra superiore: uscita + navigazione settimana ── */}
      <header className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
        <Link
          href="/dashboard/overview"
          aria-label="Vista standard"
          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </Link>
        <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium">
          {nav.label}
        </span>
        <Link
          href={nav.prevHref}
          aria-label="Settimana precedente"
          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
        </Link>
        <Link
          href={nav.todayHref}
          className="flex h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          Oggi
        </Link>
        <Link
          href={nav.nextHref}
          aria-label="Settimana successiva"
          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ChevronRight className="size-4" />
        </Link>
      </header>

      {/* ── Settimana verticale + Senza data ── */}
      <main
        data-planner-scroll
        className="flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="mx-auto w-full max-w-lg px-3 pb-10">
          {dayKeys.map((key) => (
            <DaySection
              key={key}
              dayKey={key}
              isToday={key === todayKey}
              highlighted={drag !== null && overKey === key}
              tasks={byDay.get(key) ?? []}
              {...sectionProps}
            />
          ))}
          <DaySection
            dayKey={null}
            isToday={false}
            highlighted={drag !== null && overKey === ""}
            tasks={someday}
            {...sectionProps}
          />
        </div>
      </main>

      {/* Ghost del drag (segue il puntatore). */}
      {drag ? (
        <div
          ref={ghostRef}
          className="pointer-events-none fixed z-[60] w-56 rounded-md border bg-background p-2.5 shadow-lg"
          style={{
            left: dragPosRef.current.x - 110,
            top: dragPosRef.current.y - 18,
            transform: "rotate(2deg)",
          }}
        >
          <span className="block truncate text-sm font-medium">{drag.title}</span>
        </div>
      ) : null}

      <DateSheet
        task={sheetTask}
        taskDayKey={sheetTask ? taskDayKey(sheetTask) : null}
        todayKey={todayKey}
        onPick={(dayKey) => {
          if (sheetTask) pickDate(sheetTask, dayKey);
        }}
        onClose={() => setSheetTask(null)}
      />
    </div>
  );
}

function DaySection({
  dayKey,
  isToday,
  highlighted,
  tasks,
  draggingId,
  editingId,
  taskHref,
  onRowPointerDown,
  onToggleDone,
  onOpenDate,
  onCommitTitle,
  onCancelEdit,
  onCreate,
}: {
  /** Chiave-giorno "YYYY-MM-DD", oppure null per la sezione "Senza data". */
  dayKey: string | null;
  isToday: boolean;
  highlighted: boolean;
  tasks: PlannerTask[];
  draggingId: string | null;
  editingId: string | null;
  taskHref: (t: PlannerTask) => string;
  onRowPointerDown: (e: React.PointerEvent, task: PlannerTask) => void;
  onToggleDone: (t: PlannerTask) => void;
  onOpenDate: (t: PlannerTask) => void;
  onCommitTitle: (t: PlannerTask, title: string) => void;
  onCancelEdit: () => void;
  onCreate: (dayKey: string | null, title: string, isPrivate: boolean) => Promise<boolean>;
}) {
  const title = dayKey
    ? formatRome(new Date(`${dayKey}T00:00:00Z`), {
        weekday: "long",
        day: "2-digit",
        month: "long",
      })
    : "Senza data";

  return (
    <section data-day-key={dayKey ?? ""} className="pt-5 first:pt-4">
      <h2
        className={cn(
          "flex items-baseline gap-2 px-1 pb-1 text-xs font-semibold tracking-wide uppercase",
          isToday ? "text-primary" : "text-muted-foreground",
        )}
      >
        {title}
        {isToday ? (
          <span className="rounded-full bg-primary/10 px-1.5 py-px text-xs font-semibold normal-case">
            Oggi
          </span>
        ) : null}
      </h2>
      <div
        className={cn(
          "-mx-1 flex flex-col rounded-md px-1 transition-colors",
          highlighted && "bg-primary/5 ring-1 ring-primary/30",
        )}
      >
        {tasks.map((t) => (
          <TaskRow
            key={t.id}
            task={t}
            dragging={draggingId === t.id}
            editing={editingId === t.id}
            openHref={taskHref(t)}
            onPointerDown={onRowPointerDown}
            onToggleDone={onToggleDone}
            onOpenDate={onOpenDate}
            onCommitTitle={onCommitTitle}
            onCancelEdit={onCancelEdit}
          />
        ))}
        <Composer dayKey={dayKey} onCreate={onCreate} />
      </div>
    </section>
  );
}

/**
 * Creazione inline stile Tweek: scrivi e premi Invio, il giorno è implicito
 * nella sezione. Il toggle sceglie privato (kanban personale, default) o
 * pubblico (kanban di team, auto-assegnato a te).
 */
function Composer({
  dayKey,
  onCreate,
}: {
  dayKey: string | null;
  onCreate: (dayKey: string | null, title: string, isPrivate: boolean) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [isPrivate, setIsPrivate] = useState(true);
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function submit() {
    const t = title.trim();
    if (!t || pending) return;
    setPending(true);
    setTitle("");
    let ok = false;
    try {
      ok = await onCreate(dayKey, t, isPrivate);
    } finally {
      setPending(false);
    }
    if (!ok) setTitle(t);
    inputRef.current?.focus();
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex min-h-9 items-center gap-2.5 px-1 py-1"
    >
      <Plus className="size-[18px] shrink-0 text-muted-foreground/40" />
      <input
        ref={inputRef}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Nuovo task…"
        enterKeyHint="done"
        className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/40"
      />
      <button
        type="button"
        aria-pressed={isPrivate}
        title={isPrivate ? "Privato (kanban personale)" : "Pubblico (kanban di team)"}
        onClick={() => setIsPrivate((v) => !v)}
        className="shrink-0 rounded p-1 text-muted-foreground/60 transition-colors hover:bg-muted"
      >
        {isPrivate ? (
          <Lock className={cn("size-3.5", TONE_TEXT_CLASS.accent)} />
        ) : (
          <Users className={cn("size-3.5", TONE_TEXT_CLASS.success)} />
        )}
      </button>
    </form>
  );
}
