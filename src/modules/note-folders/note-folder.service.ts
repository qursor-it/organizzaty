import { NotFoundError, ValidationError } from "@/lib/errors";
import { pruneOrphans } from "@/lib/folder-tree";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import type { NoteKind } from "@/modules/notes/note.types";
import * as noteFolderRepo from "./note-folder.repository";
import {
  canCreateNoteFolder,
  canDeleteNoteFolder,
  canMoveNoteFolder,
  canRenameNoteFolder,
  canSetNoteFolderVisibility,
  canViewNoteFolder,
} from "./note-folder.permissions";
import {
  createNoteFolderSchema,
  deleteNoteFolderSchema,
  moveNoteFolderSchema,
  reorderNoteFoldersSchema,
  setNoteFolderVisibilitySchema,
  updateNoteFolderSchema,
} from "./note-folder.schema";
import type { NoteFolderData } from "./note-folder.types";

/**
 * Cartelle effettivamente visibili all'attore in una sezione (albero della
 * board Note o della Knowledge Base; default Note): quelle direttamente
 * visibili, meno gli orfani (cartella visibile dentro un antenato non
 * visibile) — vedi `pruneOrphans` in src/lib/folder-tree.ts.
 */
export async function listNoteFolders(
  actor: AuthUser,
  kind: NoteKind = "NOTE",
): Promise<NoteFolderData[]> {
  return pruneOrphans(await noteFolderRepo.list(actor.id, kind));
}

/**
 * Carica una singola cartella verificando la visibilità effettiva (catena di
 * antenati). NotFound se non visibile — usato dal gate del deep-link `?folder=`.
 */
export async function getNoteFolder(
  actor: AuthUser,
  id: string,
  kind: NoteKind = "NOTE",
): Promise<NoteFolderData> {
  const folder = (await listNoteFolders(actor, kind)).find((f) => f.id === id);
  if (!folder) throw new NotFoundError("Cartella non trovata");
  return folder;
}

/**
 * Crea una cartella. Una sottocartella nasce nella sezione del padre (che deve
 * essere visibile): un `kind` esplicito diverso da quello del padre è un
 * errore, non un albero misto. Senza padre il `kind` è quello richiesto
 * (default Note).
 */
export async function createNoteFolder(
  actor: AuthUser,
  input: unknown,
): Promise<NoteFolderData> {
  requirePermission(canCreateNoteFolder(actor));
  const data = createNoteFolderSchema.parse(input);
  const parentId = data.parentId ?? null;
  let kind: NoteKind = data.kind ?? "NOTE";
  if (parentId) {
    const parent = await noteFolderRepo.findById(parentId);
    if (!parent || !canViewNoteFolder(actor, parent)) {
      throw new NotFoundError("Cartella padre non trovata");
    }
    if (data.kind && data.kind !== parent.kind) {
      throw new ValidationError("La cartella padre appartiene a un'altra sezione");
    }
    kind = parent.kind;
  }
  return noteFolderRepo.create({
    name: data.name,
    kind,
    parentId,
    createdById: actor.id,
  });
}

/** true se `candidateAncestorId` è `folderId` stesso o un suo antenato, risalendo `parentId`. */
function isSelfOrAncestor(
  folderId: string,
  candidateAncestorId: string,
  byId: Map<string, NoteFolderData>,
): boolean {
  let cursor: string | null = candidateAncestorId;
  while (cursor) {
    if (cursor === folderId) return true;
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}

/** Sposta una cartella dentro un'altra (o a primo livello): drag su una tile o su un breadcrumb. */
export async function moveNoteFolder(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canMoveNoteFolder(actor));
  const data = moveNoteFolderSchema.parse(input);
  const folder = await noteFolderRepo.findById(data.id);
  if (!folder || !canViewNoteFolder(actor, folder)) throw new NotFoundError("Cartella non trovata");
  if (data.parentId) {
    // Solo l'albero della stessa sezione: una destinazione dell'altra sezione
    // non esiste da qui (NotFound), così un albero non finisce nell'altro.
    const all = await noteFolderRepo.list(actor.id, folder.kind);
    const byId = new Map(all.map((f) => [f.id, f]));
    if (!byId.has(data.parentId)) throw new NotFoundError("Cartella di destinazione non trovata");
    if (isSelfOrAncestor(data.id, data.parentId, byId)) {
      throw new ValidationError(
        "Non puoi spostare una cartella dentro se stessa o una sua sottocartella",
      );
    }
  }
  await noteFolderRepo.move(data.id, data.parentId);
}

/** Riordina le cartelle che condividono lo stesso genitore (drag tra le tile dello stesso livello). */
export async function reorderNoteFolders(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canMoveNoteFolder(actor));
  const data = reorderNoteFoldersSchema.parse(input);
  const all = await noteFolderRepo.list(actor.id, data.kind);
  const byId = new Map(all.map((f) => [f.id, f]));
  if (!data.orderedIds.every((id) => byId.has(id))) {
    throw new ValidationError("Una o più cartelle non esistono più");
  }
  if (data.parentId && !byId.has(data.parentId)) {
    throw new NotFoundError("Cartella di destinazione non trovata");
  }
  if (
    data.parentId &&
    data.orderedIds.some((id) => isSelfOrAncestor(id, data.parentId!, byId))
  ) {
    throw new ValidationError(
      "Non puoi spostare una cartella dentro se stessa o una sua sottocartella",
    );
  }
  await noteFolderRepo.reorder(data.parentId, data.orderedIds);
}

export async function renameNoteFolder(
  actor: AuthUser,
  input: unknown,
): Promise<NoteFolderData> {
  requirePermission(canRenameNoteFolder(actor));
  const data = updateNoteFolderSchema.parse(input);
  const folder = await noteFolderRepo.findById(data.id);
  if (!folder || !canViewNoteFolder(actor, folder)) throw new NotFoundError("Cartella non trovata");
  return noteFolderRepo.update(data.id, data.name);
}

export async function deleteNoteFolder(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  const data = deleteNoteFolderSchema.parse(input);
  const folder = await noteFolderRepo.findById(data.id);
  if (!folder || !canViewNoteFolder(actor, folder)) throw new NotFoundError("Cartella non trovata");
  requirePermission(canDeleteNoteFolder(actor, folder), "Non puoi eliminare questa cartella");
  if (data.deleteContents) {
    await noteFolderRepo.softDeleteCascade(data.id);
  } else {
    await noteFolderRepo.softDelete(data.id);
  }
}

/**
 * Imposta la visibilità della cartella (pubblica/privata + utenti autorizzati).
 * Solo il creatore può cambiarne la condivisione.
 */
export async function setNoteFolderVisibility(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<NoteFolderData> {
  const folder = await noteFolderRepo.findById(id);
  if (!folder || !canViewNoteFolder(actor, folder)) throw new NotFoundError("Cartella non trovata");
  requirePermission(
    canSetNoteFolderVisibility(actor, folder),
    "Solo il creatore della cartella può cambiarne la visibilità",
  );
  const data = setNoteFolderVisibilitySchema.parse(input);
  return noteFolderRepo.setVisibility(id, data);
}
