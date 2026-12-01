import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Creazione/modifica/archiviazione clienti: livello "manage" sul modulo. */
export function canManageClients(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "clients", "manage");
}

export function canReadClients(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "clients", "read");
}
