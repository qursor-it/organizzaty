import { TaskStatus, TaskType } from "@/generated/prisma/client";
import { appUrl } from "@/lib/app-url";
import { publishBoardChange } from "@/lib/collab/publish";
import { addDaysToKey, dayKeyInTz, mondayKeyOf, wallTimeToUtc } from "@/lib/datetime";
import { transaction } from "@/lib/db";
import { NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import { isReadOnlyContext } from "@/lib/organization-context";
import { extractMentionIds } from "@/lib/mentions";
import {
  assertCanAccessItem,
  canAccessItem,
  hasModuleAccess,
  requirePermission,
  type AuthUser,
} from "@/lib/permissions";
import { paginationSchema } from "@/lib/validation";
import * as projectRepo from "@/modules/projects/project.repository";
import * as workspaceRepo from "@/modules/workspaces/workspace.repository";
import { canCreateWorkspace } from "@/modules/workspaces/workspace.permissions";
import { createWorkspace } from "@/modules/workspaces/workspace.service";
import * as columnRepo from "@/modules/kanban-columns/kanban-column.repository";
import type { KanbanColumnData } from "@/modules/kanban-columns/kanban-column.types";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import { notifyUsers } from "@/modules/notifications/notification.service";
import * as settingsRepo from "@/modules/settings/settings.repository";
import { getSettings } from "@/modules/settings/settings.service";
import * as taskRepo from "./task.repository";
import {
  canAccessTask,
  canArchiveTasks,
  canAssignToOthers,
  canManageTasks,
  canReadTasks,
  toOwnableTask,
} from "./task.permissions";
import {
  addTimeEntrySchema,
  createPlannerTaskSchema,
  createSubtaskSchema,
  createTaskSchema,
  listProjectTasksQuerySchema,
  listTasksQuerySchema,
  movePlannerTaskSchema,
  plannerQuerySchema,
  reorderSubtasksSchema,
  reorderTasksSchema,
  restoreTaskSchema,
  updateSubtaskSchema,
  updateTaskSchema,
} from "./task.schema";
import type {
  ArchivedTask,
  BoardTask,
  PaginatedArchivedTasks,
  PaginatedProjectTasks,
  PaginatedTasks,
  PlannerWeek,
  ProjectTaskStats,
  SubtaskData,
  TaskData,
  TaskTimeEntryData,
} from "./task.types";

/** Ricalcola Project.actualHours = Σ task.actualHours dei task del progetto. */
async function recalcProjectHours(projectId: string | null | undefined) {
  if (!projectId) return;
  const total = await taskRepo.sumActualHours(projectId);
  await projectRepo.setActualHours(projectId, total);
}

/**
 * Risolve il cambio di colonna kanban per un update, sincronizzando status e
 * ordinamento. Ritorna i campi da fondere nel payload dell'update (vuoto se la
 * colonna non cambia). Casi: colonna esplicita (quick-edit/board), cambio status
 * da vista piatta (mappa alla colonna del workspace con quello status), cambio
 * workspace (rimappa alla colonna corrispondente o alla prima del nuovo workspace).
 */
async function resolveColumnSync(
  existing: TaskData,
  data: { columnId?: string | null; status?: TaskStatus; workspaceId?: string | null },
): Promise<{ columnId?: string | null; status?: TaskStatus; statusChangedAt?: Date; sortOrder?: number }> {
  const effWorkspaceId =
    data.workspaceId !== undefined ? data.workspaceId : existing.workspaceId;
  let target: KanbanColumnData | null | undefined;

  if (data.columnId !== undefined) {
    target = data.columnId ? await columnRepo.findById(data.columnId) : null;
    if (data.columnId && !target) throw new NotFoundError("Colonna non trovata");
    // Rimozione esplicita dalla board (workspace → nessuno): la colonna che il
    // quick-edit invia sempre è stantia e non deve far "seguire" il workspace
    // vecchio — si azzera insieme al workspace.
    if (target && data.workspaceId === null) {
      target = null;
    } else if (
      // Colonna stantia: se appartiene a un workspace diverso da quello richiesto
      // (quick-edit in cui è cambiato il workspace ma non la colonna), rimappa alla
      // colonna corrispondente del nuovo workspace invece di ignorare il cambio.
      target &&
      data.workspaceId !== undefined &&
      data.workspaceId !== null &&
      data.workspaceId !== target.workspaceId
    ) {
      target =
        (await columnRepo.findByStatus(data.workspaceId, target.status)) ??
        (await columnRepo.firstColumn(data.workspaceId));
    }
  } else if (data.status !== undefined && effWorkspaceId) {
    target = await columnRepo.findByStatus(effWorkspaceId, data.status);
  } else if (data.workspaceId !== undefined && data.workspaceId !== existing.workspaceId) {
    target = data.workspaceId
      ? ((await columnRepo.findByStatus(data.workspaceId, existing.status)) ??
        (await columnRepo.firstColumn(data.workspaceId)))
      : null;
  } else {
    return {};
  }

  const result: {
    columnId?: string | null;
    status?: TaskStatus;
    statusChangedAt?: Date;
    sortOrder?: number;
    workspaceId?: string | null;
  } = { columnId: target?.id ?? null };
  if (target) {
    result.status = target.status;
    // Con colonna esplicita, il workspace segue la colonna (coerenza board).
    if (data.columnId !== undefined) result.workspaceId = target.workspaceId;
  }
  if ((target?.id ?? null) !== existing.columnId) {
    result.statusChangedAt = new Date();
    if (target) result.sortOrder = (await taskRepo.maxSortOrder(target.id)) + 1;
  }
  return result;
}

async function ensureProjectClientConsistency(
  projectId: string | null | undefined,
  clientId: string | null | undefined,
) {
  if (!projectId || !clientId) return;
  const project = await projectRepo.findById(projectId);
  if (project && project.clientId !== clientId) {
    throw new ValidationError(
      "Il progetto selezionato non appartiene al cliente scelto",
    );
  }
}

function ensureAssignmentAllowed(
  actor: AuthUser,
  assignedToId: string | null | undefined,
) {
  if (assignedToId && assignedToId !== actor.id && !canAssignToOthers(actor)) {
    throw new PermissionDeniedError(
      "Solo owner/admin può assegnare task ad altri utenti",
    );
  }
}

/**
 * I task privati altrui non devono nemmeno risultare esistenti (404, non
 * 403) — a meno che l'actor non abbia "manage" sul modulo tasks, nel qual
 * caso vede/gestisce anche i task privati altrui (vedi canAccessItem).
 */
function assertCanAccessTask(
  actor: AuthUser,
  task: { ownerId: string | null; assignedToId?: string | null },
) {
  assertCanAccessItem(actor, "tasks", toOwnableTask(task), {
    notFoundMessage: "Task non trovato",
  });
}

/**
 * Calcola il nuovo `ownerId` per una conversione privato↔pubblico.
 * - rendere privato: solo se il task non è assegnato ad altri (o chi ha
 *   "manage" sul modulo); diventa privato di chi effettua la conversione.
 * - rendere pubblico: consentito (il chiamante è già il proprietario, garantito
 *   da assertCanAccessTask, oppure ha "manage").
 */
function resolveVisibilityChange(
  actor: AuthUser,
  existing: { ownerId: string | null; assignedToId: string | null },
  makePrivate: boolean,
): string | null {
  if (!makePrivate) return null;
  const assignedToOther =
    existing.assignedToId !== null && existing.assignedToId !== actor.id;
  if (assignedToOther && !hasModuleAccess(actor, "tasks", "manage")) {
    throw new PermissionDeniedError(
      "Non puoi rendere privato un task assegnato a un altro utente",
    );
  }
  return actor.id;
}

export async function listTasks(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedTasks> {
  requirePermission(canReadTasks(actor));
  return taskRepo.list(listTasksQuerySchema.parse(query ?? {}), actor.id);
}

/**
 * Numeri dei task di un progetto per la pagina progetto (KPI e gruppi): gli
 * stessi task che l'attore vedrebbe nella lista, contati sul DB e non sulla
 * pagina caricata, più la board di team del progetto.
 */
export async function getProjectTaskStats(
  actor: AuthUser,
  projectId: string,
): Promise<ProjectTaskStats> {
  requirePermission(canReadTasks(actor));
  // In ritardo dal giorno dopo la scadenza, in fuso Roma: stessa regola di
  // isTaskOverdue, così il KPI e la pastiglia sulla riga dicono la stessa cosa.
  const startOfToday = wallTimeToUtc(`${dayKeyInTz(new Date())}T00:00`);
  const [counts, teamWorkspaces] = await Promise.all([
    taskRepo.projectTaskStats(projectId, actor.id, startOfToday),
    workspaceRepo.list(false),
  ]);
  return {
    byStatus: counts.byStatus,
    overdue: counts.overdue,
    mainWorkspaceId: pickMainWorkspace(counts.byWorkspace, teamWorkspaces),
  };
}

/**
 * Board di team con più task del progetto; a parità vince quella che viene
 * prima nell'ordine delle board. Senza task su una board di team, la prima
 * board di team. I workspace privati (o eliminati) non sono in `teamWorkspaces`
 * e quindi non vincono mai.
 */
function pickMainWorkspace(
  byWorkspace: { workspaceId: string; count: number }[],
  teamWorkspaces: { id: string }[],
): string | null {
  const counts = new Map(byWorkspace.map((w) => [w.workspaceId, w.count]));
  let best: { id: string; count: number } | null = null;
  for (const ws of teamWorkspaces) {
    const count = counts.get(ws.id) ?? 0;
    if (!best || count > best.count) best = { id: ws.id, count };
  }
  return best?.id ?? null;
}

/** Task di un progetto per la card Task: gli aperti tutti, i conclusi a blocchi. */
export async function listProjectTasks(
  actor: AuthUser,
  projectId: string,
  query: unknown,
): Promise<PaginatedProjectTasks> {
  requirePermission(canReadTasks(actor));
  return taskRepo.listForProject(
    projectId,
    actor.id,
    listProjectTasksQuerySchema.parse(query),
  );
}

/**
 * Archivia in blocco i task completati da più giorni di quanto configurato in
 * `AppSettings.taskAutoArchiveDays` (0 = disattivato). Nessun cron: viene
 * eseguita lazy ad ogni lettura della board/archivio, così l'effetto è
 * "automatico dopo N giorni" senza bisogno di un job schedulato.
 */
async function sweepAutoArchive(): Promise<void> {
  // Il supporto legge soltanto: uno sweep che scrive romperebbe la lettura della board.
  if (await isReadOnlyContext()) return;
  const { taskAutoArchiveDays } = await getSettings();
  if (taskAutoArchiveDays <= 0) return;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - taskAutoArchiveDays);
  await taskRepo.archiveStaleDone(cutoff);
}

/** Sequenza di Fibonacci per il backoff dei promemoria "task fermo" (step 0 → 1x
 * la soglia, step 1 → 1x, step 2 → 2x, step 3 → 3x, poi 5x, 8x...). Lunghezza
 * capata: oltre il ventesimo promemoria l'intervallo resta quello massimo
 * invece di crescere all'infinito. */
const STALE_REMINDER_FIBONACCI = [
  1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377, 610, 987, 1597, 2584, 4181, 6765,
];
/** Quanti candidati leggere per sweep: tetto sulla query, non sugli invii effettivi. */
const STALE_CANDIDATE_FETCH_LIMIT = 200;
/** Tetto agli invii per singola esecuzione dello sweep (vedi commento su sweepStaleTaskReminders). */
const MAX_STALE_REMINDERS_PER_SWEEP = 20;

function staleReminderMultiplier(step: number): number {
  return STALE_REMINDER_FIBONACCI[Math.min(step, STALE_REMINDER_FIBONACCI.length - 1)];
}

/** Promemoria Discord/in-app per i task fermi in uno stato aperto da troppo
 * tempo, backoff Fibonacci per-task. Lazy sweep (stesso pattern di
 * sweepAutoArchive): nessun cron, gira opportunisticamente a ogni lettura
 * board/archivio. Tetto per-sweep perché gira sul path caldo di lettura
 * board, potenzialmente invocato da più utenti in parallelo.
 */
async function sweepStaleTaskReminders(): Promise<void> {
  // Come sweepAutoArchive: in sola lettura niente promemoria ne' scritture.
  if (await isReadOnlyContext()) return;
  const { taskStaleReminderDays } = await getSettings();
  if (taskStaleReminderDays <= 0) return;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - taskStaleReminderDays);
  const candidates = await taskRepo.findStaleReminderCandidates(cutoff, STALE_CANDIDATE_FETCH_LIMIT);
  const now = new Date();
  const due = candidates
    .filter((t) => {
      const base = t.staleReminderStep === 0 ? t.statusChangedAt : t.staleReminderSentAt!;
      const dueAt = new Date(base);
      dueAt.setDate(dueAt.getDate() + staleReminderMultiplier(t.staleReminderStep) * taskStaleReminderDays);
      return dueAt <= now;
    })
    .slice(0, MAX_STALE_REMINDERS_PER_SWEEP);
  if (due.length === 0) return;

  await Promise.all(
    due.map((t) =>
      notifyUsers({
        type: "task_stale",
        taskId: t.id,
        taskTitle: t.title,
        taskCode: t.code,
        taskUrl: taskDetailUrl(t),
        assignedToUserId: t.assignedToId,
      }),
    ),
  );
  await taskRepo.bumpStaleReminders(
    due.map((t) => t.id),
    now,
  );
}

