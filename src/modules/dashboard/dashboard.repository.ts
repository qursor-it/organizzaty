import { displayUserName } from "@/lib/user-name";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import { CLOSED_TASK_STATUSES } from "@/lib/task-status";
import { listAccountsWithBalances } from "@/modules/money/money.repository";

const OPEN_LEAD_STATUSES = [
  "new",
  "contacted",
  "meeting_scheduled",
  "quote_sent",
] as const;
const OUTSTANDING_INVOICE_STATUSES = [
  "issued",
  "partially_paid",
  "overdue",
] as const;
const LEAD_FUNNEL_STATUSES = ["new", "contacted", "quote_sent", "won"] as const;

export async function economics() {
  const [paidAgg, outstandingAgg, accounts, expensesAgg] = await Promise.all([
    prisma.invoice.aggregate({
      where: { deletedAt: null },
      _sum: { paidAmount: true },
    }),
    prisma.invoice.aggregate({
      where: { deletedAt: null, status: { in: [...OUTSTANDING_INVOICE_STATUSES] } },
      _sum: { totalAmount: true, paidAmount: true },
    }),
    listAccountsWithBalances(),
    prisma.expense.aggregate({
      where: { deletedAt: null, status: "paid" },
      _sum: { amount: true },
    }),
  ]);

  const outstanding =
    (outstandingAgg._sum.totalAmount?.toNumber() ?? 0) -
    (outstandingAgg._sum.paidAmount?.toNumber() ?? 0);
  const accountsBalance = accounts.reduce((s, a) => s + a.balance, 0);

  return {
    cashedIn: paidAgg._sum.paidAmount?.toNumber() ?? 0,
    outstanding: Math.round(outstanding * 100) / 100,
    accountsBalance: Math.round(accountsBalance * 100) / 100,
    totalExpenses: expensesAgg._sum.amount?.toNumber() ?? 0,
  };
}

export async function pipeline() {
  const [leadGroups, sentQuotes] = await Promise.all([
    prisma.lead.groupBy({
      by: ["status"],
      where: { deletedAt: null, status: { in: [...OPEN_LEAD_STATUSES] } },
      _count: { _all: true },
    }),
    prisma.quote.aggregate({
      where: { deletedAt: null, status: "sent" },
      _sum: { totalAmount: true },
    }),
  ]);
  return {
    leadsByStatus: leadGroups.map((g) => ({
      status: g.status,
      count: g._count._all,
    })),
    quotesSentValue: sentQuotes._sum.totalAmount?.toNumber() ?? 0,
  };
}

/**
 * Conteggio lead per fase del funnel commerciale (nuovo → contattato →
 * preventivo inviato → vinto) — ispirato a "Sales Pipeline" di
 * next-shadcn-admin-dashboard/crm-v1. A differenza di `pipeline()` include
 * anche "won" (qui serve come ultima fase del funnel, non come lead ancora
 * aperto).
 */
export async function leadFunnel() {
  const groups = await prisma.lead.groupBy({
    by: ["status"],
    where: { deletedAt: null, status: { in: [...LEAD_FUNNEL_STATUSES] } },
    _count: { _all: true },
  });
  const countByStatus = new Map(groups.map((g) => [g.status, g._count._all]));
  return LEAD_FUNNEL_STATUSES.map((status) => ({
    status,
    count: countByStatus.get(status) ?? 0,
  }));
}

const PROJECT_STATUS_BREAKDOWN = ["active", "paused", "completed"] as const;

export async function work(userId: string) {
  const [myOpenTasks, activeProjects, projectStatusGroups] = await Promise.all([
    prisma.task.count({
      where: {
        deletedAt: null,
        assignedToId: userId,
        status: { notIn: [...CLOSED_TASK_STATUSES] },
      },
    }),
    prisma.project.count({ where: { deletedAt: null, status: "active" } }),
    prisma.project.groupBy({
      by: ["status"],
      where: { deletedAt: null, status: { in: [...PROJECT_STATUS_BREAKDOWN] } },
      _count: { _all: true },
    }),
  ]);
  const countByStatus = new Map(projectStatusGroups.map((g) => [g.status, g._count._all]));
  return {
    myOpenTasks,
    activeProjects,
    projectsByStatus: PROJECT_STATUS_BREAKDOWN.map((status) => ({
      status,
      count: countByStatus.get(status) ?? 0,
    })),
  };
}

/**
 * Andamento mensile di incassi (pagamenti ricevuti per paymentDate) e spese
 * (spese pagate per expenseDate) negli ultimi `monthsBack` mesi, mese corrente
 * incluso. Bucket per mese in chiave "YYYY-MM".
 */
