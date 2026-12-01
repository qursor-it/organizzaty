import { type Prisma } from "@/generated/prisma/client";
import { prisma, batch } from "@/lib/db";
import type { NoteKind } from "@/modules/notes/note.types";
import type { NoteFolderData } from "./note-folder.types";

function mapFolder(row: {
  id: string;
  name: string;
  kind: NoteKind;
  parentId: string | null;
  createdById: string;
  sortOrder: number;
  isPublic: boolean;
  allowedViewerIds: string[];
  createdAt: Date;
}): NoteFolderData {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    parentId: row.parentId,
    createdById: row.createdById,
    sortOrder: row.sortOrder,
    isPublic: row.isPublic,
    allowedViewerIds: row.allowedViewerIds,
    createdAt: row.createdAt,
  };
}

/**
 * Clausola di visibilità DIRETTA di una cartella (privacy vera, nessun bypass
 * admin/manage): pubblica, creatore, o utente autorizzato. La visibilità
 * effettiva (catena di antenati) è calcolata nel service (pruning orfani).
 */
export function visibilityWhere(actorId: string): Prisma.NoteFolderWhereInput {
  return {
    OR: [
      { isPublic: true },
      { createdById: actorId },
      { allowedViewerIds: { has: actorId } },
    ],
  };
}

/**
 * Cartelle attive DIRETTAMENTE visibili all'attore (tutti i livelli) di una
 * sezione (albero Note o albero KB): il service pruna poi gli orfani (cartelle
 * il cui antenato non è visibile) e la board calcola figli e breadcrumb da
 * questo set — la tabella resta piccola per un tool interno.
 */
export async function list(actorId: string, kind: NoteKind): Promise<NoteFolderData[]> {
  const rows = await prisma.noteFolder.findMany({
    where: { deletedAt: null, kind, ...visibilityWhere(actorId) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(mapFolder);
}

export async function findById(id: string): Promise<NoteFolderData | null> {
  const row = await prisma.noteFolder.findFirst({
    where: { id, deletedAt: null },
  });
  return row ? mapFolder(row) : null;
}

export async function setVisibility(
  id: string,
  data: { isPublic: boolean; allowedViewerIds: string[] },
): Promise<NoteFolderData> {
  const row = await prisma.noteFolder.update({ where: { id }, data });
  return mapFolder(row);
}

export async function create(data: {
  name: string;
  kind: NoteKind;
  parentId: string | null;
  createdById: string;
}): Promise<NoteFolderData> {
  const row = await prisma.noteFolder.create({ data });
  return mapFolder(row);
}

export async function update(id: string, name: string): Promise<NoteFolderData> {
  const row = await prisma.noteFolder.update({ where: { id }, data: { name } });
  return mapFolder(row);
}

export async function move(id: string, parentId: string | null): Promise<void> {
  await prisma.noteFolder.update({ where: { id }, data: { parentId } });
}

/** Nuovo ordinamento delle cartelle che condividono lo stesso genitore (drag&drop tra tile). */
export async function reorder(
  parentId: string | null,
  orderedIds: string[],
): Promise<void> {
  await batch(
    orderedIds.map((id, index) =>
      prisma.noteFolder.update({ where: { id }, data: { parentId, sortOrder: index } }),
    ),
  );
}

/**
 * Soft delete della cartella. Niente cascade: il contenuto diretto (note e
 * sottocartelle) risale di un livello, verso il genitore della cartella
 * eliminata (`null` se era di primo livello) — mai perso o orfano.
 */
export async function softDelete(id: string): Promise<void> {
  const folder = await prisma.noteFolder.findFirst({
    where: { id, deletedAt: null },
    select: { parentId: true },
  });
  if (!folder) return;
  await batch([
    prisma.noteFolder.update({ where: { id }, data: { deletedAt: new Date() } }),
    prisma.note.updateMany({ where: { folderId: id }, data: { folderId: folder.parentId } }),
    prisma.noteFolder.updateMany({
      where: { parentId: id, deletedAt: null },
      data: { parentId: folder.parentId },
    }),
  ]);
}

/**
 * Soft delete della cartella E di tutto il suo contenuto (sottocartelle a ogni
 * livello + note in esse): le note finiscono nel cestino (ripristinabili) con
 * `folderId` azzerato, così un eventuale ripristino le riporta a primo livello
 * invece di puntare a una cartella eliminata.
 */
export async function softDeleteCascade(id: string): Promise<void> {
  const all = await prisma.noteFolder.findMany({
    where: { deletedAt: null },
    select: { id: true, parentId: true },
  });
  const childrenByParent = new Map<string, string[]>();
  for (const f of all) {
    if (!f.parentId) continue;
    const siblings = childrenByParent.get(f.parentId) ?? [];
    siblings.push(f.id);
    childrenByParent.set(f.parentId, siblings);
  }

  // Raccoglie l'intero sottoalbero (id incluso) risalendo i figli.
  const subtree: string[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    subtree.push(current);
    const children = childrenByParent.get(current);
    if (children) stack.push(...children);
  }

  const now = new Date();
  await batch([
    prisma.noteFolder.updateMany({
      where: { id: { in: subtree }, deletedAt: null },
      data: { deletedAt: now },
    }),
    prisma.note.updateMany({
      where: { folderId: { in: subtree }, deletedAt: null },
      data: { deletedAt: now, folderId: null },
    }),
  ]);
}