/**
 * Un workspace privato è visibile solo al suo creatore (o a chi ha "manage"
 * sui workspace). Senza questo controllo la board di team esporrebbe i task
 * pubblici contenuti nel workspace privato di un altro utente a chiunque ne
 * indovini l'id — stessa regola già applicata dal relay SSE della board
 * (src/app/api/v1/board/events/route.ts). NotFound per non rivelarne l'esistenza.
 * Controllo puro su un workspace già caricato: così il fetch del workspace può
 * girare in parallelo alla board invece di precederla (vedi listBoardTasks).
 */
function ensureWorkspaceAccessible(
  actor: AuthUser,
  ws: { isPrivate: boolean; createdById: string } | null,
): void {
  if (
    !ws ||
    (ws.isPrivate &&
      ws.createdById !== actor.id &&
      !hasModuleAccess(actor, "workspaces", "manage"))
  ) {
    throw new NotFoundError("Workspace non trovato");
  }
}

/** Board di team: solo task pubblici del workspace specificato (arricchiti coi nomi). */
export async function listBoardTasks(
  actor: AuthUser,
  workspaceId: string,
): Promise<BoardTask[]> {
  requirePermission(canReadTasks(actor));
  // Gate privacy prima di leggere qualunque task (niente query board su un
  // workspace non accessibile). Poi housekeeping e board in parallelo: prima
  // erano tre round-trip in fila nel cammino critico del "cambio workspace".
  ensureWorkspaceAccessible(actor, await workspaceRepo.findById(workspaceId));
  const [, , board] = await Promise.all([
    sweepAutoArchive(),
    sweepStaleTaskReminders(),
    taskRepo.listBoard(workspaceId),
  ]);
  return board;
}

