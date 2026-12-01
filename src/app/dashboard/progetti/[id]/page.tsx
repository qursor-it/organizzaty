import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { htmlToPlainText } from "@/lib/pdf/html-to-text";
import { hasModuleAccess } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { canManageCalendar } from "@/modules/calendar/calendar.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { canManageExpenses } from "@/modules/expenses/expense.permissions";
import { listCategories, listSuppliers } from "@/modules/expenses/expense.service";
import { canManageInvoices, canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { listInvoices } from "@/modules/invoices/invoice.service";
import { listColumns } from "@/modules/kanban-columns/kanban-column.service";
import { canManageMoney } from "@/modules/money/money.permissions";
import { listAccounts } from "@/modules/money/money.service";
import { canManageProjects } from "@/modules/projects/project.permissions";
import { getProject, listProjectOptions } from "@/modules/projects/project.service";
import { canManageQuotes, canReadQuotes } from "@/modules/quotes/quote.permissions";
import { listQuotes } from "@/modules/quotes/quote.service";
import { getDefaultTaxRateForIssuer, getSettings } from "@/modules/settings/settings.service";
import { canManageTasks, canReadTasks } from "@/modules/tasks/task.permissions";
import { getProjectTaskStats, listProjectTasks } from "@/modules/tasks/task.service";
import { loadTaskQuickEditPayload } from "@/modules/tasks/task-quick-edit";
import { displayUserName } from "@/lib/user-name";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";
import { PageDropZone } from "../../_components/page-drop-zone";
import { ListRowsSkeleton } from "../../_components/page-skeletons";
import { SectionCard } from "../../_components/section-card";
import { SectionNav, type SectionNavItem } from "../../_components/section-nav";
import { TaskQuickEditDialog, type QuickEditTask } from "../../kanban/task-quick-edit-dialog";
import { ProjectDetailsCard } from "./project-details-card";
import { ProjectEconomicsCard } from "./project-economics-card";
import { ProjectHeader } from "./project-header";
import { ProjectKpi } from "./project-kpi";
import { ProjectQuickActions } from "./project-quick-actions";
import {
  ProjectAttachmentsCard,
  ProjectCommentsCard,
  ProjectNotesCard,
} from "./project-side-cards";
import { ProjectTaskCard } from "./project-task-card";
import { toProjectTaskRow } from "./project-task-row";
import { ProjectUpcomingCard, UPCOMING_DAYS } from "./project-upcoming-card";

/**
 * Pagina progetto: il posto dove si lavora al progetto ogni giorno.
 *
 * Stesso schema della scheda cliente: header con stato e kebab, azioni rapide,
 * KPI, poi due colonne — i task al centro (con note e commenti), il rail con
 * dettagli, scadenze, economico e allegati. Sotto `lg` una colonna sola con la
 * barra delle sezioni.
 *
 * Arriva subito ciò che serve a header, KPI, task e azioni rapide; le card
 * secondarie fanno la propria query dentro un `<Suspense>`.
 */
export default async function ProgettoDettaglioPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ task?: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { id } = await params;
  const sp = await searchParams;
  const basePath = `/dashboard/progetti/${id}`;
  const project = await getProject(actor, id).catch((e) => {
    if (e instanceof NotFoundError) return null;
    throw e;
  });
  if (!project) notFound();

  // Ogni sezione segue il permesso del proprio modulo, come nella scheda
  // cliente: un member legge i preventivi ma non fatture e spese.
  const manage = canManageProjects(actor);
  const canTasks = canReadTasks(actor);
  const canAddTasks = canManageTasks(actor);
  const canQuotes = canReadQuotes(actor);
  const canInvoices = canReadInvoices(actor);
  const canCreateQuotes = canManageQuotes(actor);
  const canCreateInvoices = canManageInvoices(actor);
  const canEvents = canManageCalendar(actor);
  // La spesa nasce pagata da un conto: servono spese e conti.
  const canExpenses = canManageExpenses(actor) && canManageMoney(actor);
  const canUpload = hasModuleAccess(actor, "attachments", "write");
  const needsBilling = canCreateQuotes || canCreateInvoices;

  const [
    stats,
    openTasks,
    users,
    clients,
    teamWorkspaces,
    clientQuotes,
    invoices,
    defaultTaxRate,
    settings,
    expenseData,
    taskPayload,
    projectOptions,
  ] = await Promise.all([
    canTasks ? getProjectTaskStats(actor, id) : Promise.resolve(null),
    canTasks ? listProjectTasks(actor, id, { scope: "open" }) : Promise.resolve(null),
    listUserOptions(actor),
    listClientOptions(actor),
    canAddTasks ? listWorkspaces(actor, false) : Promise.resolve([]),
    // Preventivi del cliente: scelta del preventivo di riferimento, link
    // nell'header e riga «rif.» nella card Economico.
    canQuotes
      ? listQuotes(actor, { clientId: project.clientId, pageSize: 100 }).catch(() => null)
      : Promise.resolve(null),
    // Servono al KPI «Fatturato» (sempre visibile) e alla card Economico.
    canInvoices
      ? listInvoices(actor, { projectId: id, pageSize: 100 }).catch(() => null)
      : Promise.resolve(null),
    // IVA di default di preventivo/fattura: se non si riesce a leggerla si
    // resta senza bottoni economici, meglio che precompilare un'aliquota
    // inventata su un documento fiscale.
    needsBilling ? getDefaultTaxRateForIssuer(actor.id).catch(() => null) : Promise.resolve(null),
    getSettings(),
    canExpenses
      ? Promise.all([listCategories(actor), listAccounts(actor), listSuppliers(actor)]).catch(
          () => null,
        )
      : Promise.resolve(null),
    // Task del modal di modifica rapida (?task=<code|id>): stessa fonte unica
    // della board kanban.
    sp.task ? loadTaskQuickEditPayload(actor, sp.task) : Promise.resolve(null),
    sp.task ? listProjectOptions(actor) : Promise.resolve([]),
  ]);

  const selectedTask: QuickEditTask | null = taskPayload?.task ?? null;
  // Colonne del workspace del task selezionato, per il selettore "Colonna" nel modal.
  const taskColumns = selectedTask?.workspaceId ? await listColumns(selectedTask.workspaceId) : [];

  const openAssigneeIds = (openTasks?.items ?? []).flatMap((t) =>
    t.assignedToId ? [t.assignedToId] : [],
  );
  const displayNames = await resolveUserNames(
    project.managerId ? [...openAssigneeIds, project.managerId] : openAssigneeIds,
  );
  const managerName = project.managerId
    ? displayUserName(displayNames.get(project.managerId))
    : undefined;

  const referenceQuote =
    (project.quoteId && clientQuotes?.items.find((q) => q.id === project.quoteId)) || null;
  const openRows = openTasks?.items.map(toProjectTaskRow) ?? [];
  const horizon = Date.now() + UPCOMING_DAYS * 86_400_000;
  const upcomingTasks = openRows
    .filter((t) => t.dueDate && new Date(t.dueDate).getTime() <= horizon)
    .map((t) => ({ id: t.id, code: t.code, title: t.title, status: t.status, dueDate: t.dueDate! }));
  const mainWorkspaceId = stats?.mainWorkspaceId ?? null;
  const hasEconomics = canQuotes || canInvoices || canExpenses;

  const billing =
    needsBilling && defaultTaxRate !== null
      ? {
          // L'emittente di default è l'utente corrente (voce vuota del select).
          users: users.filter((u) => u.id !== actor.id).map((u) => ({ id: u.id, name: u.name })),
          currentUserName: actor.name,
          defaultTaxRate,
          invoicingMode: settings.invoicingMode,
        }
      : null;

  const sections: SectionNavItem[] = [
    ...(canTasks ? [{ id: "task", label: "Task" }] : []),
    { id: "note", label: "Note" },
    { id: "commenti", label: "Commenti" },
    { id: "dettagli", label: "Dettagli" },
    { id: "scadenze", label: "Scadenze" },
    ...(hasEconomics ? [{ id: "economico", label: "Economico" }] : []),
    { id: "allegati", label: "Allegati" },
  ];

  return (
    <PageDropZone entityType="project" entityId={id} clientId={project.clientId} canUpload={canUpload}>
      {/* `pb` sotto `md`: il FAB «Nuovo task» (fisso in basso a destra)
          coprirebbe l'ultima card. */}
      <div className="space-y-4 pb-16 md:pb-0">
        <ProjectHeader
          project={project}
          users={users}
          managerName={managerName}
          manage={manage}
          referenceQuote={referenceQuote ? { id: referenceQuote.id, number: referenceQuote.number } : null}
        />
        <ProjectQuickActions
          projectId={project.id}
          clientId={project.clientId}
          clientName={project.clientName ?? ""}
          canAddTask={canAddTasks}
          canUpload={canUpload}
          canQuotes={canCreateQuotes}
          canInvoices={canCreateInvoices}
          canEvents={canEvents}
          billing={billing}
          calendarUsers={canEvents ? users : null}
          expenses={
            expenseData
              ? {
                  categories: expenseData[0],
                  accounts: expenseData[1].map((a) => ({ id: a.id, name: a.name })),
                  suppliers: expenseData[2],
                  defaultDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(
                    new Date(),
                  ),
                }
              : null
          }
          kanbanHref={
            mainWorkspaceId ? `/dashboard/kanban?workspace=${mainWorkspaceId}&project=${id}` : null
          }
        />
        <SectionNav sections={sections} />
        <ProjectKpi
          stats={stats ?? { byStatus: {}, overdue: 0, mainWorkspaceId: null }}
          actualHours={project.actualHours}
          estimatedHours={project.estimatedHours}
          billedHours={project.billedHours}
          budgetAmount={project.budgetAmount}
          invoices={invoices?.items ?? null}
        />

        {/* `grid-cols-1` esplicito: senza, sotto `lg` la colonna implicita si
            dimensiona sul min-content dei figli e le card sbordano (v. scheda
            cliente). */}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            {canTasks && stats ? (
              <ProjectTaskCard
                projectId={project.id}
                clientId={project.clientId}
                basePath={basePath}
                actorId={actor.id}
                initialOpenTasks={openRows}
                openTotal={openTasks?.total ?? 0}
                closedCounts={{
                  done: stats.byStatus.done ?? 0,
                  cancelled: stats.byStatus.cancelled ?? 0,
                }}
                users={users}
                userNames={Object.fromEntries(displayNames)}
                canEdit={canAddTasks}
                canAdd={canAddTasks}
                workspaces={teamWorkspaces.map((w) => ({ id: w.id, name: w.name }))}
                defaultWorkspaceId={mainWorkspaceId}
              />
            ) : null}

            <Suspense fallback={<CardSkeleton id="note" title="Note" rows={3} />}>
              <ProjectNotesCard actor={actor} projectId={project.id} clientId={project.clientId} />
            </Suspense>

            <Suspense fallback={<CardSkeleton id="commenti" title="Commenti" rows={3} />}>
              <ProjectCommentsCard actor={actor} projectId={project.id} path={basePath} />
            </Suspense>
          </div>

          <div className="space-y-4">
            <ProjectDetailsCard
              project={project}
              descriptionText={htmlToPlainText(project.description)}
              clients={clients}
              manage={manage}
              showBudget={canInvoices}
              quotes={
                clientQuotes
                  ? clientQuotes.items.map((q) => ({ id: q.id, number: q.number, title: q.title }))
                  : null
              }
            />

            <Suspense fallback={<CardSkeleton id="scadenze" title="Prossime scadenze" rows={3} />}>
              <ProjectUpcomingCard
                actor={actor}
                projectId={project.id}
                clientId={project.clientId}
                basePath={basePath}
                tasks={upcomingTasks}
              />
            </Suspense>

            {hasEconomics ? (
              <Suspense fallback={<CardSkeleton id="economico" title="Economico" rows={3} />}>
                <ProjectEconomicsCard
                  actor={actor}
                  projectId={project.id}
                  budgetAmount={canInvoices ? project.budgetAmount : null}
                  invoices={invoices?.items ?? null}
                  canQuotes={canQuotes}
                  canExpenses={canExpenses}
                  referenceQuote={referenceQuote}
                />
              </Suspense>
            ) : null}

            <Suspense fallback={<CardSkeleton id="allegati" title="Allegati" rows={2} />}>
              <ProjectAttachmentsCard actor={actor} projectId={project.id} />
            </Suspense>
          </div>
        </div>

        {selectedTask ? (
          <TaskQuickEditDialog
            key={selectedTask.id}
            task={selectedTask}
            columns={taskColumns}
            workspaces={[]}
            users={users}
            clients={clients}
            projects={projectOptions}
            basePath={basePath}
            workspaceId={null}
            comments={taskPayload?.comments ?? []}
            subtasks={taskPayload?.subtasks ?? []}
            notes={taskPayload?.notes ?? []}
            attachments={taskPayload?.attachments ?? []}
            canManageAttachments={canUpload}
            maxUploadBytes={MAX_UPLOAD_BYTES}
            entries={taskPayload?.entries ?? []}
            currentUserId={actor.id}
            canDeleteAnyComment={hasModuleAccess(actor, "comments", "manage")}
          />
        ) : null}
      </div>
    </PageDropZone>
  );
}

/** Scheletro di una card in streaming: stessa ancora, così la barra sezioni funziona già. */
function CardSkeleton({ id, title, rows }: { id: string; title: string; rows: number }) {
  return (
    <SectionCard id={id} title={title}>
      <ListRowsSkeleton rows={rows} />
    </SectionCard>
  );
}
