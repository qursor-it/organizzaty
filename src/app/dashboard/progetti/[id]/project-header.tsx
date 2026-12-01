import Link from "next/link";
import { Building2, CalendarRange, FileText, FolderKanban } from "lucide-react";
import { formatRome } from "@/lib/datetime";
import { StatusBadge, statusOptions } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { ProjectData } from "@/modules/projects/project.types";
import { StatusAutoSelect } from "../../_components/status-auto-select";
import { EVENT_TINT_CLASS, eventTone } from "../../calendario/event-tone";
import { changeProjectStatusAction } from "./actions";
import { ProjectDeadlineChip } from "./project-deadline-chip";
import { ProjectHeaderFields } from "./project-header-fields";
import { ProjectHeaderMenu } from "./project-header-menu";

/** «12 mag», con l'anno solo se non è quello corrente. */
function shortDate(date: Date): string {
  const sameYear = formatRome(date, { year: "numeric" }) === formatRome(new Date(), { year: "numeric" });
  return formatRome(date, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/**
 * Testata della pagina progetto: tile nel tono del cliente (lo stesso hash
 * che colora i suoi eventi in calendario, così progetto e cliente si
 * riconoscono), nome e responsabile modificabili inline, riga meta con
 * cliente, date, scadenza e preventivo di riferimento; a destra stato e kebab.
 */
export function ProjectHeader({
  project,
  users,
  managerName,
  manage,
  referenceQuote,
}: {
  project: ProjectData;
  users: { id: string; name: string }[];
  managerName?: string;
  manage: boolean;
  /** Preventivo di riferimento, se esiste e l'utente può leggere i preventivi. */
  referenceQuote: { id: string; number: string } | null;
}) {
  const dates =
    project.startDate || project.endDate
      ? `${project.startDate ? shortDate(project.startDate) : "…"} → ${
          project.endDate ? shortDate(project.endDate) : "…"
        }`
      : null;

  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      {/* Su telefono il blocco del nome prende la riga intera e stato/kebab
          scendono sotto: il nome è un campo di testo, non va a capo, e
          accanto ai controlli restava troncato a metà. */}
      <div className="flex min-w-0 flex-1 items-start gap-3 max-sm:basis-full">
        <span
          aria-hidden
          className={cn(
            "flex size-12 shrink-0 items-center justify-center rounded-xl",
            EVENT_TINT_CLASS[eventTone(project.clientId)],
          )}
        >
          <FolderKanban className="size-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <ProjectHeaderFields
            project={{ id: project.id, name: project.name, managerId: project.managerId }}
            users={users}
            managerName={managerName}
            canEdit={manage}
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <Link
              href={`/dashboard/clienti/${project.clientId}`}
              className="flex min-w-0 items-center gap-1.5 hover:text-foreground hover:underline"
            >
              <Building2 className="size-3.5 shrink-0" />
              <span className="truncate">{project.clientName ?? "Cliente"}</span>
            </Link>
            {dates ? (
              <span className="flex items-center gap-1.5 tabular-nums">
                <CalendarRange className="size-3.5 shrink-0" />
                {dates}
              </span>
            ) : null}
            <ProjectDeadlineChip endDate={project.endDate} status={project.status} />
            {referenceQuote ? (
              <Link
                href={`/dashboard/preventivi/${referenceQuote.id}`}
                className="flex items-center gap-1.5 font-mono text-xs hover:text-foreground hover:underline"
              >
                <FileText className="size-3.5 shrink-0" />
                {referenceQuote.number}
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {manage ? (
          <>
            <StatusAutoSelect
              id={project.id}
              status={project.status}
              // «Archiviato» passa dal kebab, che archivia davvero (soft delete):
              // come semplice stato lascerebbe il progetto nelle liste attive.
              options={statusOptions("project").filter(
                (o) => o.value !== "archived" || project.status === "archived",
              )}
              action={changeProjectStatusAction}
              successMessage="Stato progetto aggiornato"
              triggerClassName="h-8 w-auto"
              ariaLabel="Stato progetto"
            />
            <ProjectHeaderMenu projectId={project.id} projectName={project.name} />
          </>
        ) : (
          <StatusBadge kind="project" value={project.status} />
        )}
      </div>
    </div>
  );
}