/** Board personale: propri task privati + task pubblici assegnati, nel workspace specificato. */
export async function listPersonalBoardTasks(
  actor: AuthUser,
  workspaceId: string,
): Promise<BoardTask[]> {
  requirePermission(canReadTasks(actor));
  ensureWorkspaceAccessible(actor, await workspaceRepo.findById(workspaceId));
  const [, , board] = await Promise.all([
    sweepAutoArchive(),
    sweepStaleTaskReminders(),
    taskRepo.listPersonalBoard(actor.id, workspaceId),
  ]);
  return board;
}

/** Finestra UTC [00:00 Rome, 00:00 Rome del giorno dopo) di una chiave-giorno. */
function plannerDayWindow(dayKey: string): { from: Date; to: Date } {
  return {
    from: wallTimeToUtc(`${dayKey}T00:00`),
    to: wallTimeToUtc(`${addDaysToKey(dayKey, 1)}T00:00`),
  };
}

/**
 * Vista mobile planner: i task "miei" (privati propri + pubblici assegnati a me)
 * di tutti i workspace, nella settimana richiesta più quelli senza scadenza.
 */
export async function listPlannerTasks(
  actor: AuthUser,
  query: unknown,
): Promise<PlannerWeek> {
  requirePermission(canReadTasks(actor));
  const { week } = plannerQuerySchema.parse(query ?? {});
  const weekStart = mondayKeyOf(week ?? dayKeyInTz(new Date()));
  const from = wallTimeToUtc(`${weekStart}T00:00`);
  const to = wallTimeToUtc(`${addDaysToKey(weekStart, 7)}T00:00`);
  const [, , tasks] = await Promise.all([
    sweepAutoArchive(),
    sweepStaleTaskReminders(),
    taskRepo.listPlanner(actor.id, from, to),
  ]);
  return { weekStart, tasks };
}