export async function monthlyTrend(monthsBack = 6) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1);

  const [payments, expenses] = await Promise.all([
    prisma.payment.findMany({
      where: {
        deletedAt: null,
        status: "received",
        paymentDate: { gte: start },
      },
      select: { amount: true, paymentDate: true },
    }),
    prisma.expense.findMany({
      where: {
        deletedAt: null,
        status: "paid",
        expenseDate: { gte: start },
      },
      select: { amount: true, expenseDate: true },
    }),
  ]);

  const key = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

  const buckets = new Map<string, { incassi: number; spese: number }>();
  for (let i = 0; i < monthsBack; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    buckets.set(key(d), { incassi: 0, spese: 0 });
  }

  for (const p of payments) {
    if (!p.paymentDate) continue;
    const b = buckets.get(key(p.paymentDate));
    if (b) b.incassi += p.amount.toNumber();
  }
  for (const e of expenses) {
    const b = buckets.get(key(e.expenseDate));
    if (b) b.spese += e.amount.toNumber();
  }

  return [...buckets.entries()].map(([month, v]) => ({
    month,
    incassi: Math.round(v.incassi * 100) / 100,
    spese: Math.round(v.spese * 100) / 100,
  }));
}

/**
 * Andamento mensile dei lead creati negli ultimi `monthsBack` mesi (mese
 * corrente incluso), con totale e conteggio dei convertiti nel periodo —
 * ispirato a "Qualified Lead Flow" di next-shadcn-admin-dashboard/crm.
 */
export async function leadFlow(monthsBack = 12) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1);

  const leads = await prisma.lead.findMany({
    where: { deletedAt: null, createdAt: { gte: start } },
    select: { createdAt: true, convertedClientId: true },
  });

  const key = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

  const buckets = new Map<string, number>();
  for (let i = 0; i < monthsBack; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    buckets.set(key(d), 0);
  }

  let converted = 0;
  for (const l of leads) {
    const b = buckets.get(key(l.createdAt));
    if (b !== undefined) buckets.set(key(l.createdAt), b + 1);
    if (l.convertedClientId) converted += 1;
  }

  return {
    months: [...buckets.entries()].map(([month, count]) => ({ month, count })),
    total: leads.length,
    converted,
  };
}

/**
 * Task aperti fermi da più tempo nella loro colonna (statusChangedAt più
 * vecchio). Default: solo quelli dell'utente (assegnati a lui o suoi privati);
 * con `all` anche i task pubblici di tutti, come le board a cui rimandano.
 */
export async function staleTasks(userId: string, all = false, limit = 5) {
  const rows = await prisma.task.findMany({
    where: {
      deletedAt: null,
      status: { notIn: [...CLOSED_TASK_STATUSES] },
      OR: all
        ? [{ ownerId: null }, { ownerId: userId }]
        : [{ ownerId: userId }, { ownerId: null, assignedToId: userId }],
    },
    orderBy: { statusChangedAt: "asc" },
    take: limit,
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      statusChangedAt: true,
      workspaceId: true,
      ownerId: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    title: r.title,
    status: r.status,
    statusChangedAt: r.statusChangedAt,
    workspaceId: r.workspaceId,
    isPrivate: r.ownerId !== null,
  }));
}

export async function counters() {
  const now = new Date();
  const soon = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const [tasksDue, invoicesOverdue, quotesExpiring, paymentsExpected] =
    await Promise.all([
      prisma.task.count({
        where: {
          deletedAt: null,
          dueDate: { lte: soon },
          status: { notIn: [...CLOSED_TASK_STATUSES] },
        },
      }),
      // Scadute = ancora da incassare con data di scadenza passata (derivato,
      // non più basato su uno stato manuale "overdue").
      prisma.invoice.count({
        where: {
          deletedAt: null,
          status: { in: [...OUTSTANDING_INVOICE_STATUSES] },
          dueDate: { lt: now },
        },
      }),
      prisma.quote.count({
        where: { deletedAt: null, status: "sent", validUntil: { lte: soon } },
      }),
      prisma.payment.count({ where: { deletedAt: null, status: "expected" } }),
    ]);
  return { tasksDue, invoicesOverdue, quotesExpiring, paymentsExpected };
}

/**
 * Campi di un task mostrati nella dashboard operativa.
 *
 * Cliente, progetto e colonna restano id: su `Task` sono FK libere, senza
 * relazione Prisma, quindi i nomi si risolvono a parte con `taskLabels` — una
 * query per tabella sugli id davvero comparsi, non una join per riga.
 */
const TASK_OVERVIEW_SELECT = {
  id: true,
  code: true,
  title: true,
  status: true,
  priority: true,
  dueDate: true,
  statusChangedAt: true,
  assignedToId: true,
  ownerId: true,
  workspaceId: true,
  columnId: true,
  clientId: true,
  projectId: true,
} as const;

type TaskOverviewRow = {
  id: string;
  code: string | null;
  title: string;
  status: string;
  priority: string;
  dueDate: Date | null;
  statusChangedAt: Date;
  assignedToId: string | null;
  ownerId: string | null;
  workspaceId: string | null;
  columnId: string | null;
  clientId: string | null;
  projectId: string | null;
};

