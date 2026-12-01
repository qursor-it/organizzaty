import { hasModuleAccess, type AuthUser } from "@/lib/permissions";

/**
 * Forma minima di una cartella file per valutarne la visibilità. Predicati puri,
 * stessa semantica delle cartelle note (vedi note-folder.permissions.ts): il
 * "creatore" è `createdById`.
 */
export interface FileFolderVisibility {
  createdById: string;
  isPublic: boolean;
  allowedViewerIds: string[];
}

/** Creazione/rinomina cartelle: livello "write" sul modulo. */
export function canCreateFileFolder(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "file_folders", "write");
}

export function canRenameFileFolder(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "file_folders", "write");
}

/** Spostare/riordinare cartelle (drag&drop): come rinominare, stesso livello. */
export function canMoveFileFolder(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "file_folders", "write");
}

/** Eliminazione: solo il creatore o chi ha "manage". */
export function canDeleteFileFolder(
  actor: AuthUser,
  folder: { createdById: string },
): boolean {
  return folder.createdById === actor.id || hasModuleAccess(actor, "file_folders", "manage");
}

/**
 * Visibilità/lettura di una cartella: pubblica, creatore, o utente autorizzato.
 * **Privacy vera**: nessun bypass owner/admin/manage (come le cartelle note).
 * NB: la raggiungibilità effettiva richiede anche che tutti gli antenati siano
 * visibili — vedi listFileFolders (pruning degli orfani).
 */
export function canViewFileFolder(
  actor: AuthUser,
  folder: FileFolderVisibility,
): boolean {
  return (
    folder.isPublic ||
    folder.createdById === actor.id ||
    folder.allowedViewerIds.includes(actor.id)
  );
}

/** Solo il creatore decide con chi è condivisa la cartella (o se renderla pubblica). */
export function canSetFileFolderVisibility(
  actor: AuthUser,
  folder: FileFolderVisibility,
): boolean {
  return folder.createdById === actor.id;
}
