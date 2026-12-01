import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Incassi ricorrenti (dati economici): lettura e gestione col livello "manage" sul modulo. */
export function canManageRecurringIncomes(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "recurring_incomes", "manage");
}
