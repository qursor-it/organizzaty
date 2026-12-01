import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Costi fissi (dati economici): lettura e gestione col livello "manage" sul modulo. */
export function canManageFixedCosts(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "fixed_costs", "manage");
}
