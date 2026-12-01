import { prisma } from "@/lib/db";
import type { CommentData, CommentEntityType } from "./comment.types";
import { displayUserName } from "@/lib/user-name";

export async function listForEntity(
  entityType: CommentEntityType,
  entityId: string,
  options: { limit?: number; order?: "asc" | "desc" } = {},
): Promise<CommentData[]> {
  const rows = await prisma.comment.findMany({
    where: { entityType, entityId, deletedAt: null },
    orderBy: { createdAt: options.order ?? "asc" },
    ...(options.limit ? { take: options.limit } : {}),
  });

  // Nomi autore in una sola query (il modello non ha relazione FK).
  const ids = [
    ...new Set(rows.map((r) => r.authorId).filter((x): x is string => !!x)),
  ];
  const authors = ids.length
    ? await prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(authors.map((u) => [u.id, u.name]));

  return rows.map((r) => ({
    id: r.id,
    entityType: r.entityType,
    entityId: r.entityId,
    authorId: r.authorId,
    authorName: r.authorId ? displayUserName(nameById.get(r.authorId)) : null,
    body: r.body,
    createdAt: r.createdAt,
  }));
}

export async function create(data: {
  entityType: CommentEntityType;
  entityId: string;
  authorId: string | null;
  body: string;
}): Promise<CommentData> {
  const r = await prisma.comment.create({ data });
  return {
    id: r.id,
    entityType: r.entityType,
    entityId: r.entityId,
    authorId: r.authorId,
    authorName: null,
    body: r.body,
    createdAt: r.createdAt,
  };
}

export async function findById(
  id: string,
): Promise<{ id: string; authorId: string | null } | null> {
  return prisma.comment.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, authorId: true },
  });
}

export async function softDelete(id: string): Promise<void> {
  await prisma.comment.update({ where: { id }, data: { deletedAt: new Date() } });
}
