import { z } from "zod";
import { addDaysToKey, dayKeyInTz, timeInRome, wallTimeToUtc } from "@/lib/datetime";
import { appUrl } from "@/lib/app-url";
import { notifyUsers } from "@/modules/notifications/notification.service";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { type AuthUser } from "@/lib/permissions";
import { listMyEvents, respondToEvent } from "@/modules/calendar/calendar.service";
import type { CalendarEventWithParticipants } from "@/modules/calendar/calendar.types";
import * as clientRepo from "@/modules/clients/client.repository";
import { canReadClients } from "@/modules/clients/client.permissions";
import { getClient } from "@/modules/clients/client.service";
import * as leadRepo from "@/modules/leads/lead.repository";
import { canReadLeads } from "@/modules/leads/lead.permissions";
import { getLead } from "@/modules/leads/lead.service";
import * as projectRepo from "@/modules/projects/project.repository";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { getProject } from "@/modules/projects/project.service";
import { createTask, getTask, linkedTaskSummaries } from "@/modules/tasks/task.service";
import { markdownToHtml } from "@/lib/collab/markdown";
import { canAccessActivity } from "./activity.permissions";
import { nextDueKey } from "./activity.recurrence";
import * as activityRepo from "./activity.repository";
import type { ActivityWrite } from "./activity.repository";
import {
  activityViewSchema,
  createActivitySchema,
  reorderActivitiesSchema,
  updateActivitySchema,
} from "./activity.schema";
import type {
  ActivityItem,
  ActivityPage,
  ActivityRecord,
  AgendaDay,
  AgendaEvent,
  CreateActivityInput,
} from "./activity.types";

const COMPLETED_LIMIT = 100;
const UPCOMING_DAYS = 7;

/** Inizio del giorno (mezzanotte Europe/Rome) come istante UTC. */
function dayStart(key: string): Date {
  return wallTimeToUtc(`${key}T00:00`);
}

/** Giorno + ora di parete Rome → `dueAt`/`allDay`. Senza giorno: Posta in arrivo. */
function toDue(dueDate: string | null | undefined, dueTime: string | null | undefined) {
  if (!dueDate) return { dueAt: null, allDay: true };
  return { dueAt: wallTimeToUtc(`${dueDate}T${dueTime ?? "00:00"}`), allDay: !dueTime };
}

/** Controlla che i collegamenti siano leggibili dall'attore; il task si risolve da codice o id. */
async function resolveLinks(
  actor: AuthUser,
  data: Partial<Pick<CreateActivityInput, "taskRef" | "clientId" | "leadId" | "projectId">>,
): Promise<ActivityWrite> {
  const out: ActivityWrite = {};
  if (data.taskRef !== undefined) out.taskId = data.taskRef ? (await getTask(actor, data.taskRef)).id : null;
  if (data.clientId !== undefined) out.clientId = data.clientId ? (await getClient(actor, data.clientId)).id : null;
  if (data.leadId !== undefined) out.leadId = data.leadId ? (await getLead(actor, data.leadId)).id : null;
  if (data.projectId !== undefined) out.projectId = data.projectId ? (await getProject(actor, data.projectId)).id : null;
  return out;
}

async function requireOwned(actor: AuthUser, id: string): Promise<ActivityRecord> {
  const activity = await activityRepo.findOwned(actor.id, id);
  if (!activity || !canAccessActivity(actor, activity)) throw new NotFoundError("Attività non trovata");
  return activity;
}

const unique = (ids: Array<string | null>) => [...new Set(ids.filter((v): v is string => !!v))];

