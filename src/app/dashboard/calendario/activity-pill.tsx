"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ActivityItem } from "@/modules/activities/activity.types";
import { cn } from "@/lib/utils";
import { PriorityCheck } from "../attivita/activity-rows";

/** Attività mostrata nel Calendario: solo le proprie, con data. */
export type CalendarActivity = Pick<ActivityItem, "id" | "title" | "dayKey" | "time" | "priority" | "completedAt">;

/**
 * Pillola tratteggiata (si distingue dai blocchi pieni degli eventi): il
 * cerchio completa l'attività, il titolo apre la sezione Attività sul suo
 * dettaglio.
 */
export function ActivityPill({
  activity,
  className,
  style,
}: {
  activity: CalendarActivity;
  className?: string;
  style?: React.CSSProperties;
}) {
  const done = !!activity.completedAt;
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={style}
      className={cn(
        "flex min-w-0 items-center gap-1.5 rounded-sm border border-dashed border-muted-foreground/40 bg-background px-1.5 py-0.5 text-xs leading-tight",
        done && "text-muted-foreground line-through",
        className,
      )}
    >
      <PriorityCheck activity={activity} className="size-3 border-[1.5px] [&_svg]:size-2" />
      <Link href={`/dashboard/attivita?a=${activity.id}`} className="min-w-0 flex-1 truncate hover:underline">
        {activity.time ? <span className="mr-1 tabular-nums opacity-75">{activity.time}</span> : null}
        {activity.title}
      </Link>
    </div>
  );
}

const STORAGE_KEY = "calendario:mostra-attivita";

/** Interruttore "Le mie attività", ricordato nel browser (di default acceso). */
export function useShowActivities(): [boolean, (v: boolean) => void] {
  const [show, setShow] = useState(true);
  useEffect(() => {
    if (localStorage.getItem(STORAGE_KEY) === "0") setShow(false);
  }, []);
  return [
    show,
    (v: boolean) => {
      setShow(v);
      localStorage.setItem(STORAGE_KEY, v ? "1" : "0");
    },
  ];
}

/** Raggruppa le attività per giorno. */
export function activitiesByDay(list: CalendarActivity[]): Map<string, CalendarActivity[]> {
  const map = new Map<string, CalendarActivity[]>();
  for (const a of list) {
    if (!a.dayKey) continue;
    map.set(a.dayKey, [...(map.get(a.dayKey) ?? []), a]);
  }
  return map;
}
