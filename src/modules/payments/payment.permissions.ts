import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Pagamenti (dati economici): gestione con livello "manage" sul modulo. */
export function canManagePayments(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "payments", "manage");
}

/** Lettura: livello "read" (default member = "none", escluso come oggi). */
export function canReadPayments(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "payments", "read");
}
