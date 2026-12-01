import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Tutte le operazioni sui soldi (conti e movimenti): livello "manage" sul modulo. */
export function canManageMoney(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "money", "manage");
}

/** Lettura (es. liste conti per form): livello "read" (default member = "none"). */
export function canReadMoney(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "money", "read");
}
