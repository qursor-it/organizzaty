import { type AuthUser, hasModuleAccess, isOwner } from "@/lib/permissions";
import { canReadQuotes } from "@/modules/quotes/quote.permissions";

/**
 * Permessi del modulo utenti (vedi docs/roadmap/v1/done/01-autenticazione.md).
 *   - Gestione utenti (invito, attivazione): livello "write" sul modulo
 *   - Cambio ruolo e griglia permessi per-modulo altrui: SOLO owner, sempre,
 *     a prescindere da qualunque riga in UserModuleAccess — il livello
 *     "manage" sul modulo "users" non è mai assegnabile via UI (vedi
 *     updateModuleAccessAction) per evitare che un admin possa auto-
 *     concedersi accesso completo ad ogni altro modulo tramite la stessa
 *     griglia che dovrebbe limitarlo.
 *   - Lista utenti: livello "read" sul modulo
 *   - Profilo proprio: tutti; profilo altrui: livello "write" sul modulo
 */

export function canManageUsers(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "users", "write");
}

/**
 * Owner-only, ma sempre dentro il modulo: se il modulo utenti nega anche
 * all'owner, il passe-partout non deve riaprirlo.
 */
function isOwnerWithUsers(actor: AuthUser): boolean {
  return isOwner(actor) && hasModuleAccess(actor, "users", "manage");
}

export function canChangeRole(actor: AuthUser): boolean {
  return isOwnerWithUsers(actor);
}

/** Modificare i livelli di accesso per-modulo di un altro utente: solo owner. */
export function canManageModuleAccess(actor: AuthUser): boolean {
  return isOwnerWithUsers(actor);
}

export function canListUsers(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "users", "read");
}

export function canEditProfileOf(actor: AuthUser, targetUserId: string): boolean {
  return actor.id === targetUserId || hasModuleAccess(actor, "users", "write");
}

/**
 * Vedere la firma di un utente: lui stesso e chi ne gestisce il profilo, più
 * chi legge i preventivi — l'anteprima di un preventivo mostra la firma del
 * suo emittente, che può essere un collega.
 */
export function canViewSignatureOf(actor: AuthUser, targetUserId: string): boolean {
  return canEditProfileOf(actor, targetUserId) || canReadQuotes(actor);
}

/**
 * Creare/riallineare il service account delle integrazioni: solo owner, come
 * l'emissione dei suoi token (createConnectorToken) — intesta un utente coi
 * permessi propri, quindi equivale a un cambio di permessi.
 */
export function canManageServiceAccount(actor: AuthUser): boolean {
  return isOwnerWithUsers(actor);
}
