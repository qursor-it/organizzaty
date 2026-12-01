import { type AuthUser, hasModuleAccess, isOwner } from "@/lib/permissions";

/** Lettura: tutti i ruoli. Modifica: livello "manage" sul modulo (vedi feature 00). */
export function canEditSettings(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "settings", "manage");
}

/**
 * "Esporta i dati": solo l'owner. L'archivio contiene tutto il
 * database, compresi dati economici e utenti, oltre a quello che le
 * impostazioni fanno gestire a un admin.
 */
export function canExportData(actor: AuthUser): boolean {
  return isOwner(actor);
}

/**
 * Spegnere e riaccendere i moduli (scheda «Moduli»): solo l'owner. Toglie
 * funzioni a tutta l'azienda, admin compresi: è una decisione di chi la possiede.
 */
export function canManageModules(actor: AuthUser): boolean {
  return isOwner(actor);
}
