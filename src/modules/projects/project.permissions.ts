import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Creazione/modifica progetti: livello "manage" sul modulo. */
export function canManageProjects(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "projects", "manage");
}

export function canReadProjects(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "projects", "read");
}
