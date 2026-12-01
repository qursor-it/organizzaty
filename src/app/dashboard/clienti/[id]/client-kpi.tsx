import { CircleDollarSign, FileText, FolderKanban, ListChecks } from "lucide-react";
import { formatEurCompact } from "@/lib/format";
import { isTaskClosed } from "@/lib/task-status";
import { cn } from "@/lib/utils";
import type { PaginatedInvoices } from "@/modules/invoices/invoice.types";
import type { PaginatedProjects } from "@/modules/projects/project.types";
import type { PaginatedQuotes } from "@/modules/quotes/quote.types";
import type { PaginatedTasks } from "@/modules/tasks/task.types";
import { MetricCard, MetricTileLink } from "../../_components/metric-card";

/**
 * I numeri "a colpo d'occhio" della scheda cliente. Tutti derivati dalle liste
 * già caricate dalla pagina: nessuna query in più, compresi gli hint. Il click
 * porta alla card corrispondente (ancora, non più un tab).
 *
 * Ogni tile economico segue il permesso del SUO modulo, non un "economico"
 * complessivo: i due moduli hanno default diversi (un member legge i preventivi
 * ma non le fatture), e una lista `null` è esattamente il segnale che la pagina
 * non l'ha potuta caricare. Con un flag unico «Da incassare» sarebbe comparso a
 * zero anche a chi le fatture non può vederle — un numero inventato.
 */
export function ClientKpi({
  projects,
  tasks,
  quotes,
  invoices,
}: {
  projects: PaginatedProjects | null;
  tasks: PaginatedTasks | null;
  quotes: PaginatedQuotes | null;
  invoices: PaginatedInvoices | null;
}) {
  const activeProjects = projects?.items.filter((p) => p.status === "active").length ?? 0;
  const pausedProjects = projects?.items.filter((p) => p.status === "paused").length ?? 0;

  const openTasks = tasks?.items.filter((t) => !isTaskClosed(t.status)) ?? [];
  const urgentTasks = openTasks.filter((t) => t.priority === "urgent").length;

  const openQuotes = quotes?.items.filter(
    (q) => q.status === "draft" || q.status === "sent",
  );
  const openQuotesValue = openQuotes?.reduce((s, q) => s + q.totalAmount, 0) ?? 0;
  const sentQuotes = openQuotes?.filter((q) => q.status === "sent").length ?? 0;

  const unpaidInvoices = invoices?.items.filter(
    (i) => i.status !== "paid" && i.status !== "cancelled",
  );
  const outstandingValue =
    unpaidInvoices?.reduce((s, i) => s + (i.totalAmount - i.paidAmount), 0) ?? 0;
  const overdueInvoices = unpaidInvoices?.filter((i) => i.status === "overdue").length ?? 0;

  // Con i soli due tile di sempre la griglia resta a due colonne: quattro
  // colonne mezze vuote farebbero sembrare la riga incompleta.
  const columns = 2 + (quotes ? 1 : 0) + (invoices ? 1 : 0);

  return (
    // Due colonne già dal telefono (e tile compatte, v. `compactOnMobile`): in
    // colonna singola i quattro riquadri riempivano una schermata intera prima
    // di arrivare al primo contenuto.
    <div
      className={cn(
        "grid grid-cols-2 gap-2.5 sm:gap-4",
        columns === 3 && "lg:grid-cols-3",
        columns === 4 && "lg:grid-cols-4",
      )}
    >
      <MetricTileLink href="#attivita">
        <MetricCard
          icon={FolderKanban}
          label="Progetti attivi"
          value={activeProjects}
          hint={pausedProjects > 0 ? `${pausedProjects} in pausa` : undefined}
          compactOnMobile
          className="h-full transition-colors hover:border-foreground/30"
        />
      </MetricTileLink>
      <MetricTileLink href="#attivita">
        <MetricCard
          icon={ListChecks}
          label="Task aperti"
          value={openTasks.length}
          hint={urgentTasks > 0 ? `${urgentTasks} urgenti` : undefined}
          compactOnMobile
          className="h-full transition-colors hover:border-foreground/30"
        />
      </MetricTileLink>
      {quotes ? (
        <MetricTileLink href="#preventivi">
          <MetricCard
            icon={FileText}
            label="Preventivi in corso"
            value={formatEurCompact(openQuotesValue)}
            hint={sentQuotes > 0 ? `${sentQuotes} in attesa di risposta` : undefined}
            compactOnMobile
            className="h-full transition-colors hover:border-foreground/30"
          />
        </MetricTileLink>
      ) : null}
      {invoices ? (
        <MetricTileLink href="#fatture">
          <MetricCard
            icon={CircleDollarSign}
            label="Da incassare"
            value={formatEurCompact(outstandingValue)}
            hint={
              overdueInvoices > 0
                ? `${overdueInvoices} ${overdueInvoices === 1 ? "fattura scaduta" : "fatture scadute"}`
                : undefined
            }
            compactOnMobile
            className="h-full transition-colors hover:border-foreground/30"
          />
        </MetricTileLink>
      ) : null}
    </div>
  );
}
