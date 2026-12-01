import {
  type ParticipantStatus,
  type Prisma,
} from "@/generated/prisma/client";
import { prisma, transaction } from "@/lib/db";
import type {
  CalendarEventData,
  CalendarEventWithParticipants,
  ListEventsQuery,
  PaginatedEvents,
} from "./calendar.types";

type EventRow = Prisma.CalendarEventGetPayload<{
  include: { participants: true };
}>;
type PlainEventRow = Prisma.CalendarEventGetPayload<true>;

function mapEvent(row: PlainEventRow): CalendarEventData {
  return row;
}

function mapWithParticipants(row: EventRow): CalendarEventWithParticipants {
  return {
    ...row,
    participants: row.participants.map((p) => ({
      id: p.id,
      userId: p.userId,
      status: p.status,
    })),
  };
}

export async function create(data: {
  title: string;
  description?: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  clientId?: string | null;
  leadId?: string | null;
  projectId?: string | null;
  externalGuestEmails?: string[];
  createdById: string | null;
  participantIds?: string[];
}): Promise<CalendarEventWithParticipants> {
  const { participantIds, ...event } = data;
  const row = await prisma.calendarEvent.create({
    data: {
      ...event,
      participants: participantIds?.length
        ? { create: participantIds.map((userId) => ({ userId })) }
        : undefined,
    },
    include: { participants: true },
  });
  return mapWithParticipants(row);
}

export async function update(
  id: string,
  data: {
    title?: string;
    description?: string | null;
    startAt?: Date;
    endAt?: Date;
    allDay?: boolean;
    clientId?: string | null;
    leadId?: string | null;
    projectId?: string | null;
    externalGuestEmails?: string[];
    participantIds?: string[];
  },
): Promise<CalendarEventWithParticipants> {
  const { participantIds, ...event } = data;
  if (participantIds === undefined) {
    const row = await prisma.calendarEvent.update({
      where: { id },
      data: event,
      include: { participants: true },
    });
    return mapWithParticipants(row);
  }
  // Sostituisce l'insieme partecipanti per diff (non cancella e ricrea tutto):
  // chi resta mantiene il proprio ParticipantStatus (accepted/declined/...).
  const row = await transaction(async (tx) => {
    await tx.calendarEvent.update({ where: { id }, data: event });
    const existing = await tx.calendarEventParticipant.findMany({
      where: { eventId: id },
      select: { userId: true },
    });
    const existingIds = new Set(existing.map((p) => p.userId));
    const nextIds = new Set(participantIds);
    const toRemove = [...existingIds].filter((uid) => !nextIds.has(uid));
    const toAdd = [...nextIds].filter((uid) => !existingIds.has(uid));
    if (toRemove.length > 0) {
      await tx.calendarEventParticipant.deleteMany({
        where: { eventId: id, userId: { in: toRemove } },
      });
    }
    if (toAdd.length > 0) {
      await tx.calendarEventParticipant.createMany({
        data: toAdd.map((userId) => ({ eventId: id, userId })),
      });
    }
    return tx.calendarEvent.findFirstOrThrow({
      where: { id },
      include: { participants: true },
    });
  });
  return mapWithParticipants(row);
}

export async function softDelete(id: string): Promise<CalendarEventData> {
  return mapEvent(
    await prisma.calendarEvent.update({
      where: { id },
      data: { deletedAt: new Date() },
    }),
  );
}

export async function findById(
  id: string,
): Promise<CalendarEventWithParticipants | null> {
  const row = await prisma.calendarEvent.findFirst({
    where: { id, deletedAt: null },
    include: { participants: true },
  });
  return row ? mapWithParticipants(row) : null;
}

export async function setParticipantStatus(
  eventId: string,
  userId: string,
  status: ParticipantStatus,
): Promise<void> {
  await prisma.calendarEventParticipant.upsert({
    where: { eventId_userId: { eventId, userId } },
    update: { status },
    create: { eventId, userId, status },
  });
}

export async function list(query: ListEventsQuery): Promise<PaginatedEvents> {
  const where: Prisma.CalendarEventWhereInput = { deletedAt: null };
  if (query.from || query.to) {
    where.startAt = {};
    if (query.from) where.startAt.gte = query.from;
    if (query.to) where.startAt.lte = query.to;
  }
  if (query.clientId) where.clientId = query.clientId;
  if (query.projectId) where.projectId = query.projectId;

  const [rows, total] = await Promise.all([
    prisma.calendarEvent.findMany({
      where,
      orderBy: { startAt: "asc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { participants: true },
    }),
    prisma.calendarEvent.count({ where }),
  ]);
  return {
    items: rows.map(mapWithParticipants),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/**
 * Eventi di un utente che si sovrappongono a [from, to): quelli in cui è
 * partecipante con risposta diversa da `declined`, o di cui è il creatore.
 * Sovrapposizione e non solo inizio, così un evento su più giorni compare in
 * ogni giorno coperto (vista Attività).
 */
export async function listForUser(
  userId: string,
  from: Date,
  to: Date,
): Promise<CalendarEventWithParticipants[]> {
  const rows = await prisma.calendarEvent.findMany({
    where: {
      deletedAt: null,
      startAt: { lt: to },
      endAt: { gt: from },
      OR: [
        { participants: { some: { userId, status: { not: "declined" } } } },
        { createdById: userId, participants: { none: { userId, status: "declined" } } },
      ],
    },
    orderBy: { startAt: "asc" },
    include: { participants: true },
  });
  return rows.map(mapWithParticipants);
}
