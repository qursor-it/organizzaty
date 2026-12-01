import type { Prisma, TaskPriority } from "@/generated/prisma/client";
import { prisma, transaction } from "@/lib/db";
import type { ActivityRecord } from "./activity.types";

/**
 * Ogni query filtra per `ownerId`: le attività sono personali, un'attività di
 * un altro utente semplicemente non esiste per chi chiama.
 */

const SELECT = {
  id: true,
  ownerId: true,
  title: true,
  notes: true,
  dueAt: true,
  allDay: true,
  priority: true,
  sortOrder: true,
  completedAt: true,
  recurrence: true,
  reminderAt: true,
  reminderSentAt: true,
  taskId: true,
  clientId: true,
  leadId: true,
  projectId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ActivitySelect;

const ORDER: Prisma.ActivityOrderByWithRelationInput[] = [{ sortOrder: "asc" }, { createdAt: "asc" }];

export interface ActivityWrite {
  title?: string;
  notes?: string | null;
  dueAt?: Date | null;
  allDay?: boolean;
  priority?: TaskPriority;
  completedAt?: Date | null;
  recurrence?: string | null;
  reminderAt?: Date | null;
  reminderSentAt?: Date | null;
  taskId?: string | null;
  clientId?: string | null;
  leadId?: string | null;
  projectId?: string | null;
}

export async function findOwned(ownerId: string, id: string): Promise<ActivityRecord | null> {
  return prisma.activity.findFirst({ where: { id, ownerId, deletedAt: null }, select: SELECT });
}

/** Aperte con scadenza in [from, to); `from` null = senza limite inferiore (comprende le scadute). */
export async function listOpenDue(ownerId: string, from: Date | null, to: Date): Promise<ActivityRecord[]> {
  return prisma.activity.findMany({
    where: { ownerId, deletedAt: null, completedAt: null, dueAt: { ...(from ? { gte: from } : {}), lt: to } },
    orderBy: ORDER,
    select: SELECT,
  });
}

/** Aperte senza data (Posta in arrivo). */
export async function listInbox(ownerId: string): Promise<ActivityRecord[]> {
  return prisma.activity.findMany({
    where: { ownerId, deletedAt: null, completedAt: null, dueAt: null },
    orderBy: ORDER,
    select: SELECT,
  });
}

/** Ultime completate, dalla più recente. */
export async function listCompleted(ownerId: string, take: number): Promise<ActivityRecord[]> {
  return prisma.activity.findMany({
    where: { ownerId, deletedAt: null, completedAt: { not: null } },
    orderBy: { completedAt: "desc" },
    take,
    select: SELECT,
  });
}

/** Aperte con scadenza (anche passate) prima di `to`, e aperte senza data. */
export async function countOpen(ownerId: string, dueBefore: Date): Promise<{ due: number; inbox: number }> {
  const [due, inbox] = await Promise.all([
    prisma.activity.count({ where: { ownerId, deletedAt: null, completedAt: null, dueAt: { lt: dueBefore } } }),
    prisma.activity.count({ where: { ownerId, deletedAt: null, completedAt: null, dueAt: null } }),
  ]);
  return { due, inbox };
}

/** Attività con data nell'intervallo, completate comprese (vista Calendario). */
export async function listInRange(ownerId: string, from: Date, to: Date): Promise<ActivityRecord[]> {
  return prisma.activity.findMany({
    where: { ownerId, deletedAt: null, dueAt: { gte: from, lt: to } },
    orderBy: [{ dueAt: "asc" }, ...ORDER],
    select: SELECT,
  });
}

/** Le nuove vanno in fondo: sortOrder = massimo del proprietario + 1. */
export async function create(ownerId: string, data: ActivityWrite & { title: string }): Promise<ActivityRecord> {
  return transaction(async (tx) => {
    const max = await tx.activity.aggregate({ where: { ownerId, deletedAt: null }, _max: { sortOrder: true } });
    return tx.activity.create({
      data: { ...data, ownerId, sortOrder: (max._max.sortOrder ?? -1) + 1 },
      select: SELECT,
    });
  });
}

export async function update(ownerId: string, id: string, data: ActivityWrite): Promise<ActivityRecord> {
  return transaction(async (tx) => {
    await tx.activity.updateMany({ where: { id, ownerId, deletedAt: null }, data });
    return tx.activity.findFirstOrThrow({ where: { id, ownerId }, select: SELECT });
  });
}

export async function softDelete(ownerId: string, id: string): Promise<void> {
  await prisma.activity.updateMany({ where: { id, ownerId, deletedAt: null }, data: { deletedAt: new Date() } });
}

/** sortOrder = posizione nella lista; gli id non suoi vengono ignorati. */
export async function reorder(ownerId: string, ids: string[]): Promise<void> {
  await transaction(async (tx) => {
    for (const [index, id] of ids.entries()) {
      await tx.activity.updateMany({ where: { id, ownerId, deletedAt: null }, data: { sortOrder: index } });
    }
  });
}

/** Modifiche diverse su più attività in una transazione (es. "Riprogramma a oggi"). */
export async function updateEach(ownerId: string, changes: Array<{ id: string; data: ActivityWrite }>): Promise<void> {
  await transaction(async (tx) => {
    for (const { id, data } of changes) {
      await tx.activity.updateMany({ where: { id, ownerId, deletedAt: null }, data });
    }
  });
}

/**
 * Promemoria da inviare nell'azienda corrente (lo sweep gira senza utente,
 * dal cron): scaduti, mai inviati, su attività aperte. Dal più vecchio.
 */
export async function findDueReminders(now: Date, take: number): Promise<ActivityRecord[]> {
  return prisma.activity.findMany({
    where: { reminderSentAt: null, reminderAt: { lte: now }, completedAt: null, deletedAt: null },
    orderBy: { reminderAt: "asc" },
    take,
    select: SELECT,
  });
}

/** Segna inviati i promemoria; solo quelli ancora non inviati (due sweep in parallelo non raddoppiano). */
export async function claimReminders(ids: string[], now: Date): Promise<string[]> {
  if (ids.length === 0) return [];
  const claimed: string[] = [];
  for (const id of ids) {
    const { count } = await prisma.activity.updateMany({ where: { id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (count === 1) claimed.push(id);
  }
  return claimed;
}
