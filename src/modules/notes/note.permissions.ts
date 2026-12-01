import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/**
 * Forma minima di una nota per valutare la visibilità. Predicati puri (nessun
 * accesso al DB) così da poter essere riusati sia dal service/repository sia dal
 * layer di autorizzazione collaborativo (src/lib/collab/authorize.ts), che
 * costruisce questa forma dalle colonne del parent — garantendo parità di regola
 * tra mutation REST/Server Action e editing realtime.
 */
export interface NoteVisibility {
  authorId: string;
  isPublic: boolean;
  allowedViewerIds: string[];
}

/** Lettura del modulo note (es. cercare note da collegare con `[[`). */
export function canReadNotes(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "notes", "read");
}

/** Creazione note: livello "write" sul modulo (feature 11). */
export function canCreateNotes(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "notes", "write");
}

/**
 * Visibilità/lettura di una nota: pubblica, oppure autore, oppure utente esplicitamente
 * autorizzato. **Privacy vera**: nessun bypass owner/admin/manage — una nota privata è
 * visibile SOLO al creatore e agli utenti scelti.
 */
export function canViewNote(actor: AuthUser, note: NoteVisibility): boolean {
  return (
    note.isPublic ||
    note.authorId === actor.id ||
    note.allowedViewerIds.includes(actor.id)
  );
}

/**
 * Modifica/cancellazione: l'autore, un utente autorizzato (accesso condiviso =
 * co-editing read-write), oppure — solo sulle note pubbliche — chi ha "manage" sul
 * modulo. Su una nota privata "manage" non entra (non la vede: privacy vera).
 * Implica sempre `canViewNote`.
 */
export function canEditNote(actor: AuthUser, note: NoteVisibility): boolean {
  return (
    note.authorId === actor.id ||
    note.allowedViewerIds.includes(actor.id) ||
    (note.isPublic && hasModuleAccess(actor, "notes", "manage"))
  );
}

/** Solo il creatore decide con chi è condivisa la nota (o se renderla pubblica). */
export function canSetNoteVisibility(actor: AuthUser, note: NoteVisibility): boolean {
  return note.authorId === actor.id;
}
