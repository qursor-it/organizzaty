import { addDaysToKey, dayKeyInTz, wallTimeToUtc } from "@/lib/datetime";
import { hasModuleAccess, requirePermission, type AuthUser, type ModuleKey } from "@/lib/permissions";
import * as dashboardRepo from "./dashboard.repository";

/**
 * Le metriche di `economics()`/`pipeline()`/`monthlyTrend()`/`counters()`
 * derivano da query che aggregano più moduli in un'unica shape (es.
 * `economics()` somma fatture+conti+spese in un solo oggetto) — non sono
 * scindibili per modulo senza riscrivere il repository. Mostrate se l'utente
 * ha lettura su almeno uno dei moduli davvero sensibili coinvolti, stesso
 * criterio "any" usato per il tab Commerciale della pagina cliente.
 *
 * "quotes" è escluso di proposito: il default member è già "read" (i
 * preventivi sono visibili singolarmente), ma qui includerlo farebbe trapelare
 * anche saldo conti/incassato/spese totali — dati ben più sensibili — a
 * qualunque member per il solo fatto di poter leggere i preventivi.
 */
function canSeeEconomics(actor: AuthUser): boolean {
  return (
    hasModuleAccess(actor, "money", "read") ||
    hasModuleAccess(actor, "invoices", "read") ||
    hasModuleAccess(actor, "payments", "read") ||
    hasModuleAccess(actor, "expenses", "read")
  );
}

export interface StaleTask {
  id: string;
  code: string | null;
  title: string;
  status: string;
  statusChangedAt: Date;
  workspaceId: string | null;
  isPrivate: boolean;
}

/**
 * Dentro i blocchi, `null` = il modulo da cui viene il valore non è leggibile
 * (permesso o modulo spento per l'azienda): la query aggrega più moduli, la
 * maschera si applica dopo.
 */
export interface OverviewData {
  economics: {
    cashedIn: number | null;
    outstanding: number | null;
    accountsBalance: number | null;
    totalExpenses: number | null;
  } | null;
  pipeline: {
    leadsByStatus: { status: string; count: number }[];
    quotesSentValue: number | null;
  } | null;
  trend: { month: string; incassi: number; spese: number }[] | null;
  leadFlow: {
    months: { month: string; count: number }[];
    total: number;
    converted: number;
  } | null;
  leadFunnel: { status: string; count: number }[] | null;
  work: {
    myOpenTasks: number | null;
    activeProjects: number | null;
    projectsByStatus: { status: string; count: number }[] | null;
  };
  /** Task fermi: entrambe le viste, il toggle Miei/Tutti è client-side. */
  staleTasks: { mine: StaleTask[]; all: StaleTask[] };
  counters: {
    tasksDue: number | null;
    invoicesOverdue: number | null;
    quotesExpiring: number | null;
    paymentsExpected: number | null;
  } | null;
}

/**
 * KPI della dashboard. Le metriche economiche (incassato, saldo conti, pipeline,
 * contatori finanziari) sono visibili solo a chi ha lettura su almeno un modulo
 * economico (feature 20).
 */
export async function getOverview(actor: AuthUser): Promise<OverviewData> {
  requirePermission(actor.isActive);
  const economic = canSeeEconomics(actor);
  const can = (module: ModuleKey) => hasModuleAccess(actor, module, "read");
  const leads = can("leads");
  const quotes = can("quotes");
  const tasks = can("tasks");
  const projects = can("projects");
  /** Il valore se il modulo è leggibile, altrimenti null. */
  const only = <T,>(allowed: boolean, value: T): T | null => (allowed ? value : null);

  const [economics, pipeline, trend, leadFlow, leadFunnel, work, counters, staleMine, staleAll] =
    await Promise.all([
      economic ? dashboardRepo.economics() : Promise.resolve(null),
      economic && (leads || quotes) ? dashboardRepo.pipeline() : Promise.resolve(null),
      // Il trend mette incassi e spese sullo stesso grafico: servono entrambi.
      economic && can("payments") && can("expenses") ? dashboardRepo.monthlyTrend(12) : Promise.resolve(null),
      economic && leads ? dashboardRepo.leadFlow(12) : Promise.resolve(null),
      economic && leads ? dashboardRepo.leadFunnel() : Promise.resolve(null),
      dashboardRepo.work(actor.id),
      economic ? dashboardRepo.counters() : Promise.resolve(null),
      tasks ? dashboardRepo.staleTasks(actor.id, false) : Promise.resolve([]),
      tasks ? dashboardRepo.staleTasks(actor.id, true) : Promise.resolve([]),
    ]);

  return {
    economics: economics && {
      cashedIn: only(can("payments"), economics.cashedIn),
      outstanding: only(can("invoices"), economics.outstanding),
      accountsBalance: only(can("money"), economics.accountsBalance),
      totalExpenses: only(can("expenses"), economics.totalExpenses),
    },
    pipeline: pipeline && {
      leadsByStatus: leads ? pipeline.leadsByStatus : [],
      quotesSentValue: only(quotes, pipeline.quotesSentValue),
    },
    trend,
    leadFlow,
    leadFunnel,
    work: {
      myOpenTasks: only(tasks, work.myOpenTasks),
      activeProjects: only(projects, work.activeProjects),
      projectsByStatus: only(projects, work.projectsByStatus),
    },
    counters: counters && {
      tasksDue: only(tasks, counters.tasksDue),
      invoicesOverdue: only(can("invoices"), counters.invoicesOverdue),
      quotesExpiring: only(quotes, counters.quotesExpiring),
      paymentsExpected: only(can("payments"), counters.paymentsExpected),
    },
    staleTasks: { mine: staleMine, all: staleAll },
  };
}

