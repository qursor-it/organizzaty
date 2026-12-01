"use client";

import Link from "next/link";
import { Archive, BookText } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { value: "task", label: "Task", icon: BookText },
  { value: "archive", label: "Archivio", icon: Archive },
] as const;

/**
 * Tab Task/Archivio della lista task: stessa estetica di KanbanViewTabs
 * (segmented control con icone), solo navigazione via Link (view=archive
 * nell'URL), nessun workspace da propagare qui.
 */
export function TaskViewTabs({
  basePath,
  view,
}: {
  basePath: string;
  view: "task" | "archive";
}) {
  return (
    <div className="inline-flex h-9 w-fit items-center justify-center rounded-lg bg-muted p-[3px] text-muted-foreground">
      {ITEMS.map((item) => (
        <Link
          key={item.value}
          href={item.value === "archive" ? `${basePath}?view=archive` : basePath}
          className={cn(
            "inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium whitespace-nowrap transition-all",
            view === item.value
              ? "bg-background text-foreground shadow-sm"
              : "text-foreground/60 hover:text-foreground",
          )}
        >
          <item.icon className="h-3.5 w-3.5" />
          {item.label}
        </Link>
      ))}
    </div>
  );
}