/**
 * Primo workspace privato dell'utente; se non ne esiste uno e l'utente può
 * crearne, lo crea ("Personale", con le colonne di default). Null se l'utente
 * non ha il permesso: il task privato resta senza board ("fluttuante").
 */
export async function ensurePersonalWorkspaceId(actor: AuthUser): Promise<string | null> {
  const own = await workspaceRepo.list(true, actor.id);
  if (own.length > 0) return own[0].id;
  if (!canCreateWorkspace(actor)) return null;
  const ws = await createWorkspace(actor, { name: "Personale", isPrivate: true });
  return ws.id;
}

/**
 * Creazione rapida dal composer del planner. Privato ⇒ workspace personale
 * (auto-creato se serve). Pubblico ⇒ primo workspace pubblico e auto-assegnato
 * all'attore, altrimenti sparirebbe dalla vista "solo miei". Il task entra in
 * coda al suo giorno (plannerOrder = max+1); colonna "todo", codice, notifiche
 * e transazione arrivano da createTask.
 */
export async function createPlannerTask(
  actor: AuthUser,
  input: unknown,
): Promise<TaskData> {
  requirePermission(canManageTasks(actor));
  const data = createPlannerTaskSchema.parse(input);
  const workspaceId = data.isPrivate
    ? await ensurePersonalWorkspaceId(actor)
    : ((await workspaceRepo.list(false))[0]?.id ?? null);
  const window = data.dueDay ? plannerDayWindow(data.dueDay) : null;
  const plannerOrder =
    (await taskRepo.maxPlannerOrderForDay(
      actor.id,
      window?.from ?? null,
      window?.to ?? null,
    )) + 1;
  return createTask(actor, {
    title: data.title,
    isPrivate: data.isPrivate,
    assignedToId: data.isPrivate ? undefined : actor.id,
    workspaceId: workspaceId ?? undefined,
    dueDate: data.dueDay ?? undefined,
    plannerOrder,
  });
}

/**
 * Drop del drag planner: riordino dentro il giorno e/o spostamento su un altro
 * giorno ("Senza data" incluso). `orderedIds` è l'ordine finale della sezione di
 * destinazione: plannerOrder = indice per tutti, dueDate solo sul task spostato.
 */
export async function movePlannerTask(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canManageTasks(actor));
  const { taskId, dueDay, orderedIds } = movePlannerTaskSchema.parse(input);

  const rows = await taskRepo.boardTasksByIds(orderedIds);
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const id of orderedIds) {
    const row = byId.get(id);
    if (!row || row.deletedAt) {
      throw new ValidationError("Uno o più task non esistono più");
    }
    if (!canAccessItem(actor, "tasks", toOwnableTask(row), "write")) {
      throw new PermissionDeniedError("Non puoi riordinare uno di questi task");
    }
  }

  // Stessa convenzione degli <input type="date">: giorno = mezzanotte UTC.
  const dueDate = dueDay ? new Date(`${dueDay}T00:00:00.000Z`) : null;
  await taskRepo.updatePlannerPositions(orderedIds, { id: taskId, dueDate }, actor.id);
  // La scadenza è visibile sulle card kanban: notifica chi sta guardando la board.
  void publishBoardChange(byId.get(taskId)!.workspaceId);
}

/** Archivio di team: task pubblici archiviati (manualmente o automaticamente) del workspace. */
export async function listArchivedTasks(
  actor: AuthUser,
  workspaceId: string,
): Promise<ArchivedTask[]> {
  requirePermission(canReadTasks(actor));
  const [, , rows] = await Promise.all([
    sweepAutoArchive(),
    sweepStaleTaskReminders(),
    taskRepo.listArchived(workspaceId),
  ]);
  return rows;
}

/** Archivio personale: propri task privati + pubblici assegnati, archiviati, nel workspace. */
export async function listPersonalArchivedTasks(
  actor: AuthUser,
  workspaceId: string,
): Promise<ArchivedTask[]> {
  requirePermission(canReadTasks(actor));
  const [, , rows] = await Promise.all([
    sweepAutoArchive(),
    sweepStaleTaskReminders(),
    taskRepo.listPersonalArchived(actor.id, workspaceId),
  ]);
  return rows;
}

