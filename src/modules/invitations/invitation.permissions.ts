import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import {
  canChangeRole,
  canManageModuleAccess,
  canManageUsers,
} from "@/modules/users/user.permissions";

/**
 * Permessi degli inviti: stesse regole della gestione utenti, perche' un invito e' un utente
 * che non esiste ancora.
 *   - creare, rinviare, revocare ed elencare: chi gestisce gli utenti (`canManageUsers`);
 *   - un ruolo diverso da `member`: solo chi puo' cambiare i ruoli (`canChangeRole`), come
 *     la creazione con password (`createUserWithPassword`, solo owner): altrimenti un admin si farebbe un secondo owner passando dall'invito;
 *   - permessi per modulo: solo chi puo' oggi modificarli (`canManageModuleAccess`, cioe' l'owner,
 *     come `updateModuleAccess`). Un admin non da' nessun livello, quindi nemmeno uno che non ha.
 *
 * Valgono anche per il rinvio: in un'azienda senza SMTP il rinvio mostra il link, e chi ha il
 * link di un invito da owner diventa owner.
 */
export function canManageInvitations(actor: AuthUser): boolean {
  return canManageUsers(actor);
}

export function canGrantRole(actor: AuthUser, role: Role): boolean {
  return role === Role.member || canChangeRole(actor);
}

export function canGrantModuleAccess(actor: AuthUser, grants: readonly unknown[]): boolean {
  return grants.length === 0 || canManageModuleAccess(actor);
}
