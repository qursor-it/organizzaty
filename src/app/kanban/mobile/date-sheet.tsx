"use client";

import { Calendar } from "@/components/ui/calendar";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { addDaysToKey } from "@/lib/datetime";
import type { PlannerTask } from "./week-planner";

/** Chiave-giorno dalla data LOCALE del picker (non toISOString: a Roma sposterebbe il giorno). */
function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Data locale (mezzogiorno, robusto contro i DST) da una chiave-giorno. */
function keyToLocalDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

/**
 * Sheet dal basso per spostare un task su un'altra data: scorciatoie
 * Oggi/Domani/Senza data + mini calendario. Complementare al drag, che non
 * raggiunge le settimane fuori dalla vista.
 */
export function DateSheet({
  task,
  taskDayKey,
  todayKey,
  onPick,
  onClose,
}: {
  task: PlannerTask | null;
  /** Chiave-giorno attuale del task (null = "Senza data"). */
  taskDayKey: string | null;
  todayKey: string;
  onPick: (dayKey: string | null) => void;
  onClose: () => void;
}) {
  const tomorrowKey = addDaysToKey(todayKey, 1);

  return (
    <Sheet
      open={task !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="bottom" className="pb-8">
        <SheetHeader className="pb-0">
          <SheetTitle className="truncate text-sm">
            Sposta «{task?.title}»
          </SheetTitle>
        </SheetHeader>
        <div className="flex flex-wrap gap-2 px-4">
          <ShortcutButton
            label="Oggi"
            active={taskDayKey === todayKey}
            onClick={() => onPick(todayKey)}
          />
          <ShortcutButton
            label="Domani"
            active={taskDayKey === tomorrowKey}
            onClick={() => onPick(tomorrowKey)}
          />
          <ShortcutButton
            label="Senza data"
            active={taskDayKey === null}
            onClick={() => onPick(null)}
          />
        </div>
        <div className="flex justify-center">
          <Calendar
            mode="single"
            selected={taskDayKey ? keyToLocalDate(taskDayKey) : undefined}
            defaultMonth={taskDayKey ? keyToLocalDate(taskDayKey) : keyToLocalDate(todayKey)}
            onSelect={(d) => {
              if (d) onPick(localDateKey(d));
            }}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ShortcutButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "h-8 rounded-full border border-primary bg-primary/10 px-3 text-xs font-medium text-primary"
          : "h-8 rounded-full border px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      }
    >
      {label}
    </button>
  );
}
