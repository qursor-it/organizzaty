import { NotFoundError, ValidationError } from "@/lib/errors";
import { pruneOrphans } from "@/lib/folder-tree";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { createStorageProvider } from "@/lib/storage";
import * as fileFolderRepo from "./file-folder.repository";
import {
  canCreateFileFolder,
  canDeleteFileFolder,
  canMoveFileFolder,
  canRenameFileFolder,
  canSetFileFolderVisibility,
  canViewFileFolder,
} from "./file-folder.permissions";
import {
  createFileFolderSchema,
  deleteFileFolderSchema,
  moveFileFolderSchema,
  reorderFileFoldersSchema,
  setFileFolderVisibilitySchema,
  updateFileFolderSchema,
} from "./file-folder.schema";
import type { FileFolderContent, FileFolderData } from "./file-folder.types";

/**
 * Cartelle effettivamente visibili all'attore: quelle direttamente visibili,
 * meno gli orfani (cartella visibile dentro un antenato non visibile) — vedi
 * `pruneOrphans` in src/lib/folder-tree.ts.
 */
export async function listFileFolders(actor: AuthUser): Promise<FileFolderData[]> {
  return pruneOrphans(await fileFolderRepo.list(actor.id));
}

/**
 * Carica una singola cartella verificando la visibilità effettiva (catena di
 * antenati). NotFound se non visibile — usato dal gate del deep-link `?folder=`.
 */
export async function getFileFolder(
  actor: AuthUser,
  id: string,
): Promise<FileFolderData> {
  const folder = (await listFileFolders(actor)).find((f) => f.id === id);
  if (!folder) throw new NotFoundError("Cartella non trovata");
  return folder;
}

export async function createFileFolder(
  actor: AuthUser,
  input: unknown,
): Promise<FileFolderData> {
  requirePermission(canCreateFileFolder(actor));
  const data = createFileFolderSchema.parse(input);
  return fileFolderRepo.create({
    name: data.name,
    parentId: data.parentId ?? null,
    createdById: actor.id,
  });
}

/** true se `candidateAncestorId` è `folderId` stesso o un suo antenato, risalendo `parentId`. */
function isSelfOrAncestor(
  folderId: string,
  candidateAncestorId: string,
  byId: Map<string, FileFolderData>,
): boolean {
  let cursor: string | null = candidateAncestorId;
  while (cursor) {
    if (cursor === folderId) return true;
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}

/** Sposta una cartella dentro un'altra (o a primo livello). */
export async function moveFileFolder(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canMoveFileFolder(actor));
  const data = moveFileFolderSchema.parse(input);
  const folder = await fileFolderRepo.findById(data.id);
  if (!folder || !canViewFileFolder(actor, folder)) throw new NotFoundError("Cartella non trovata");
  if (data.parentId) {
    const all = await fileFolderRepo.list(actor.id);
    const byId = new Map(all.map((f) => [f.id, f]));
    if (!byId.has(data.parentId)) throw new NotFoundError("Cartella di destinazione non trovata");
    if (isSelfOrAncestor(data.id, data.parentId, byId)) {
      throw new ValidationError(
        "Non puoi spostare una cartella dentro se stessa o una sua sottocartella",
      );
    }
  }
  await fileFolderRepo.move(data.id, data.parentId);
}

/** Riordina le cartelle che condividono lo stesso genitore. */
export async function reorderFileFolders(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canMoveFileFolder(actor));
  const data = reorderFileFoldersSchema.parse(input);
  const all = await fileFolderRepo.list(actor.id);
  const byId = new Map(all.map((f) => [f.id, f]));
  if (!data.orderedIds.every((id) => byId.has(id))) {
    throw new ValidationError("Una o più cartelle non esistono più");
  }
  if (
    data.parentId &&
    data.orderedIds.some((id) => isSelfOrAncestor(id, data.parentId!, byId))
  ) {
    throw new ValidationError(
      "Non puoi spostare una cartella dentro se stessa o una sua sottocartella",
    );
  }
  await fileFolderRepo.reorder(data.parentId, data.orderedIds);
}

export async function renameFileFolder(
  actor: AuthUser,
  input: unknown,
): Promise<FileFolderData> {
  requirePermission(canRenameFileFolder(actor));
  const data = updateFileFolderSchema.parse(input);
  const folder = await fileFolderRepo.findById(data.id);
  if (!folder || !canViewFileFolder(actor, folder)) throw new NotFoundError("Cartella non trovata");
  return fileFolderRepo.update(data.id, data.name);
}

/**
 * Elimina dallo storage gli oggetti dei file indicati, best-effort e file per
 * file: stessa semantica di `deleteAttachment` (attachment.service.ts), dove un
 * errore dello storage — oggetto già assente compreso — non impedisce la
 * cancellazione della riga a DB, che resterebbe altrimenti impossibile da
 * rimuovere. Lo storage non configurato è tollerato allo stesso modo.
 */
async function purgeStorageObjects(files: FileFolderContent[]): Promise<void> {
  if (files.length === 0) return;
  try {
    const provider = createStorageProvider();
    for (const file of files) {
      try {
        await provider.delete(file.storageKey);
      } catch (error) {
        console.error("[file-folders] delete storage fallita:", file.storageKey, error);
      }
    }
  } catch (error) {
    console.error("[file-folders] storage non disponibile:", error);
  }
}

/**
 * Elimina la cartella. Due modalità (`deleteContents`):
 * - false: il contenuto risale di un livello, nessun file toccato;
 * - true: soft delete dell'intero sottoalbero e dei file contenuti, con
 *   rimozione definitiva degli oggetti dallo storage (i file non hanno cestino).
 */
export async function deleteFileFolder(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  const data = deleteFileFolderSchema.parse(input);
  const folder = await fileFolderRepo.findById(data.id);
  if (!folder || !canViewFileFolder(actor, folder)) throw new NotFoundError("Cartella non trovata");
  requirePermission(canDeleteFileFolder(actor, folder), "Non puoi eliminare questa cartella");
  if (data.deleteContents) {
    const subtreeIds = await fileFolderRepo.collectSubtreeIds(data.id);
    const files = await fileFolderRepo.listFilesInFolders(subtreeIds);
    await purgeStorageObjects(files);
    await fileFolderRepo.softDeleteCascade(subtreeIds);
  } else {
    await fileFolderRepo.softDelete(data.id);
  }
}

/**
 * Imposta la visibilità della cartella (pubblica/privata + utenti autorizzati).
 * Solo il creatore può cambiarne la condivisione.
 */
export async function setFileFolderVisibility(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<FileFolderData> {
  const folder = await fileFolderRepo.findById(id);
  if (!folder || !canViewFileFolder(actor, folder)) throw new NotFoundError("Cartella non trovata");
  requirePermission(
    canSetFileFolderVisibility(actor, folder),
    "Solo il creatore della cartella può cambiarne la visibilità",
  );
  const data = setFileFolderVisibilitySchema.parse(input);
  return fileFolderRepo.setVisibility(id, data);
}
