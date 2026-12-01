import { deadlineOf, type Deadline } from "@/lib/deadline";
import { isTaskClosed, isTaskOverdue } from "@/lib/task-status";

/**
 * Logica pura della pagina progetto: numeri dei KPI, scadenza del progetto,
 * gruppi e filtri della card Task. Niente React e niente DB, così si prova da
 * sola e server e client calcolano la stessa cosa.
 */

type Counts = Partial<Record<string, number>>;

const sum = (byStatus: Counts, pick: (status: string) => boolean) =>
  Object.entries(byStatus).reduce((s, [status, n]) => (pick(status) ? s + (n ?? 0) : s), 0);

/** Task fatti sul totale; annullati e cestino non sono lavoro da fare. */
export function taskProgress(byStatus: Counts): {
  done: number;
  total: number;
  percent: number | null;
} {
  const total = sum(byStatus, (s) => s !== "cancelled" && s !== "archived");
  const done = byStatus.done ?? 0;
  return { done, total, percent: total > 0 ? Math.round((done / total) * 100) : null };
}

/** Task ancora da chiudere: stessa definizione di «aperto» del resto dell'app. */
export function openTaskCount(byStatus: Counts): number {
  return sum(byStatus, (s) => !isTaskClosed(s));
}

/** Ore registrate rispetto alla stima; senza stima non c'è percentuale. */
export function hoursUsage(
  actual: number,
  estimated: number | null,
): { percent: number | null; overBy: number } {
  if (!estimated) return { percent: null, overBy: 0 };
  return {
    percent: Math.round((actual / estimated) * 100),
    overBy: Math.max(0, actual - estimated),
  };
}

/** Ore spese non ancora fatturate: mai negative (si può fatturare a forfait più del lavorato). */
export function hoursToBill(actual: number, billed: number): number {
  return Math.max(0, Math.round((actual - billed) * 100) / 100);
}

export type ProjectDeadline = Deadline;

/** Un progetto in questi stati è finito: la data di fine non è più un avviso. */
const CLOSED_PROJECT = new Set(["completed", "cancelled", "archived"]);

/**
 * Dove sta il progetto rispetto alla sua data di fine, a giorni di calendario
 * in fuso Roma (come le scadenze dei task).
 */
export function projectDeadline(
  endDate: Date | string | null,
  status: string,
  now: Date = new Date(),
): ProjectDeadline {
  return deadlineOf(endDate, CLOSED_PROJECT.has(status), now);
}

export type TaskFilter = "aperti" | "miei" | "scaduti" | "tutti";

/** Gruppi della card Task nell'ordine di urgenza operativa. */
const OPEN_GROUPS = ["in_progress", "review", "blocked", "todo"] as const;

const GROUPS_BY_FILTER: Record<TaskFilter, readonly string[]> = {
  aperti: [...OPEN_GROUPS, "done"],
  miei: OPEN_GROUPS,
  scaduti: OPEN_GROUPS,
  tutti: [...OPEN_GROUPS, "done", "cancelled"],
};

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

interface GroupableTask {
  status: string;
  priority: string;
  dueDate: Date | string | null;
  assignedToId: string | null;
}

/** Prima gli scaduti, poi per scadenza (i senza scadenza in fondo), poi per priorità. */
function compareOpen(a: GroupableTask, b: GroupableTask, now: Date): number {
  const overdue = Number(isTaskOverdue(b, now)) - Number(isTaskOverdue(a, now));
  if (overdue !== 0) return overdue;
  const due = (t: GroupableTask) => (t.dueDate ? new Date(t.dueDate).getTime() : Infinity);
  const byDue = due(a) - due(b);
  if (byDue !== 0 && !Number.isNaN(byDue)) return byDue;
  return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
}

function matchesFilter(
  task: GroupableTask,
  filter: TaskFilter,
  ctx: { actorId: string; now: Date },
): boolean {
  if (filter === "miei") return !isTaskClosed(task.status) && task.assignedToId === ctx.actorId;
  if (filter === "scaduti") return isTaskOverdue(task, ctx.now);
  return true;
}

/**
 * Task divisi nei gruppi che il filtro mostra. I gruppi aperti sono ordinati
 * per urgenza; i conclusi restano nell'ordine ricevuto, che dal repository è
 * dal cambio di stato più recente.
 */
export function groupProjectTasks<T extends GroupableTask>(
  tasks: T[],
  filter: TaskFilter,
  ctx: { actorId: string; now: Date },
): { status: string; tasks: T[] }[] {
  return GROUPS_BY_FILTER[filter].map((status) => {
    const inGroup = tasks.filter((t) => t.status === status && matchesFilter(t, filter, ctx));
    if (!isTaskClosed(status)) inGroup.sort((a, b) => compareOpen(a, b, ctx.now));
    return { status, tasks: inGroup };
  });
}

/**
 * Totali delle fatture del progetto per il KPI e la card Economico: il
 * fatturato esclude bozze (non ancora emesse) e annullate; l'incassato conta
 * i pagamenti delle fatture valide; il da incassare è il residuo di quelle
 * emesse e non ancora saldate.
 */
export function invoiceTotals(
  invoices: { status: string; totalAmount: number; paidAmount: number }[],
): { invoiced: number; collected: number; outstanding: number } {
  let invoiced = 0;
  let collected = 0;
  let outstanding = 0;
  for (const inv of invoices) {
    if (inv.status === "draft" || inv.status === "cancelled") continue;
    invoiced += inv.totalAmount;
    collected += inv.paidAmount;
    if (inv.status !== "paid") outstanding += inv.totalAmount - inv.paidAmount;
  }
  return { invoiced, collected, outstanding };
}
