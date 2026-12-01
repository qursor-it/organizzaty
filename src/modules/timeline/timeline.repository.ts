import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import type { RecordTimelineInput, TimelineEventData } from "./timeline.types";
import { displayUserName } from "@/lib/user-name";

export async function insert(input: RecordTimelineInput): Promise<void> {
  await prisma.timelineEvent.create({
    data: {
      entityType: input.entityType,
      entityId: input.entityId,
      clientId: input.clientId ?? null,
      leadId: input.leadId ?? null,
      projectId: input.projectId ?? null,
      type: input.type,
      title: input.title,
      description: input.description ?? null,
      metadata:
        input.metadata === undefined || input.metadata === null
          ? undefined
          : (input.metadata as Prisma.InputJsonValue),
      occurredAt: input.occurredAt ?? new Date(),
      createdById: input.createdById ?? null,
    },
  });
}

export async function listForClient(
  clientId: string,
  excludeTypes: string[],
  take = 100,
): Promise<TimelineEventData[]> {
  const where: Prisma.TimelineEventWhereInput = { clientId };
  if (excludeTypes.length > 0) where.type = { notIn: excludeTypes };
  const rows = await prisma.timelineEvent.findMany({
    where,
    orderBy: { occurredAt: "desc" },
    take,
  });
  return withCreatorNames(rows);
}

/** Eventi di una o più entità precise (es. una fattura e i suoi incassi). */
export async function listForEntities(
  refs: { entityType: string; entityId: string }[],
  take = 100,
): Promise<TimelineEventData[]> {
  if (refs.length === 0) return [];
  const rows = await prisma.timelineEvent.findMany({
    where: {
      OR: refs.map((r) => ({ entityType: r.entityType, entityId: r.entityId })),
    },
    orderBy: { occurredAt: "desc" },
    take,
  });
  return withCreatorNames(rows);
}

/** Risolve i nomi autore in una sola query (il modello non ha relazione FK). */
async function withCreatorNames(
  rows: Prisma.TimelineEventGetPayload<object>[],
): Promise<TimelineEventData[]> {
  const creatorIds = [
    ...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x)),
  ];
  const creators = creatorIds.length
    ? await prisma.user.findMany({
        where: {
          id: { in: creatorIds },
          memberships: { some: { organizationId: await currentOrganizationId() } },
        },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(creators.map((u) => [u.id, u.name]));

  return rows.map((r) => ({
    id: r.id,
    entityType: r.entityType,
    entityId: r.entityId,
    clientId: r.clientId,
    type: r.type,
    title: r.title,
    description: r.description,
    occurredAt: r.occurredAt,
    createdById: r.createdById,
    createdByName: r.createdById ? displayUserName(nameById.get(r.createdById)) : null,
  }));
}
