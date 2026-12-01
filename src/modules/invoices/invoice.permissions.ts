import { type AuthUser, hasModuleAccess, isOwner } from "@/lib/permissions";

/** Fatture: dati economici. Gestione: livello "manage" sul modulo. */
export function canManageInvoices(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "invoices", "manage");
}

/** Lettura: livello "read" (default member = "none", escluso come oggi). */
export function canReadInvoices(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "invoices", "read");
}

/** Cambio di modalità di fatturazione e numerazione dell'azienda: solo l'owner. */
export function canChangeInvoicingMode(actor: AuthUser): boolean {
  return isOwner(actor) && hasModuleAccess(actor, "settings", "manage");
}
