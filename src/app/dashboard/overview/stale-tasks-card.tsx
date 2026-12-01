"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Hourglass, SquareKanban } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/lib/status-badge";
import type { StaleTask } from "@/modules/dashboard/dashboard.service";
import { daysInColumn } from "../_components/staleness-bar";

/**
 * Card "Task fermi da più tempo": toggle Miei/Tutti in place, senza refetch.
 * Riga in stile lista compatta (codice + titolo + tag stato + tempo).
 */
export function StaleTasksCard({
  mine,
  all,
  className,
}: {
  mine: StaleTask[];
  all: StaleTask[];
  className?: string;
}) {
  const router = useRouter();
  const [showAll, setShowAll] = useState(false);
  const tasks = showAll ? all : mine;

  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Task fermi da più tempo</CardTitle>
        <div className="flex items-center gap-3">
          <span className="flex rounded-md border p-0.5 text-xs">
            {([
              [false, "Miei"],
              [true, "Tutti"],
            ] as const).map(([value, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => setShowAll(value)}
                className={cn(
                  "rounded px-2 py-0.5",
                  showAll === value
                    ? "bg-muted font-medium"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </span>
          <Hourglass className="h-4 w-4 text-muted-foreground" />
        </div>
      </CardHeader>
      <CardContent className="divide-y">
        {tasks.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            {showAll ? "Nessun task fermo." : "Nessun task fermo assegnato a te."}
          </p>
        ) : null}
        {tasks.map((t) => {
          const boardHref = `/dashboard/${t.isPrivate ? "kanban-personale" : "kanban"}?${new URLSearchParams(
            {
              ...(t.workspaceId ? { workspace: t.workspaceId } : {}),
              task: t.id,
            },
          )}`;
          const days = daysInColumn(t.statusChangedAt);
          const href = `/dashboard/task/${t.id}`;
          return (
            <div
              key={t.id}
              onClick={() => router.push(href)}
              onMouseEnter={() => router.prefetch(href)}
              className="-mx-2 flex cursor-pointer items-center gap-3 rounded-md px-2 py-3 transition-colors hover:bg-muted/40"
            >
              <Link
                href={href}
                prefetch={false}
                onClick={(e) => e.stopPropagation()}
                className="flex min-w-0 flex-1 items-center gap-2 hover:underline"
              >
                {t.code ? (
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    {t.code}
                  </span>
                ) : null}
                <span className="truncate text-sm font-medium">{t.title}</span>
              </Link>
              <StatusBadge kind="task" value={t.status} className="hidden shrink-0 sm:inline-flex" />
              <span className="w-14 shrink-0 text-right text-xs text-muted-foreground">
                {days} g
              </span>
              <Link
                href={boardHref}
                prefetch={false}
                onClick={(e) => e.stopPropagation()}
                title="Apri nella kanban"
                aria-label={`Apri ${t.title} nella kanban`}
                className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <SquareKanban className="h-4 w-4" />
              </Link>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