/** Archivio generale: task pubblici archiviati di ogni workspace + i propri privati archiviati (paginato). */
export async function listAllArchivedTasks(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedArchivedTasks> {
  requirePermission(canReadTasks(actor));
  const { page, pageSize } = paginationSchema.parse(query ?? {});
  const [, , result] = await Promise.all([
    sweepAutoArchive(),
    sweepStaleTaskReminders(),
    taskRepo.listArchivedAll(actor.id, page, pageSize),
  ]);
  return result;
}

/** Codice univoco: lettere+cifre maiuscole, trattino, numero (es. "HUB-12"). */
const CODE_PATTERN = /^[A-Z][A-Z0-9]*-\d+$/;

/** URL assoluto alla pagina di dettaglio (usa il codice se disponibile, per notifiche esterne). */
function taskDetailUrl(task: { id: string; code: string | null }): string {
  return appUrl(`/dashboard/task/${task.code ?? task.id}`);
}

export async function getTask(actor: AuthUser, id: string): Promise<TaskData> {
  requirePermission(canReadTasks(actor));
  // Accetta sia l'id cuid sia il codice univoco (es. "HUB-12").
  const task = CODE_PATTERN.test(id)
    ? await taskRepo.findByCode(id)
    : (await taskRepo.findById(id)) ?? await taskRepo.findByCode(id.toUpperCase());
  if (!task) throw new NotFoundError("Task non trovato");
  assertCanAccessTask(actor, task);
  return task;
}

/**
 * Riepilogo dei task collegati da altre entità (vista Attività): solo quelli
 * che l'attore può leggere; cancellati e archiviati compresi, segnati `gone`.
 */
export async function linkedTaskSummaries(
  actor: AuthUser,
  ids: string[],
): Promise<Map<string, { id: string; code: string; title: string; status: TaskStatus; gone: boolean }>> {
  if (!canReadTasks(actor)) return new Map();
  const rows = await taskRepo.summariesByIds(ids);
  return new Map(
    rows
      .filter((t) => canAccessTask(actor, t))
      .map((t) => [
        t.id,
        { id: t.id, code: t.code, title: t.title, status: t.status, gone: !!(t.deletedAt || t.archivedAt) },
      ]),
  );
}

/**
 * Lookup per ID esterno (import idempotenti). A differenza di getTask ritorna
 * null se non esiste: per un import "non trovato" e' un esito normale (create),
 * non un errore. Include anche task cancellati/archiviati (vedi repository).
 */
export async function getTaskByExternalId(
  actor: AuthUser,
  externalId: string,
): Promise<TaskData | null> {
  requirePermission(canReadTasks(actor));
  const task = await taskRepo.findByExternalId(externalId);
  if (!task) return null;
  assertCanAccessTask(actor, task);
  return task;
}

/**
 * Task con externalId che inizia per `prefix` (es. "claude:docs/x.md#"):
 * base del diff e degli orfani del doc-import. I task privati non accessibili
 * vengono filtrati, non segnalati (stessa dottrina 404-non-403).
 */
export async function listTasksByExternalIdPrefix(
  actor: AuthUser,
  prefix: string,
): Promise<TaskData[]> {
  requirePermission(canReadTasks(actor));
  const rows = await taskRepo.listByExternalIdPrefix(prefix);
  return rows.filter((t) => canAccessItem(actor, "tasks", toOwnableTask(t)));
}

/**
 * Opzioni per le scritture in batch (doc-import): `skipBoardPublish` salta il
 * bump SSE per-mutazione — il chiamante pubblica UNA volta a fine batch,
 * invece di N refresh (e N fetch con timeout verso il sidecar) per N task.
 */
export interface TaskWriteOptions {
  skipBoardPublish?: boolean;
}

const TITLE_TYPE_TAG = /^\[(bug|feat|feature)\]\s*/i;

/**
 * Tag [BUG]/[FEAT]/[FEATURE] a inizio titolo (case-insensitive) → tipo task
 * dedotto, tag sempre rimosso dal titolo. Solo in creazione (vedi createTask):
 * un titolo modificato in seguito non deve ri-innescare il parsing, per
 * questo non è un `.transform()` sullo schema, che sarebbe ereditato anche da
 * updateTaskSchema.
 */
function parseTypeTag(title: string): { title: string; type: TaskType | null } {
  const m = title.match(TITLE_TYPE_TAG);
  if (!m) return { title, type: null };
  const tag = m[1].toLowerCase();
  return {
    title: title.slice(m[0].length).trim(),
    type: tag === "bug" ? TaskType.bug : TaskType.feature,
  };
}

/**
 * Fotografia di un task per l'audit: tutto tranne la descrizione.
 *
 * Il corpo è lungo, è HTML, ed è il campo collaborativo — duplicarlo a ogni
 * modifica farebbe dell'audit una seconda copia dei contenuti invece di un
 * registro di chi ha fatto cosa. Chi vuole il testo apre il task; qui restano
 * identità e campi.
 */
function auditTask(task: TaskData) {
  // Elenco esplicito, non "tutto tranne la descrizione": un campo aggiunto
  // domani a TaskData non deve entrare nell'audit per distrazione — lo legge
  // chi ha `audit:read`. Stessa dottrina di auditNote.
  return {
    id: task.id,
    code: task.code,
    externalId: task.externalId,
    title: task.title,
    status: task.status,
    priority: task.priority,
    startDate: task.startDate,
    dueDate: task.dueDate,
    estimatedHours: task.estimatedHours,
    actualHours: task.actualHours,
    assignedToId: task.assignedToId,
    ownerId: task.ownerId,
    clientId: task.clientId,
    projectId: task.projectId,
    workspaceId: task.workspaceId,
    columnId: task.columnId,
    archivedAt: task.archivedAt,
    deletedAt: task.deletedAt,
  };
}

export async function createTask(
  actor: AuthUser,
  input: unknown,
  opts: TaskWriteOptions = {},
): Promise<TaskData> {
  requirePermission(canManageTasks(actor));
  const { isPrivate, ...data } = createTaskSchema.parse(input);
  // Il tag va sempre tolto dal titolo, anche quando un `type` esplicito è già
  // stato scelto (altrimenti resterebbe un tag che contraddice il campo); il
  // tipo dedotto dal tag riempie solo un `type` non scelto esplicitamente;
  // senza né l'uno né l'altro il task nasce `task` (TASK-100). Qui e non solo
  // nel default del DB: il `null` esplicito lo scavalcherebbe.
  const tagged = parseTypeTag(data.title);
  data.title = tagged.title;
  if (data.type === null || data.type === undefined) data.type = tagged.type ?? TaskType.task;
  if (!data.title) throw new ValidationError("Titolo richiesto");
  ensureAssignmentAllowed(actor, data.assignedToId);
  await ensureProjectClientConsistency(data.projectId, data.clientId);

  // Colonna kanban di destinazione: esplicita (board quick-add) oppure derivata
  // dallo status nel workspace indicato. La colonna sincronizza status/workspace.
  let columnId: string | null = null;
  let status = data.status;
  let workspaceId = data.workspaceId ?? null;
  if (data.columnId) {
    const col = await columnRepo.findById(data.columnId);
    if (!col) throw new NotFoundError("Colonna non trovata");
    columnId = col.id;
    workspaceId = col.workspaceId;
    status = col.status;
  } else if (workspaceId) {
    const col = await columnRepo.findByStatus(workspaceId, data.status);
    if (col) {
      columnId = col.id;
      status = col.status;
    }
  }

  // Contatore (del workspace o dell'azienda) + create in un'unica transazione:
  // un crash a metà lascerebbe il contatore incrementato senza task.
  const task = await transaction(async (tx) => {
    // In fondo alla colonna (max+1).
    const sortOrder = columnId ? (await taskRepo.maxSortOrder(columnId, tx)) + 1 : 0;
    // "HUB-12" se il workspace ha un prefisso, altrimenti "TASK-n" dal
    // contatore dell'azienda: nessun task resta senza codice.
    const ws = workspaceId ? await workspaceRepo.incrementTaskCount(workspaceId, tx) : null;
    const code = ws?.key ? `${ws.key}-${ws.taskCount}` : `TASK-${await settingsRepo.reserveTaskCodeSequence(tx)}`;
    return taskRepo.create(
      { ...data, workspaceId, status, columnId, sortOrder, code, ownerId: isPrivate ? actor.id : null },
      actor.id,
      tx,
    );
  });

  // ponytail: ricalcolo ore/notifiche best-effort fuori dalla tx — l'integrità riguarda solo i dati economici
  await recalcProjectHours(task.projectId);
  // Notifica solo per task pubblici (kanban di team) creati già assegnati, e solo se non auto-assegnati.
  if (
    task.ownerId === null &&
    task.assignedToId &&
    task.assignedToId !== actor.id
  ) {
    await notifyUsers(
      {
        type: "task_assigned",
        taskId: task.id,
        taskTitle: task.title,
        taskCode: task.code,
        taskUrl: taskDetailUrl(task),
        assignedToUserId: task.assignedToId,
        assignedByUserId: actor.id,
      },
      { actorId: actor.id },
    );
  }

  // @mention nella descrizione: best-effort, non deve mai far fallire il task
  // già creato (stessa dottrina della notifica task_assigned qui sopra). Cut
  // V1 (vedi piano Fase 3): i create-dialog di lead/quote/invoice/
  // communication non fanno ancora questo parsing — coperti in edit dalla
  // Fase 4 (mention nei campi collaborativi, via sidecar).
  try {
    const mentioned = extractMentionIds(task.description);
    if (mentioned.length > 0) {
      await notifyUsers(
        {
          type: "mention",
          entityType: "task",
          entityId: task.id,
          entityLabel: task.title,
          url: taskDetailUrl(task),
          mentionedUserIds: mentioned,
          actorUserId: actor.id,
        },
        { actorId: actor.id },
      );
    }
  } catch (error) {
    console.error("[tasks] notifica mention fallita:", error);
  }

  await writeAuditLog({
    ...auditActor(actor),
    action: "task.created",
    entityType: "Task",
    entityId: task.id,
    after: auditTask(task),
  });

  if (!opts.skipBoardPublish) void publishBoardChange(task.workspaceId);
  return task;
}


/**
 * Riordina/sposta task nella board (drag). `orderedIds` è l'ordine finale della
 * colonna di destinazione: imposta sortOrder=indice; per i task che cambiano
 * colonna aggiorna anche columnId, status (dalla colonna) e statusChangedAt, e
 * registra l'evento di completamento se entrano in una colonna "done".
 */
export async function reorderBoardTasks(actor: AuthUser, input: unknown): Promise<void> {
  requirePermission(canManageTasks(actor));
  const { columnId, orderedIds } = reorderTasksSchema.parse(input);
  const column = await columnRepo.findById(columnId);
  if (!column) throw new NotFoundError("Colonna non trovata");

  const rows = await taskRepo.boardTasksByIds(orderedIds);
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const id of orderedIds) {
    const row = byId.get(id);
    if (!row || row.deletedAt) throw new ValidationError("Uno o più task non esistono più");
    if (!canAccessItem(actor, "tasks", toOwnableTask(row), "write")) {
      throw new PermissionDeniedError("Non puoi riordinare uno di questi task");
    }
  }

  const now = new Date();
  const updates = orderedIds.map((id, index) => {
    const row = byId.get(id)!;
    const changingColumn = row.columnId !== column.id;
    return {
      id,
      sortOrder: index,
      columnId: column.id,
      ...(changingColumn ? { status: column.status, statusChangedAt: now } : {}),
    };
  });
  await taskRepo.applyReorder(updates);

  // Evento timeline di completamento per i task appena entrati in una colonna "done".
  if (column.status === "done") {
    for (const id of orderedIds) {
      const row = byId.get(id)!;
      if (row.columnId !== column.id && row.status !== "done" && row.clientId) {
        await recordTimelineEvent({
          entityType: "Task",
          entityId: row.id,
          clientId: row.clientId,
          projectId: row.projectId,
          type: "task_completed",
          title: `Task completato: ${row.title}`,
          createdById: actor.id,
        });
      }
    }
  }
  void publishBoardChange(column.workspaceId);
}