/** Aggiunge giorno/ora Rome e i nomi dei collegamenti che l'attore può leggere. */
async function decorate(actor: AuthUser, rows: ActivityRecord[]): Promise<ActivityItem[]> {
  const [tasks, clients, leads, projects] = await Promise.all([
    linkedTaskSummaries(actor, unique(rows.map((r) => r.taskId))),
    canReadClients(actor) ? clientRepo.namesByIds(unique(rows.map((r) => r.clientId))) : new Map<string, string>(),
    canReadLeads(actor) ? leadRepo.namesByIds(unique(rows.map((r) => r.leadId))) : new Map<string, string>(),
    canReadProjects(actor) ? projectRepo.namesByIds(unique(rows.map((r) => r.projectId))) : new Map<string, string>(),
  ]);
  return rows.map((r) => ({
    ...r,
    dayKey: r.dueAt ? dayKeyInTz(r.dueAt) : null,
    time: r.dueAt && !r.allDay ? timeInRome(r.dueAt) : null,
    task: (r.taskId && tasks.get(r.taskId)) || null,
    clientName: (r.clientId && clients.get(r.clientId)) || null,
    leadName: (r.leadId && leads.get(r.leadId)) || null,
    projectName: (r.projectId && projects.get(r.projectId)) || null,
  }));
}

function toAgendaEvent(actor: AuthUser, e: CalendarEventWithParticipants): AgendaEvent {
  return {
    id: e.id,
    title: e.title,
    startAt: e.startAt,
    endAt: e.endAt,
    allDay: e.allDay,
    myStatus: e.participants.find((p) => p.userId === actor.id)?.status ?? null,
    participantCount: e.participants.length,
  };
}

/** Distribuisce attività ed eventi sui giorni; un evento compare in ogni giorno che copre. */
export function buildDays(keys: string[], activities: ActivityItem[], events: AgendaEvent[]): AgendaDay[] {
  return keys.map((key) => {
    const start = dayStart(key);
    const end = dayStart(addDaysToKey(key, 1));
    return {
      key,
      activities: activities.filter((a) => a.dayKey === key),
      events: events.filter((e) => e.startAt < end && e.endAt > start),
    };
  });
}

export async function getActivityPage(actor: AuthUser, rawView: unknown, now = new Date()): Promise<ActivityPage> {
  const view = activityViewSchema.parse(rawView);
  const todayKey = dayKeyInTz(now);
  const tomorrow = dayStart(addDaysToKey(todayKey, 1));
  const counts = activityRepo.countOpen(actor.id, tomorrow);
  const page: ActivityPage = { view, todayKey, overdue: [], days: [], items: [], counts: { today: 0, inbox: 0 } };

  if (view === "today" || view === "upcoming") {
    const span = view === "today" ? 1 : UPCOMING_DAYS;
    const keys = Array.from({ length: span }, (_, i) => addDaysToKey(todayKey, i));
    const from = dayStart(todayKey);
    const to = dayStart(addDaysToKey(todayKey, span));
    const [rows, events] = await Promise.all([
      activityRepo.listOpenDue(actor.id, view === "today" ? null : from, to),
      listMyEvents(actor, from, to),
    ]);
    const items = await decorate(actor, rows);
    page.overdue = items.filter((a) => a.dayKey! < todayKey);
    page.days = buildDays(keys, items, events.map((e) => toAgendaEvent(actor, e)));
  } else {
    const rows =
      view === "inbox" ? await activityRepo.listInbox(actor.id) : await activityRepo.listCompleted(actor.id, COMPLETED_LIMIT);
    page.items = await decorate(actor, rows);
  }

  const c = await counts;
  page.counts = { today: c.due, inbox: c.inbox };
  return page;
}

/** Contatore del menu: aperte con scadenza entro oggi (scadute comprese). */
export async function countDueActivities(actor: AuthUser, now = new Date()): Promise<number> {
  return (await activityRepo.countOpen(actor.id, dayStart(addDaysToKey(dayKeyInTz(now), 1)))).due;
}

/** Attività con data nell'intervallo, per il Calendario (solo le proprie). */
export async function listActivitiesInRange(actor: AuthUser, from: Date, to: Date): Promise<ActivityItem[]> {
  return decorate(actor, await activityRepo.listInRange(actor.id, from, to));
}

export async function getActivity(actor: AuthUser, id: string): Promise<ActivityItem> {
  const [item] = await decorate(actor, [await requireOwned(actor, id)]);
  return item;
}

/** Promemoria in ora di parete Rome → istante; cambiarlo lo rimette in coda d'invio. */
function toReminder(wall: string | null): Pick<ActivityWrite, "reminderAt" | "reminderSentAt"> {
  return { reminderAt: wall ? wallTimeToUtc(wall) : null, reminderSentAt: null };
}