function mapTaskOverview(r: TaskOverviewRow) {
  return {
    id: r.id,
    code: r.code,
    title: r.title,
    status: r.status,
    priority: r.priority,
    dueDate: r.dueDate,
    statusChangedAt: r.statusChangedAt,
    assignedToId: r.assignedToId,
    isPrivate: r.ownerId !== null,
    workspaceId: r.workspaceId,
    columnId: r.columnId,
    clientId: r.clientId,
    projectId: r.projectId,
  };
}

export type TaskOverviewRecord = ReturnType<typeof mapTaskOverview>;

/**
 * Nomi di clienti, progetti e colonne citati da un insieme di task.
 *
 * La colonna serve perché è lì che si legge lo stato con le parole della
 * board: "In test" dice più di `in_progress`, che è solo lo stato tecnico a
 * cui la colonna è mappata. Le colonne eliminate restano risolvibili: un task
 * non ci finisce mai (la cancellazione lo sposta), ma se ci fosse un residuo
 * meglio mostrarne il nome che una riga muta.
 */
export async function taskLabels(tasks: TaskOverviewRecord[]) {
  const clientIds = [...new Set(tasks.map((t) => t.clientId).filter((id) => id !== null))];
  const projectIds = [...new Set(tasks.map((t) => t.projectId).filter((id) => id !== null))];
  const columnIds = [...new Set(tasks.map((t) => t.columnId).filter((id) => id !== null))];

  const [clients, projects, columns] = await Promise.all([
    clientIds.length
      ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    projectIds.length
      ? prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    columnIds.length
      ? prisma.kanbanColumn.findMany({
          where: { id: { in: columnIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);

  return {
    clients: new Map(clients.map((c) => [c.id, c.name])),
    projects: new Map(projects.map((p) => [p.id, p.name])),
    columns: new Map(columns.map((c) => [c.id, c.name])),
  };
}

/**
 * Task aperti che riguardano l'utente: assegnati a lui, oppure suoi privati
 * (kanban personale, dove l'assegnatario spesso non si valorizza).
 *
 * Tetto a 200 righe: la dashboard mostra i primi di ogni gruppo e i conteggi
 * arrivano da query dedicate, quindi non serve caricare una board intera per
 * dividerla in sezioni. Ordinati per scadenza, chi non ce l'ha in fondo.
 */
export async function myOpenTasks(userId: string, limit = 200) {
  const rows = await prisma.task.findMany({
    where: {
      deletedAt: null,
      archivedAt: null,
      status: { notIn: [...CLOSED_TASK_STATUSES] },
      OR: [{ assignedToId: userId }, { ownerId: userId }],
    },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { statusChangedAt: "asc" }],
    take: limit,
    select: TASK_OVERVIEW_SELECT,
  });
  return rows.map(mapTaskOverview);
}

/**
 * Carico degli altri: task pubblici aperti assegnati a qualcun altro,
 * raggruppati per persona con quanti sono in ritardo. Risponde alla domanda
 * "cosa dovrebbero fare gli altri" senza scaricare l'elenco intero.
 */
export async function othersWorkload(userId: string, now: Date) {
  const base: Prisma.TaskWhereInput = {
    deletedAt: null,
    archivedAt: null,
    ownerId: null,
    status: { notIn: [...CLOSED_TASK_STATUSES] },
    assignedToId: { not: null, notIn: [userId] },
  };

  const [aperti, inRitardo] = await Promise.all([
    prisma.task.groupBy({ by: ["assignedToId"], where: base, _count: { _all: true } }),
    prisma.task.groupBy({
      by: ["assignedToId"],
      where: { ...base, dueDate: { lt: now } },
      _count: { _all: true },
    }),
  ]);

  const ritardoPerId = new Map(inRitardo.map((g) => [g.assignedToId, g._count._all]));
  const ids = aperti.map((g) => g.assignedToId).filter((id): id is string => id !== null);
  const utenti = await prisma.user.findMany({
    where: { id: { in: ids }, memberships: { some: { organizationId: await currentOrganizationId() } } },
    select: { id: true, name: true },
  });
  const nomi = new Map(utenti.map((u) => [u.id, u.name]));

  return aperti
    .filter((g) => g.assignedToId !== null)
    .map((g) => ({
      userId: g.assignedToId!,
      name: displayUserName(nomi.get(g.assignedToId!)),
      open: g._count._all,
      overdue: ritardoPerId.get(g.assignedToId) ?? 0,
    }))
    .sort((a, b) => b.overdue - a.overdue || b.open - a.open);
}

/** Task pubblici aperti che non ha preso in carico nessuno. */
export async function unassignedTasks(limit = 6) {
  const where: Prisma.TaskWhereInput = {
    deletedAt: null,
    archivedAt: null,
    ownerId: null,
    assignedToId: null,
    status: { notIn: [...CLOSED_TASK_STATUSES] },
  };

  const [rows, total] = await Promise.all([
    prisma.task.findMany({
      where,
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: limit,
      select: TASK_OVERVIEW_SELECT,
    }),
    prisma.task.count({ where }),
  ]);
  return { items: rows.map(mapTaskOverview), total };
}
