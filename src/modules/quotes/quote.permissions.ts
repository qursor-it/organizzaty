import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Creazione/modifica/stato/PDF preventivi: livello "manage" sul modulo. */
export function canManageQuotes(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "quotes", "manage");
}

export function canReadQuotes(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "quotes", "read");
}
