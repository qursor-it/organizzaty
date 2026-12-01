import { type ParticipantStatus } from "@/generated/prisma/client";
import { appUrl } from "@/lib/app-url";
import { NotFoundError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import { notifyUsers } from "@/modules/notifications/notification.service";
import { assertProjectOfClient } from "@/modules/projects/project.service";
import * as calendarRepo from "./calendar.repository";
import { canDeleteEvent, canManageCalendar, canReadCalendar } from "./calendar.permissions";
import {
  createEventSchema,
  listEventsQuerySchema,
  updateEventSchema,
} from "./calendar.schema";
import type {
  CalendarEventWithParticipants,
  PaginatedEvents,
} from "./calendar.types";

/** URL assoluto al calendario con l'evento aperto (deep-link `?event=<id>`, per notifiche esterne). */
function eventDetailUrl(id: string): string {
  return appUrl(`/dashboard/calendario?event=${id}`);
}

export async function listEvents(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedEvents> {
  requirePermission(canReadCalendar(actor));
  return calendarRepo.list(listEventsQuerySchema.parse(query ?? {}));
}

export async function getEvent(
  actor: AuthUser,
  id: string,
): Promise<CalendarEventWithParticipants> {
  requirePermission(canReadCalendar(actor));
  const event = await calendarRepo.findById(id);
  if (!event) throw new NotFoundError("Evento non trovato");
  return event;
}

export async function createEvent(
  actor: AuthUser,
  input: unknown,
): Promise<CalendarEventWithParticipants> {
  requirePermission(canManageCalendar(actor));
  const data = createEventSchema.parse(input);
  await assertProjectOfClient(data.projectId, data.clientId);
  const event = await calendarRepo.create({ ...data, createdById: actor.id });
  if (event.clientId) {
    await recordTimelineEvent({
      entityType: "CalendarEvent",
      entityId: event.id,
      clientId: event.clientId,
      type: "calendar_event_created",
      title: `Evento: ${event.title}`,
      occurredAt: event.startAt,
      createdById: actor.id,
    });
  }
  if (event.participants.length > 0) {
    await notifyUsers(
      {
        type: "calendar_event_participants",
        eventId: event.id,
        eventTitle: event.title,
        startAt: event.startAt,
        eventUrl: eventDetailUrl(event.id),
        participantUserIds: event.participants.map((p) => p.userId),
        createdByUserId: actor.id,
      },
      { actorId: actor.id },
    );
  }
  return event;
}

export async function updateEvent(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<CalendarEventWithParticipants> {
  requirePermission(canManageCalendar(actor));
  const existing = await calendarRepo.findById(id);
  if (!existing) throw new NotFoundError("Evento non trovato");
  const data = updateEventSchema.parse(input);
  // Solo se il progetto arriva nell'input (come in preventivi e fatture).
  await assertProjectOfClient(
    data.projectId,
    data.clientId !== undefined ? data.clientId : existing.clientId,
  );
  const updated = await calendarRepo.update(id, data);
  // Notifica solo i partecipanti appena aggiunti, non chi c'era già (altrimenti
  // ogni modifica di orario/titolo ri-notificherebbe tutti).
  if (data.participantIds) {
    const beforeIds = new Set(existing.participants.map((p) => p.userId));
    const newParticipantIds = data.participantIds.filter((uid) => !beforeIds.has(uid));
    if (newParticipantIds.length > 0) {
      await notifyUsers(
        {
          type: "calendar_event_participants",
          eventId: updated.id,
          eventTitle: updated.title,
          startAt: updated.startAt,
          eventUrl: eventDetailUrl(updated.id),
          participantUserIds: newParticipantIds,
          createdByUserId: actor.id,
        },
        { actorId: actor.id },
      );
    }
  }
  return updated;
}

export async function deleteEvent(
  actor: AuthUser,
  id: string,
): Promise<void> {
  const existing = await calendarRepo.findById(id);
  if (!existing) throw new NotFoundError("Evento non trovato");
  requirePermission(
    canDeleteEvent(actor, existing.createdById),
    "Solo l'autore o chi ha gestione del modulo può cancellare l'evento",
  );
  await calendarRepo.softDelete(id);
}

/** Un utente imposta la propria risposta a un evento. */
export async function respondToEvent(
  actor: AuthUser,
  eventId: string,
  status: ParticipantStatus,
): Promise<void> {
  requirePermission(canManageCalendar(actor));
  const event = await calendarRepo.findById(eventId);
  if (!event) throw new NotFoundError("Evento non trovato");
  await calendarRepo.setParticipantStatus(eventId, actor.id, status);
}

/** Eventi dell'utente nell'intervallo (vista Attività): vedi `listForUser`. */
export async function listMyEvents(
  actor: AuthUser,
  from: Date,
  to: Date,
): Promise<CalendarEventWithParticipants[]> {
  if (!canReadCalendar(actor)) return [];
  return calendarRepo.listForUser(actor.id, from, to);
}
