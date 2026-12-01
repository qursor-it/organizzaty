import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Spese e categorie (dati economici): livello "manage" sul modulo. */
export function canManageExpenses(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "expenses", "manage");
}

/** Lettura (es. liste categorie per form): livello "read" (default member = "none"). */
export function canReadExpenses(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "expenses", "read");
}
