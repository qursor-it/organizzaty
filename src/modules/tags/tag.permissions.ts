import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Creazione/modifica/eliminazione tag e associazioni: livello "manage" sul modulo. */
export function canManageTags(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "tags", "manage");
}

export function canReadTags(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "tags", "read");
}
