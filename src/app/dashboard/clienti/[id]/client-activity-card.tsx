import Link from "next/link";
import { FolderKanban } from "lucide-react";
import { StatusBadge, type StatusKind } from "@/lib/status-badge";
import { isTaskClosed } from "@/lib/task-status";
import type { PaginatedProjects } from "@/modules/projects/project.types";
import type { PaginatedTasks } from "@/modules/tasks/task.types";
import { SectionCard } from "../../_components/section-card";

/** Righe per colonna: oltre resta il conteggio "+N", le liste complete stanno
 * nei moduli Progetti e Task (che in V1 non filtrano ancora per cliente). */
const MAX_ROWS = 4;

interface CompactItem {
  id: string;
  href: string;
  label: string;
  status: string;
}

/** Colonna compatta: titolo con conteggio, righe nome + stato, coda "+N altri". */
function ActivityColumn({
  title,
  items,
  total,
  kind,
  empty,
  moreLabel,
}: {
  title: string;
  items: CompactItem[];
  total: number;
  kind: StatusKind;
  empty: string;
  moreLabel: string;
}) {
  const rest = total - Math.min(items.length, MAX_ROWS);
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title} <span className="tabular-nums">· {total}</span>
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="-mx-2 divide-y">
          {items.slice(0, MAX_ROWS).map((it) => (
            <Link
              key={it.id}
              href={it.href}
              className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted/50"
            >
              <span className="min-w-0 flex-1 truncate text-sm">{it.label}</span>
              <StatusBadge kind={kind} value={it.status} className="shrink-0" />
            </Link>
          ))}
        </div>
      )}
      {rest > 0 ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          +{rest} {moreLabel}
        </p>
      ) : null}
    </section>
  );
}

/**
 * Card «Attività»: progetti e task del cliente in due colonne compatte,
 * al posto del vecchio tab. Le liste arrivano già caricate dalla pagina
 * (servono anche ai KPI): `null` significa permesso di lettura mancante.
 */
export function ClientActivityCard({
  projects,
  tasks,
}: {
  projects: PaginatedProjects | null;
  tasks: PaginatedTasks | null;
}) {
  if (!projects && !tasks) return null;

  // "Task aperti" ha la stessa definizione del KPI che punta a questa card:
  // se divergessero, il numero in alto contraddirebbe l'elenco qui sotto.
  const openTasks = tasks?.items.filter((t) => !isTaskClosed(t.status)) ?? [];

  return (
    <SectionCard id="attivita" title="Attività" icon={FolderKanban}>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        {projects ? (
          <ActivityColumn
            title="Progetti"
            total={projects.total}
            kind="project"
            empty="Nessun progetto."
            moreLabel="altri progetti"
            items={projects.items.map((p) => ({
              id: p.id,
              href: `/dashboard/progetti/${p.id}`,
              label: p.name,
              status: p.status,
            }))}
          />
        ) : null}

        {tasks ? (
          <ActivityColumn
            title="Task aperti"
            total={openTasks.length}
            kind="task"
            empty="Nessun task aperto."
            moreLabel="altri task"
            items={openTasks.map((t) => ({
              id: t.id,
              href: `/dashboard/task/${t.id}`,
              label: t.title,
              status: t.status,
            }))}
          />
        ) : null}
      </div>
    </SectionCard>
  );
}
