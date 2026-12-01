import { type Prisma } from "@/generated/prisma/client";
import { prisma, batch } from "@/lib/db";
import type { FileFolderContent, FileFolderData } from "./file-folder.types";

function mapFolder(row: {
  id: string;
  name: string;
  parentId: string | null;
  createdById: string;
  sortOrder: number;
  isPublic: boolean;
  allowedViewerIds: string[];
  createdAt: Date;
}): FileFolderData {
  return {
    id: row.id,
    name: row.name,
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
export function visibilityWhere(actorId: string): Prisma.FileFolderWhereInput {
  return {
    OR: [
      { isPublic: true },
      { createdById: actorId },
      { allowedViewerIds: { has: actorId } },
    ],
  };
}

/**
 * Cartelle attive DIRETTAMENTE visibili all'attore (tutti i livelli): il service
 * pruna poi gli orfani (cartelle il cui antenato non è visibile) e la pagina
 * calcola figli e breadcrumb da questo set — la tabella resta piccola per un
 * tool interno.
 */
export async function list(actorId: string): Promise<FileFolderData[]> {
  const rows = await prisma.fileFolder.findMany({
    where: { deletedAt: null, ...visibilityWhere(actorId) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(mapFolder);
}

export async function findById(id: string): Promise<FileFolderData | null> {
  const row = await prisma.fileFolder.findFirst({
    where: { id, deletedAt: null },
  });
  return row ? mapFolder(row) : null;
}

export async function setVisibility(
  id: string,
  data: { isPublic: boolean; allowedViewerIds: string[] },
): Promise<FileFolderData> {
  const row = await prisma.fileFolder.update({ where: { id }, data });
  return mapFolder(row);
}

export async function create(data: {
  name: string;
  parentId: string | null;
  createdById: string;
}): Promise<FileFolderData> {
  const row = await prisma.fileFolder.create({ data });
  return mapFolder(row);
}

export async function update(id: string, name: string): Promise<FileFolderData> {
  const row = await prisma.fileFolder.update({ where: { id }, data: { name } });
  return mapFolder(row);
}

export async function move(id: string, parentId: string | null): Promise<void> {
  await prisma.fileFolder.update({ where: { id }, data: { parentId } });
}

/** Nuovo ordinamento delle cartelle che condividono lo stesso genitore (drag&drop). */
export async function reorder(
  parentId: string | null,
  orderedIds: string[],
): Promise<void> {
  await batch(
    orderedIds.map((id, index) =>
      prisma.fileFolder.update({ where: { id }, data: { parentId, sortOrder: index } }),
    ),
  );
}

/**
 * Soft delete della cartella. Niente cascade: il contenuto diretto (file e
 * sottocartelle) risale di un livello, verso il genitore della cartella
 * eliminata (`null` = radice dei caricamenti diretti) — nessun file perso né
 * orfano, e nessun oggetto rimosso dallo storage.
 */
export async function softDelete(id: string): Promise<void> {
  const folder = await prisma.fileFolder.findFirst({
    where: { id, deletedAt: null },
    select: { parentId: true },
  });
  if (!folder) return;
  await batch([
    prisma.fileFolder.update({ where: { id }, data: { deletedAt: new Date() } }),
    prisma.attachment.updateMany({
      where: { folderId: id, deletedAt: null },
      data: { folderId: folder.parentId },
    }),
    prisma.fileFolder.updateMany({
      where: { parentId: id, deletedAt: null },
      data: { parentId: folder.parentId },
    }),
  ]);
}

/**
 * Id dell'intero sottoalbero di una cartella (se stessa inclusa), risalendo i
 * figli tra le cartelle attive. Separato dalla cancellazione perché il service
 * deve prima eliminare dallo storage i file contenuti.
 */
export async function collectSubtreeIds(id: string): Promise<string[]> {
  const all = await prisma.fileFolder.findMany({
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

  const subtree: string[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    subtree.push(current);
    const children = childrenByParent.get(current);
    if (children) stack.push(...children);
  }
  return subtree;
}

/** File attivi contenuti nelle cartelle indicate (per la delete a cascata). */
export async function listFilesInFolders(
  folderIds: string[],
): Promise<FileFolderContent[]> {
  if (folderIds.length === 0) return [];
  return prisma.attachment.findMany({
    where: { folderId: { in: folderIds }, deletedAt: null },
    select: { id: true, storageKey: true },
  });
}

/**
 * Soft delete di un intero sottoalbero di cartelle e dei file in esse contenuti.
 * A differenza delle note, i file non hanno cestino: gli oggetti sullo storage
 * sono già stati eliminati dal service e queste righe restano solo come
 * tombstone (`folderId` conservato per tracciabilità).
 */
export async function softDeleteCascade(folderIds: string[]): Promise<void> {
  if (folderIds.length === 0) return;
  const now = new Date();
  await batch([
    prisma.fileFolder.updateMany({
      where: { id: { in: folderIds }, deletedAt: null },
      data: { deletedAt: now },
    }),
    prisma.attachment.updateMany({
      where: { folderId: { in: folderIds }, deletedAt: null },
      data: { deletedAt: now },
    }),
  ]);
}
