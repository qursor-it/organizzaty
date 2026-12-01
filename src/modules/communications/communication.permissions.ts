import { hasModuleAccess, type AuthUser } from "@/lib/permissions";

/** Leggere/registrare comunicazioni: livello "write" sul modulo. */
export function canAccessCommunications(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "communications", "write");
}

/**
 * L'autore può modificare la propria comunicazione; chi ha "manage" qualsiasi.
 * Stessa policy del campo collaborativo `communication.body` nel registro
 * (`itemPolicy: "creatorOrManage"`, vedi src/lib/collab/registry.ts): questa
 * funzione e l'autorizzazione del sidecar per l'editor del corpo devono
 * restare d'accordo, altrimenti l'utente potrebbe modificare subject/kind/…
 * ma non il corpo (o viceversa).
 */
export function canEditCommunication(
  actor: AuthUser,
  createdById: string | null,
): boolean {
  return hasModuleAccess(actor, "communications", "manage") || createdById === actor.id;
}

/** Cancellazione: stessa regola di `canEditCommunication` (autore o "manage"). */
export function canDeleteCommunication(
  actor: AuthUser,
  createdById: string | null,
): boolean {
  return canEditCommunication(actor, createdById);
}
