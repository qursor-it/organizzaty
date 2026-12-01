import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Creazione/modifica/conversione lead: livello "manage" sul modulo. */
export function canManageLeads(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "leads", "manage");
}

export function canReadLeads(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "leads", "read");
}