export async function updateTask(
  actor: AuthUser,
  id: string,
  input: unknown,
  opts: TaskWriteOptions = {},
): Promise<TaskData> {
  requirePermission(canManageTasks(actor));
  const existing = await taskRepo.findById(id);
  if (!existing) throw new NotFoundError("Task non trovato");
  assertCanAccessTask(actor, existing);
  const { isPrivate, expectedUpdatedAt, ...data } = updateTaskSchema.parse(input);
  if (data.assignedToId !== undefined) {
    ensureAssignmentAllowed(actor, data.assignedToId);
  }
  if (data.projectId !== undefined || data.clientId !== undefined) {
    const effProjectId =
      data.projectId !== undefined ? data.projectId : existing.projectId;
    const effClientId =
      data.clientId !== undefined ? data.clientId : existing.clientId;
    await ensureProjectClientConsistency(effProjectId, effClientId);
  }
  const payload: typeof data & {
    ownerId?: string | null;
    statusChangedAt?: Date;
    columnId?: string | null;
    sortOrder?: number;
  } = { ...data };
  // Sincronizza la colonna kanban (e con essa status/ordinamento/anzianità) al
  // variare di colonna esplicita, status o workspace. Vedi resolveColumnSync.
  const columnSync = await resolveColumnSync(existing, data);
  Object.assign(payload, columnSync);
  // Fallback anzianità: se lo status cambia ma il task non è su una board
  // (nessun cambio colonna), azzera comunque statusChangedAt.
  if (!columnSync.statusChangedAt && data.status && data.status !== existing.status) {
    payload.statusChangedAt = new Date();
  }
  // Conversione privato↔pubblico (solo se isPrivate è esplicitamente presente).
  if (isPrivate !== undefined) {
    payload.ownerId = resolveVisibilityChange(actor, existing, isPrivate);
  }
  // Il codice non cambia mai, nemmeno cambiando workspace: è un'ancora stabile.
  const updated = await taskRepo.update(id, payload, actor.id, expectedUpdatedAt);
  // Ricalcola il progetto vecchio e quello nuovo (se cambiato).
  await recalcProjectHours(existing.projectId);
  if (updated.projectId !== existing.projectId) {
    await recalcProjectHours(updated.projectId);
  }
  if (existing.status !== "done" && updated.status === "done" && updated.clientId) {
    await recordTimelineEvent({
      entityType: "Task",
      entityId: updated.id,
      clientId: updated.clientId,
      projectId: updated.projectId,
      type: "task_completed",
      title: `Task completato: ${updated.title}`,
      createdById: actor.id,
    });
  }
  // Notifica solo per task pubblici (kanban di team): i privati sono personali, niente notifica per auto-assegnazione.
  if (
    updated.ownerId === null &&
    updated.assignedToId &&
    updated.assignedToId !== existing.assignedToId &&
    updated.assignedToId !== actor.id
  ) {
    await notifyUsers(
      {
        type: "task_assigned",
        taskId: updated.id,
        taskTitle: updated.title,
        taskCode: updated.code,
        taskUrl: taskDetailUrl(updated),
        assignedToUserId: updated.assignedToId,
        assignedByUserId: actor.id,
      },
      { actorId: actor.id },
    );
  }
  await writeAuditLog({
    ...auditActor(actor),
    action: "task.updated",
    entityType: "Task",
    entityId: id,
    before: auditTask(existing),
    after: auditTask(updated),
  });

  // Sync realtime: rinfresca la board sorgente e (se cambiata) la destinazione.
  if (!opts.skipBoardPublish) {
    void publishBoardChange(existing.workspaceId);
    if (updated.workspaceId !== existing.workspaceId) {
      void publishBoardChange(updated.workspaceId);
    }
  }
  return updated;
}

