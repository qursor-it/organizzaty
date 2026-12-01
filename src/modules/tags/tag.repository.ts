import { prisma } from "@/lib/db";
import type {
  CreateTagInput,
  TagEntityType,
  TagRecord,
  UpdateTagInput,
} from "./tag.types";

export async function findByNameInsensitive(
  name: string,
): Promise<TagRecord | null> {
  return prisma.tag.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
  });
}

export async function create(data: CreateTagInput): Promise<TagRecord> {
  return prisma.tag.create({ data });
}

export async function update(
  id: string,
  data: UpdateTagInput,
): Promise<TagRecord> {
  return prisma.tag.update({ where: { id }, data });
}

export async function remove(id: string): Promise<void> {
  // onDelete: Cascade rimuove anche le TagAssignment collegate.
  await prisma.tag.delete({ where: { id } });
}

export async function list(): Promise<TagRecord[]> {
  return prisma.tag.findMany({ orderBy: { name: "asc" } });
}

export async function findById(id: string): Promise<TagRecord | null> {
  return prisma.tag.findUnique({ where: { id } });
}

/** Associazione idempotente (la unique evita i duplicati). */
export async function assign(
  tagId: string,
  entityType: TagEntityType,
  entityId: string,
): Promise<void> {
  await prisma.tagAssignment.upsert({
    where: { tagId_entityType_entityId: { tagId, entityType, entityId } },
    update: {},
    create: { tagId, entityType, entityId },
  });
}

export async function unassign(
  tagId: string,
  entityType: TagEntityType,
  entityId: string,
): Promise<void> {
  await prisma.tagAssignment.deleteMany({
    where: { tagId, entityType, entityId },
  });
}

export async function listForEntity(
  entityType: TagEntityType,
  entityId: string,
): Promise<TagRecord[]> {
  const rows = await prisma.tagAssignment.findMany({
    where: { entityType, entityId },
    include: { tag: true },
    orderBy: { tag: { name: "asc" } },
  });
  return rows.map((r) => r.tag);
}

export async function listEntityIdsByTag(
  tagId: string,
  entityType: TagEntityType,
): Promise<string[]> {
  const rows = await prisma.tagAssignment.findMany({
    where: { tagId, entityType },
    select: { entityId: true },
  });
  return rows.map((r) => r.entityId);
}