/** Nuova scadenza: il promemoria si sposta dello stesso intervallo e torna da inviare. */
function shiftedReminder(a: ActivityRecord, dueAt: Date | null): Pick<ActivityWrite, "reminderAt" | "reminderSentAt"> {
  if (!a.reminderAt || !a.dueAt || !dueAt) return {};
  return { reminderAt: new Date(a.reminderAt.getTime() + dueAt.getTime() - a.dueAt.getTime()), reminderSentAt: null };
}

export async function createActivity(actor: AuthUser, input: unknown): Promise<ActivityItem> {
  const data = createActivitySchema.parse(input);
  const links = await resolveLinks(actor, data);
  const created = await activityRepo.create(actor.id, {
    title: data.title,
    notes: data.notes ?? null,
    priority: data.priority,
    recurrence: data.recurrence ?? null,
    ...toDue(data.dueDate, data.dueTime),
    ...(data.reminderAt ? toReminder(data.reminderAt) : {}),
    ...links,
  });
  return (await decorate(actor, [created]))[0];
}

/**
 * Completare un'attività ricorrente la chiude (resta nelle Completate) e crea
 * la successiva: stessa attività alla prossima data della serie, stesso
 * orario e stesso anticipo del promemoria.
 */
async function createNextOccurrence(ownerId: string, done: ActivityRecord, now: Date): Promise<void> {
  if (!done.recurrence || !done.dueAt) return;
  const nextKey = nextDueKey(done.recurrence, dayKeyInTz(done.dueAt), dayKeyInTz(now));
  const due = toDue(nextKey, done.allDay ? null : timeInRome(done.dueAt));
  await activityRepo.create(ownerId, {
    title: done.title,
    notes: done.notes,
    priority: done.priority,
    recurrence: done.recurrence,
    taskId: done.taskId,
    clientId: done.clientId,
    leadId: done.leadId,
    projectId: done.projectId,
    ...due,
    ...shiftedReminder(done, due.dueAt),
  });
}

export async function updateActivity(actor: AuthUser, id: string, input: unknown, now = new Date()): Promise<ActivityItem> {
  const existing = await requireOwned(actor, id);
  const data = updateActivitySchema.parse(input);
  const write: ActivityWrite = await resolveLinks(actor, data);
  if (data.title !== undefined) write.title = data.title;
  if (data.notes !== undefined) write.notes = data.notes;
  if (data.priority !== undefined) write.priority = data.priority;
  if (data.recurrence !== undefined) write.recurrence = data.recurrence;
  // Data e ora viaggiano insieme: se arriva una delle due, l'altra mancante vale null.
  if (data.dueDate !== undefined || data.dueTime !== undefined) {
    Object.assign(write, toDue(data.dueDate, data.dueTime));
    Object.assign(write, shiftedReminder(existing, write.dueAt ?? null));
  }
  if (data.reminderAt !== undefined) Object.assign(write, toReminder(data.reminderAt));
  const finalDueAt = write.dueAt !== undefined ? write.dueAt : existing.dueAt;
  const finalRecurrence = write.recurrence !== undefined ? write.recurrence : existing.recurrence;
  if (finalRecurrence && !finalDueAt) throw new ValidationError("Una ricorrenza richiede una data");
  const completing = data.completed === true && !existing.completedAt;
  if (data.completed !== undefined) write.completedAt = data.completed ? (existing.completedAt ?? now) : null;

  const updated = await activityRepo.update(actor.id, id, write);
  if (completing) await createNextOccurrence(actor.id, updated, now);
  return (await decorate(actor, [updated]))[0];
}

export async function deleteActivity(actor: AuthUser, id: string): Promise<void> {
  await requireOwned(actor, id);
  await activityRepo.softDelete(actor.id, id);
}

const moveSchema = z.object({
  dayKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  orderedIds: reorderActivitiesSchema.shape.ids,
});

/**
 * Trascinamento: sposta l'attività in un altro giorno (null = Posta in arrivo),
 * mantenendo l'orario, e riscrive l'ordine della lista d'arrivo.
 */