export async function archiveTask(
  actor: AuthUser,
  id: string,
): Promise<TaskData> {
  requirePermission(canArchiveTasks(actor), "Solo owner/admin");
  const existing = await taskRepo.findById(id);
  if (!existing) throw new NotFoundError("Task non trovato");
  assertCanAccessTask(actor, existing);
  const archived = await taskRepo.softDelete(id, actor.id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "task.deleted",
    entityType: "Task",
    entityId: id,
    before: auditTask(existing),
  });
  await recalcProjectHours(existing.projectId);
  void publishBoardChange(existing.workspaceId);
  return archived;
}

/** Archivia manualmente un task (esce dalla board, resta consultabile nell'archivio). */
export async function archiveTaskManually(
  actor: AuthUser,
  id: string,
): Promise<TaskData> {
  requirePermission(canArchiveTasks(actor), "Solo owner/admin");
  const existing = await taskRepo.findById(id);
  if (!existing) throw new NotFoundError("Task non trovato");
  assertCanAccessTask(actor, existing);
  const archived = await taskRepo.setArchived(id, new Date(), actor.id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "task.archived",
    entityType: "Task",
    entityId: id,
    before: auditTask(existing),
  });
  void publishBoardChange(existing.workspaceId);
  return archived;
}

/**
 * Ripristina un task appena eliminato (undo), riportandolo allo status che
 * aveva prima della cancellazione. Usata solo dal toast "Annulla" della board:
 * `id`/`status` sono già noti al chiamante (li aveva prima di eliminare).
 */
export async function restoreTask(
  actor: AuthUser,
  id: string,
  status: string,
): Promise<TaskData> {
  requirePermission(canArchiveTasks(actor), "Solo owner/admin");
  const data = restoreTaskSchema.parse({ id, status });
  const restored = await taskRepo.restoreFromDelete(data.id, data.status, actor.id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "task.restored",
    entityType: "Task",
    entityId: data.id,
    after: auditTask(restored),
  });
  void publishBoardChange(restored.workspaceId);
  return restored;
}

