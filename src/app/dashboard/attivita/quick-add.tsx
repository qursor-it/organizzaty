"use client";

import { useMemo, useState, useTransition } from "react";
import { CalendarIcon, Flag, Link2, Plus, Repeat, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { parseQuickAdd, type QuickAddKind } from "@/modules/activities/activity.quick-add";
import { recurrenceLabel } from "@/modules/activities/activity.recurrence";
import { createActivityAction } from "./actions";
import { PRIORITY_META, relativeDayLabel } from "./agenda";

const HIGHLIGHT: Record<QuickAddKind, string> = {
  date: "bg-emerald-500/15 text-transparent",
  time: "bg-emerald-500/15 text-transparent",
  priority: "bg-red-500/15 text-transparent",
  task: "bg-violet-500/15 text-transparent",
  recurrence: "bg-sky-500/15 text-transparent",
};

const CHIP = "inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs";

/**
 * Inserimento rapido: mentre si scrive, data/ora, priorità e codice task si
 * colorano (uno strato dietro l'input con lo stesso testo) e compaiono come
 * chip; la × di un chip toglie quel pezzo dal testo. Invio crea l'attività.
 */
export function QuickAdd({
  todayKey,
  defaultDay,
  placeholder = "Aggiungi attività… es. «Chiama Rossi domani alle 15 p1»",
  autoFocus,
  onDone,
  className,
}: {
  todayKey: string;
  /** Giorno se il testo non ne indica uno (vista Oggi: oggi; Posta in arrivo: null). */
  defaultDay: string | null;
  placeholder?: string;
  autoFocus?: boolean;
  onDone?: () => void;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [pending, startTransition] = useTransition();
  const parsed = useMemo(() => parseQuickAdd(text, todayKey), [text, todayKey]);
  const day = parsed.dueDate ?? defaultDay;

  const remove = (kind: QuickAddKind) => {
    const kinds = kind === "date" || kind === "time" ? ["date", "time"] : [kind];
    let next = text;
    for (const m of [...parsed.matches].reverse()) {
      if (kinds.includes(m.kind)) next = next.slice(0, m.start) + next.slice(m.end);
    }
    setText(next.replace(/\s+/g, " ").trimStart());
  };

  const submit = () => {
    if (!parsed.title || pending) return;
    startTransition(async () => {
      const res = await createActivityAction({
        title: parsed.title,
        dueDate: day,
        dueTime: day ? parsed.time : null,
        priority: parsed.priority ?? "low",
        taskRef: parsed.taskCode,
        recurrence: parsed.recurrence,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setText("");
      onDone?.();
    });
  };

  // Strato evidenziato: stesso testo, trasparente, con lo sfondo sui pezzi riconosciuti.
  const layer: React.ReactNode[] = [];
  let cursor = 0;
  for (const m of parsed.matches) {
    layer.push(text.slice(cursor, m.start));
    layer.push(
      <mark key={m.start} className={cn("rounded-sm", HIGHLIGHT[m.kind])}>
        {text.slice(m.start, m.end)}
      </mark>,
    );
    cursor = m.end;
  }
  layer.push(text.slice(cursor));

  const hasChips = text.trim() !== "";

  return (
    <div
      className={cn(
        "rounded-lg border bg-background px-3 py-2.5 shadow-xs transition-shadow focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20",
        className,
      )}
    >
      <div className="flex items-center gap-2.5">
        <Plus className="size-4 shrink-0 text-red-500" aria-hidden />
        <div className="relative min-w-0 flex-1">
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre text-sm text-transparent">
            {layer}
          </div>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
              if (e.key === "Escape") {
                setText("");
                onDone?.();
              }
            }}
            autoFocus={autoFocus}
            disabled={pending}
            placeholder={placeholder}
            aria-label="Nuova attività"
            className="relative w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
      </div>
      {hasChips ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-6">
          {day ? (
            <Chip
              className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
              onRemove={parsed.dueDate || parsed.time ? () => remove("date") : undefined}
            >
              <CalendarIcon className="size-3" />
              {relativeDayLabel(day, todayKey)}
              {parsed.time ? ` · ${parsed.time}` : ""}
            </Chip>
          ) : null}
          {parsed.recurrence ? (
            <Chip className="border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400" onRemove={() => remove("recurrence")}>
              <Repeat className="size-3" />
              {recurrenceLabel(parsed.recurrence)}
            </Chip>
          ) : null}
          {parsed.priority ? (
            <Chip className={cn("border-current/30", PRIORITY_META[parsed.priority].text)} onRemove={() => remove("priority")}>
              <Flag className="size-3" />
              Priorità {PRIORITY_META[parsed.priority].label.slice(1)}
            </Chip>
          ) : null}
          {parsed.taskCode ? (
            <Chip className="border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-400">
              <Link2 className="size-3" />
              {parsed.taskCode}
            </Chip>
          ) : null}
          <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">
            <kbd className="rounded border bg-muted px-1 font-sans">Invio</kbd> per aggiungere
          </span>
        </div>
      ) : null}
    </div>
  );
}

function Chip({
  children,
  className,
  onRemove,
}: {
  children: React.ReactNode;
  className?: string;
  onRemove?: () => void;
}) {
  return (
    <span className={cn(CHIP, className)}>
      {children}
      {onRemove ? (
        <button type="button" onClick={onRemove} aria-label="Togli" className="-mr-0.5 opacity-60 hover:opacity-100">
          <X className="size-3" />
        </button>
      ) : null}
    </span>
  );
}
