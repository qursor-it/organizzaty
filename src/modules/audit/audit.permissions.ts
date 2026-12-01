import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Lettura dell'audit log: livello "read" sul modulo (feature 13). */
export function canReadAudit(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "audit", "read");
}