/** Riapre un task archiviato: torna visibile in board col suo stato attuale. */
export async function unarchiveTask(
  actor: AuthUser,
  id: string,
): Promise<TaskData> {
  requirePermission(canArchiveTasks(actor), "Solo owner/admin");
  const existing = await taskRepo.findById(id);
  if (!existing) throw new NotFoundError("Task non trovato");
  assertCanAccessTask(actor, existing);
  const restored = await taskRepo.setArchived(id, null, actor.id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "task.restored",
    entityType: "Task",
    entityId: id,
    after: auditTask(restored),
  });
  void publishBoardChange(existing.workspaceId);
  return restored;
}

// --- Tempo lavorato ---

async function recomputeTaskHours(
  taskId: string,
  projectId: string | null | undefined,
) {
  const minutes = await taskRepo.sumMinutes(taskId);
  await taskRepo.setActualHours(taskId, Math.round((minutes / 60) * 100) / 100);
  await recalcProjectHours(projectId);
}

export async function listTimeEntries(
  actor: AuthUser,
  taskId: string,
): Promise<TaskTimeEntryData[]> {
  requirePermission(canReadTasks(actor));
  const task = await taskRepo.findById(taskId);
  if (!task) throw new NotFoundError("Task non trovato");
  assertCanAccessTask(actor, task);
  return taskRepo.listTimeEntries(taskId);
}

export async function addTimeEntry(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canReadTasks(actor));
  const data = addTimeEntrySchema.parse(input);
  const task = await taskRepo.findById(data.taskId);
  if (!task) throw new NotFoundError("Task non trovato");
  assertCanAccessTask(actor, task);
  await taskRepo.createTimeEntry({
    taskId: data.taskId,
    userId: actor.id,
    minutes: data.minutes,
    note: data.note ?? null,
    workedAt: data.workedAt ?? new Date(),
  });
  await recomputeTaskHours(data.taskId, task.projectId);
}

export async function deleteTimeEntry(
  actor: AuthUser,
  id: string,
): Promise<void> {
  const entry = await taskRepo.findTimeEntryById(id);
  if (!entry) throw new NotFoundError("Voce di tempo non trovata");
  const entryTask = await taskRepo.findById(entry.taskId);
  if (entryTask) assertCanAccessTask(actor, entryTask);
  const isOwn = entry.userId !== null && entry.userId === actor.id;
  if (!isOwn && !canAssignToOthers(actor)) {
    throw new PermissionDeniedError("Non puoi eliminare questa voce");
  }
  await taskRepo.softDeleteTimeEntry(id);
  await recomputeTaskHours(entry.taskId, entryTask?.projectId ?? null);
}

// --- Subtask ---

/**
 * Guard condiviso: carica il task padre e applica la stessa regola di accesso
 * del task (privacy 404 sui privati altrui). I subtask ereditano i permessi
 * del padre — nessuna regola propria.
 */
async function requireAccessibleTask(
  actor: AuthUser,
  taskId: string,
): Promise<TaskData> {
  const task = await taskRepo.findById(taskId);
  if (!task) throw new NotFoundError("Task non trovato");
  assertCanAccessTask(actor, task);
  return task;
}

export async function listSubtasks(
  actor: AuthUser,
  taskId: string,
): Promise<SubtaskData[]> {
  requirePermission(canReadTasks(actor));
  await requireAccessibleTask(actor, taskId);
  return taskRepo.listSubtasks(taskId);
}

export async function createSubtask(
  actor: AuthUser,
  input: unknown,
): Promise<SubtaskData> {
  requirePermission(canManageTasks(actor));
  const data = createSubtaskSchema.parse(input);
  const task = await requireAccessibleTask(actor, data.taskId);
  const sortOrder = (await taskRepo.maxSubtaskSortOrder(data.taskId)) + 1;
  const subtask = await taskRepo.createSubtask(
    { taskId: data.taskId, title: data.title, sortOrder },
    actor.id,
  );
  void publishBoardChange(task.workspaceId); // badge n/m sulla card
  return subtask;
}

export async function updateSubtask(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<SubtaskData> {
  requirePermission(canManageTasks(actor));
  const existing = await taskRepo.findSubtaskById(id);
  if (!existing) throw new NotFoundError("Subtask non trovato");
  const task = await requireAccessibleTask(actor, existing.taskId);
  const data = updateSubtaskSchema.parse(input);
  const subtask = await taskRepo.updateSubtask(id, data, actor.id);
  void publishBoardChange(task.workspaceId);
  return subtask;
}

export async function deleteSubtask(
  actor: AuthUser,
  id: string,
): Promise<void> {
  requirePermission(canManageTasks(actor));
  const existing = await taskRepo.findSubtaskById(id);
  if (!existing) throw new NotFoundError("Subtask non trovato");
  const task = await requireAccessibleTask(actor, existing.taskId);
  await taskRepo.softDeleteSubtask(id, actor.id);
  void publishBoardChange(task.workspaceId);
}

export async function reorderSubtasks(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canManageTasks(actor));
  const data = reorderSubtasksSchema.parse(input);
  await requireAccessibleTask(actor, data.taskId);
  // Ogni id deve appartenere al task: impedisce di riordinare (o spostare
  // sortOrder di) subtask di altri task passando ids arbitrari.
  const current = await taskRepo.listSubtasks(data.taskId);
  const valid = new Set(current.map((s) => s.id));
  for (const id of data.orderedIds) {
    if (!valid.has(id)) {
      throw new ValidationError("Subtask non appartenente al task");
    }
  }
  await taskRepo.reorderSubtasks(data.orderedIds);
  // ponytail: niente publishBoardChange sul reorder, il badge non cambia
}