export type TaskOverviewItem = dashboardRepo.TaskOverviewRecord & {
  clientName: string | null;
  projectName: string | null;
  /** Colonna kanban in cui si trova il task: lo stato detto come sulla board. */
  columnName: string | null;
};

export interface TaskOverviewData {
  /** Task che riguardano l'utente, divisi per urgenza. */
  overdue: TaskOverviewItem[];
  today: TaskOverviewItem[];
  week: TaskOverviewItem[];
  later: TaskOverviewItem[];
  /** Aperti senza scadenza: non urgenti per data, ma non per questo invisibili. */
  undated: TaskOverviewItem[];
  /** Fermi nella stessa colonna da troppo tempo (vedi STALE_AFTER_DAYS). */
  stale: TaskOverviewItem[];
  mineTotal: number;
  /** Carico degli altri, per persona. */
  others: { userId: string; name: string; open: number; overdue: number }[];
  unassigned: { items: TaskOverviewItem[]; total: number };
}

/**
 * Un task "fermo" è uno che non cambia colonna da una settimana: è la stessa
 * soglia della barra di permanenza sulle card kanban (STALE_DAYS), così i due
 * indicatori raccontano la stessa storia.
 */
export const STALE_AFTER_DAYS = 7;

/** Confine di giornata a Roma, non "adesso meno 24 ore" (vedi audit). */
function romeDayStart(day: string): Date {
  return wallTimeToUtc(`${day}T00:00:00.000`);
}

/**
 * Dashboard operativa: il proprio lavoro diviso per urgenza, più uno sguardo
 * a quello degli altri.
 *
 * I task dell'utente arrivano con una query sola e vengono divisi qui: sono
 * poche centinaia al massimo (vedi `myOpenTasks`) e dividerli in memoria evita
 * cinque query quasi identiche che differiscono solo per l'intervallo di date.
 */
export async function getTaskOverview(
  actor: AuthUser,
  now: Date = new Date(),
): Promise<TaskOverviewData> {
  requirePermission(actor.isActive);
  // Task spenti per l'azienda (o senza lettura): niente da mostrare.
  if (!hasModuleAccess(actor, "tasks", "read")) {
    return { overdue: [], today: [], week: [], later: [], undated: [], stale: [], mineTotal: 0, others: [], unassigned: { items: [], total: 0 } };
  }
  const projects = hasModuleAccess(actor, "projects", "read");

  const oggi = dayKeyInTz(now);
  const inizioOggi = romeDayStart(oggi);
  const inizioDomani = romeDayStart(addDaysToKey(oggi, 1));
  const fineSettimana = romeDayStart(addDaysToKey(oggi, 8));
  const sogliaFermi = new Date(
    inizioOggi.getTime() - STALE_AFTER_DAYS * 24 * 60 * 60 * 1000,
  );

  const [grezzi, others, unassignedRaw] = await Promise.all([
    dashboardRepo.myOpenTasks(actor.id),
    dashboardRepo.othersWorkload(actor.id, now),
    dashboardRepo.unassignedTasks(),
  ]);

  // Nomi di clienti e progetti in un colpo solo per tutti i task mostrati.
  const labels = await dashboardRepo.taskLabels([...grezzi, ...unassignedRaw.items]);
  const conNomi = (t: dashboardRepo.TaskOverviewRecord): TaskOverviewItem => ({
    ...t,
    clientName: t.clientId ? (labels.clients.get(t.clientId) ?? null) : null,
    projectName: projects && t.projectId ? (labels.projects.get(t.projectId) ?? null) : null,
    columnName: t.columnId ? (labels.columns.get(t.columnId) ?? null) : null,
  });
  const mine = grezzi.map(conNomi);
  const unassigned = {
    items: unassignedRaw.items.map(conNomi),
    total: unassignedRaw.total,
  };

  const overdue: TaskOverviewItem[] = [];
  const today: TaskOverviewItem[] = [];
  const week: TaskOverviewItem[] = [];
  const later: TaskOverviewItem[] = [];
  const undated: TaskOverviewItem[] = [];

  for (const t of mine) {
    if (!t.dueDate) undated.push(t);
    else if (t.dueDate < inizioOggi) overdue.push(t);
    else if (t.dueDate < inizioDomani) today.push(t);
    else if (t.dueDate < fineSettimana) week.push(t);
    else later.push(t);
  }

  return {
    overdue,
    today,
    week,
    later,
    undated,
    // I fermi si pescano da tutti i propri, in ritardo compresi: un task
    // scaduto E fermo da due settimane merita di comparire in entrambi.
    stale: mine
      .filter((t) => t.statusChangedAt < sogliaFermi)
      .sort((a, b) => a.statusChangedAt.getTime() - b.statusChangedAt.getTime()),
    mineTotal: mine.length,
    others,
    unassigned,
  };
}
