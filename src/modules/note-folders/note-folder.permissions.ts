import { hasModuleAccess, type AuthUser } from "@/lib/permissions";

/**
 * Forma minima di una cartella per valutarne la visibilità. Predicati puri,
 * stessa semantica di NoteVisibility (vedi note.permissions.ts): il "creatore" è
 * `createdById`.
 */
export interface NoteFolderVisibility {
  createdById: string;
  isPublic: boolean;
  allowedViewerIds: string[];
}

/** Creazione/rinomina cartelle: livello "write" sul modulo. */
export function canCreateNoteFolder(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "note_folders", "write");
}

export function canRenameNoteFolder(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "note_folders", "write");
}

/** Spostare/riordinare cartelle (drag&drop): come rinominare, stesso livello. */
export function canMoveNoteFolder(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "note_folders", "write");
}

/** Eliminazione: solo il creatore o chi ha "manage". */
export function canDeleteNoteFolder(
  actor: AuthUser,
  folder: { createdById: string },
): boolean {
  return folder.createdById === actor.id || hasModuleAccess(actor, "note_folders", "manage");
}

/**
 * Visibilità/lettura di una cartella: pubblica, creatore, o utente autorizzato.
 * **Privacy vera**: nessun bypass owner/admin/manage (come le note). NB: la
 * raggiungibilità effettiva richiede anche che tutti gli antenati siano visibili
 * — vedi listNoteFolders (pruning degli orfani).
 */
export function canViewNoteFolder(
  actor: AuthUser,
  folder: NoteFolderVisibility,
): boolean {
  return (
    folder.isPublic ||
    folder.createdById === actor.id ||
    folder.allowedViewerIds.includes(actor.id)
  );
}

/** Solo il creatore decide con chi è condivisa la cartella (o se renderla pubblica). */
export function canSetNoteFolderVisibility(
  actor: AuthUser,
  folder: NoteFolderVisibility,
): boolean {
  return folder.createdById === actor.id;
}
