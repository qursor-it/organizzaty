import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/**
 * Permessi della console interna delle condivisioni esterne. Le pagine
 * pubbliche (/s/<token>) non usano questi predicati: chi arriva dal link non è
 * un utente: è autorizzato dal token firmato di sblocco (src/lib/auth/share-access.ts).
 */

/** Creazione/modifica/revoca di una condivisione e gestione dei file ricevuti. */
export function canManageFileShares(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "file_shares", "manage");
}

/** Consultazione dell'elenco condivisioni e dell'inbox "Ricevuti". */
export function canReadFileShares(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "file_shares", "read");
}
