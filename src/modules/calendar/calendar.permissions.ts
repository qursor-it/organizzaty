import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Vedere il calendario: livello "read" sul modulo. */
export function canReadCalendar(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "calendar", "read");
}

/** Creazione/modifica eventi: livello "write" sul modulo (feature 10). */
export function canManageCalendar(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "calendar", "write");
}

/** Cancellazione: chi ha "manage" oppure l'autore dell'evento. */
export function canDeleteEvent(
  actor: AuthUser,
  createdById: string | null,
): boolean {
  return hasModuleAccess(actor, "calendar", "manage") || createdById === actor.id;
}
