"use client";

import { useState } from "react";
import { Link2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { copyToClipboard } from "@/lib/clipboard";
import { BreadcrumbSegment as Segment, type Option } from "./breadcrumb-segment";
import { TONE_FG_CLASS } from "@/lib/status-badge";

/**
 * Breadcrumb del task stile Jira: Workspace / Cliente / Progetto / CODICE.
 * Ogni segmento si clicca per riassegnare il valore via popover con ricerca
 * (stesso stack del Combobox, v. BreadcrumbSegment). Presentazionale: il
 * salvataggio è del chiamante via onChange. Il chip finale copia il link del
 * task negli appunti (unico punto di "copia link": non ce n'è un altro
 * nell'header dei chiamanti).
 */

export type TaskBreadcrumbField = "workspaceId" | "clientId" | "projectId";

/**
 * Regola dominio condivisa con i combobox laterali: se il progetto corrente
 * non appartiene al nuovo cliente va azzerato.
 */
export function nextProjectId(
  currentProjectId: string,
  newClientId: string,
  projects: { id: string; clientId: string }[],
): string {
  return projects.some(
    (p) => p.id === currentProjectId && p.clientId === newClientId,
  )
    ? currentProjectId
    : "";
}

export function TaskBreadcrumb({
  workspace,
  client,
  project,
  code,
  taskHref,
  workspaces,
  clients,
  projects,
  hrefs,
  onChange,
  onCreateProject,
  className,
}: {
  workspace: Option | null;
  client: Option | null;
  project: Option | null;
  code: string | null;
  /** Percorso assoluto della pagina del task, per il chip "Copia link". */
  taskHref: string;
  workspaces: Option[];
  clients: Option[];
  projects: { id: string; name: string; clientId: string }[];
  hrefs: { workspace?: string; client?: string; project?: string };
  onChange: (field: TaskBreadcrumbField, value: string) => void;
  /**
   * Se presente, il segmento "progetto" permette di crearne uno al volo per il
   * cliente selezionato (serve un cliente: un progetto senza cliente non esiste).
   * Ritorna true se il progetto è stato creato e selezionato.
   */
  onCreateProject?: (name: string) => Promise<boolean>;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  // Come nei combobox laterali: senza cliente si può scegliere solo il
  // progetto già assegnato; col cliente, solo i suoi progetti.
  const projectOptions = projects.filter(
    (p) => p.clientId === (client?.id ?? "") || p.id === project?.id,
  );

  const sep = <span className="text-muted-foreground/40">/</span>;

  return (
    <nav
      aria-label="Percorso task"
      className={cn("flex min-w-0 flex-wrap items-center gap-1", className)}
    >
      <Segment
        value={workspace}
        label="workspace"
        placeholder="workspace"
        options={workspaces}
        href={hrefs.workspace}
        searchPlaceholder="Cerca workspace…"
        onSelect={(id) => onChange("workspaceId", id)}
      />
      {sep}
      <Segment
        value={client}
        label="cliente"
        placeholder="cliente"
        options={clients}
        href={hrefs.client}
        searchPlaceholder="Cerca cliente…"
        onSelect={(id) => onChange("clientId", id)}
        warnWhenEmpty
      />
      {sep}
      <Segment
        value={project}
        label="progetto"
        placeholder="progetto"
        options={projectOptions}
        href={hrefs.project}
        searchPlaceholder="Cerca progetto…"
        onSelect={(id) => onChange("projectId", id)}
        warnWhenEmpty
        // Un progetto appartiene sempre a un cliente: senza cliente scelto la
        // creazione al volo non è offerta.
        onCreate={onCreateProject && client ? onCreateProject : undefined}
      />
      {sep}
      <button
        type="button"
        title={copied ? "Link copiato!" : "Copia link"}
        aria-label={copied ? "Link copiato" : "Copia link al task"}
        className={cn(
          "flex max-w-44 items-center gap-1 truncate rounded border border-border/60 bg-muted/40 px-1.5 py-0.5 text-xs font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground",
          copied && TONE_FG_CLASS.success,
        )}
        onClick={() => {
          void copyToClipboard(`${window.location.origin}${taskHref}`);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {code ?? "Link"}
        <Link2 className="h-3 w-3 shrink-0" aria-hidden />
      </button>
    </nav>
  );
}