export async function moveActivity(actor: AuthUser, id: string, input: unknown): Promise<void> {
  const activity = await requireOwned(actor, id);
  const { dayKey, orderedIds } = moveSchema.parse(input);
  const currentKey = activity.dueAt ? dayKeyInTz(activity.dueAt) : null;
  if (dayKey !== currentKey) {
    const time = activity.dueAt && !activity.allDay ? timeInRome(activity.dueAt) : null;
    const due = toDue(dayKey, dayKey ? time : null);
    if (activity.recurrence && !due.dueAt) throw new ValidationError("Un'attività ricorrente deve avere una data");
    await activityRepo.update(actor.id, id, { ...due, ...shiftedReminder(activity, due.dueAt) });
  }
  await activityRepo.reorder(actor.id, orderedIds);
}

/** "Riprogramma a oggi": le scadute passano a oggi, mantenendo l'orario. */
export async function rescheduleOverdueToToday(actor: AuthUser, now = new Date()): Promise<number> {
  const todayKey = dayKeyInTz(now);
  const overdue = await activityRepo.listOpenDue(actor.id, null, dayStart(todayKey));
  await activityRepo.updateEach(
    actor.id,
    overdue.map((a) => {
      const { dueAt } = toDue(todayKey, a.allDay ? null : timeInRome(a.dueAt!));
      return { id: a.id, data: { dueAt, ...shiftedReminder(a, dueAt) } };
    }),
  );
  return overdue.length;
}

/**
 * "Promuovi a task": l'attività diventa lavoro del team. Nasce un task
 * pubblico assegnato a chi promuove, con titolo, note, priorità, scadenza,
 * cliente e progetto dell'attività, e l'attività resta collegata a lui. I
 * permessi sono quelli di createTask (serve "write" sui task).
 */
export async function promoteToTask(actor: AuthUser, id: string): Promise<{ id: string; code: string }> {
  const activity = await requireOwned(actor, id);
  if (activity.taskId) throw new ConflictError("L'attività è già collegata a un task");
  const task = await createTask(actor, {
    title: activity.title,
    description: activity.notes ? markdownToHtml(activity.notes) : undefined,
    priority: activity.priority,
    dueDate: activity.dueAt ? dayKeyInTz(activity.dueAt) : undefined,
    clientId: activity.clientId,
    projectId: activity.projectId,
    assignedToId: actor.id,
    isPrivate: false,
  });
  await activityRepo.update(actor.id, id, { taskId: task.id });
  return { id: task.id, code: task.code };
}

/** Tetto agli invii per giro del cron, per azienda: il resto parte al giro dopo. */
const REMINDERS_PER_SWEEP = 200;

/**
 * Promemoria scaduti → notifica in-app al proprietario. Gira dal cron (ogni 15
 * minuti) dentro il contesto dell'azienda, senza utente. Prima si segna
 * l'invio, poi si notifica: meglio un promemoria perso per un crash che uno
 * ripetuto a ogni giro. Restituisce quanti ne ha mandati.
 */
export async function sweepActivityReminders(now = new Date()): Promise<number> {
  const due = await activityRepo.findDueReminders(now, REMINDERS_PER_SWEEP);
  const claimed = new Set(await activityRepo.claimReminders(due.map((a) => a.id), now));
  const toSend = due.filter((a) => claimed.has(a.id));
  for (const a of toSend) {
    await notifyUsers({
      type: "activity_reminder",
      activityId: a.id,
      activityTitle: a.title,
      dueAt: a.dueAt,
      allDay: a.allDay,
      url: appUrl(`/dashboard/attivita?a=${a.id}`),
      ownerUserId: a.ownerId,
    });
  }
  return toSend.length;
}

const rsvpSchema = z.enum(["accepted", "tentative", "declined"]);

/** Risposta a un invito direttamente dalla riga dell'evento. */
export async function respondFromActivities(actor: AuthUser, eventId: string, status: unknown): Promise<void> {
  await respondToEvent(actor, z.string().min(1).parse(eventId), rsvpSchema.parse(status));
}
