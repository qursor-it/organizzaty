import { CircleDollarSign, Clock, ListChecks, TrendingUp } from "lucide-react";
import { formatEurCompact } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ProjectTaskStats } from "@/modules/tasks/task.types";
import { MetricCard, MetricTileLink } from "../../_components/metric-card";
import {
  hoursToBill,
  hoursUsage,
  invoiceTotals,
  openTaskCount,
  taskProgress,
} from "./project-metrics";

/** Ore con al massimo un decimale, senza zeri inutili («34 h», «2,5 h»). */
function hours(n: number): string {
  return `${n.toLocaleString("it-IT", { maximumFractionDigits: 1 })} h`;
}

/**
 * I numeri "a colpo d'occhio" della pagina progetto. I conteggi dei task
 * vengono dall'aggregazione sul DB (non dalla lista caricata), le ore dal
 * progetto, l'economico dalle fatture del progetto. Il click porta alla card
 * corrispondente.
 *
 * Il tile economico c'è solo se la pagina ha potuto leggere le fatture
 * (`invoices` non null): un «Fatturato € 0» a chi non le vede sarebbe un
 * numero inventato.
 */
export function ProjectKpi({
  stats,
  actualHours,
  estimatedHours,
  billedHours,
  budgetAmount,
  invoices,
}: {
  stats: ProjectTaskStats;
  actualHours: number;
  estimatedHours: number | null;
  billedHours: number;
  budgetAmount: number | null;
  invoices: { status: string; totalAmount: number; paidAmount: number }[] | null;
}) {
  const progress = taskProgress(stats.byStatus);
  const open = openTaskCount(stats.byStatus);
  const blocked = stats.byStatus.blocked ?? 0;
  const usage = hoursUsage(actualHours, estimatedHours);
  const totals = invoices ? invoiceTotals(invoices) : null;

  const taskHint = [
    stats.overdue > 0 ? `${stats.overdue} in ritardo` : null,
    blocked > 0 ? `${blocked} ${blocked === 1 ? "bloccato" : "bloccati"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    // Due colonne già dal telefono (tile compatte), come nella scheda cliente.
    <div
      className={cn(
        "grid grid-cols-2 gap-2.5 sm:gap-4",
        totals ? "lg:grid-cols-4" : "lg:grid-cols-3",
      )}
    >
      <MetricTileLink href="#task">
        <MetricCard
          icon={TrendingUp}
          label="Avanzamento"
          value={progress.percent === null ? "—" : `${progress.percent}%`}
          hint={
            progress.total > 0 ? (
              <span className="block space-y-1.5">
                <ProgressBar percent={progress.percent ?? 0} />
                <span className="block tabular-nums">
                  {progress.done} di {progress.total} task completati
                </span>
              </span>
            ) : (
              "Nessun task"
            )
          }
          compactOnMobile
          className="h-full transition-colors hover:border-foreground/30"
        />
      </MetricTileLink>
      <MetricTileLink href="#task">
        <MetricCard
          icon={ListChecks}
          label="Task aperti"
          value={open}
          hint={
            taskHint ? (
              <span className={cn(stats.overdue > 0 && "text-rose-700 dark:text-rose-300")}>
                {taskHint}
              </span>
            ) : undefined
          }
          compactOnMobile
          className="h-full transition-colors hover:border-foreground/30"
        />
      </MetricTileLink>
      <MetricTileLink href="#dettagli">
        <MetricCard
          icon={Clock}
          label="Ore"
          value={
            <span className="tabular-nums">
              {estimatedHours ? `${hours(actualHours)} / ${hours(estimatedHours)}` : hours(actualHours)}
            </span>
          }
          hint={
            <span className="block space-y-0.5">
              <span className="block">
                {usage.percent === null ? (
                  "Nessuna stima"
                ) : usage.overBy > 0 ? (
                  <span className="text-rose-700 dark:text-rose-300">
                    +{hours(usage.overBy)} oltre la stima
                  </span>
                ) : (
                  `${usage.percent}% della stima`
                )}
              </span>
              <span className="block tabular-nums">
                {hours(billedHours)} fatturate · {hours(hoursToBill(actualHours, billedHours))} da fatturare
              </span>
            </span>
          }
          compactOnMobile
          className="h-full transition-colors hover:border-foreground/30"
        />
      </MetricTileLink>
      {totals ? (
        <MetricTileLink href="#economico">
          <MetricCard
            icon={CircleDollarSign}
            label="Fatturato"
            value={formatEurCompact(totals.invoiced)}
            hint={
              [
                budgetAmount ? `di ${formatEurCompact(budgetAmount)} budget` : null,
                totals.outstanding > 0
                  ? `${formatEurCompact(totals.outstanding)} da incassare`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
            compactOnMobile
            className="h-full transition-colors hover:border-foreground/30"
          />
        </MetricTileLink>
      ) : null}
    </div>
  );
}

function ProgressBar({ percent }: { percent: number }) {
  return (
    <span className="block h-1 overflow-hidden rounded-full bg-muted">
      <span
        className="block h-full rounded-full bg-emerald-500"
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </span>
  );
}
