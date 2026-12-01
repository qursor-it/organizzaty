import { hasModuleAccess, isOwner, type AuthUser } from "@/lib/permissions";

export function canManageEmailAccounts(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "email_accounts", "write");
}

export function canSyncEmail(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "email_accounts", "read");
}

// Le regole owner-only passano comunque dal modulo: se il modulo nega anche
// all'owner, il passe-partout non deve riaprirlo.

export function canManageOwnEmailAccount(actor: AuthUser, accountUserId: string): boolean {
  return canManageEmailAccounts(actor) && (isOwner(actor) || actor.id === accountUserId);
}

/** Sync globale di tutte le caselle, lanciata da un cron esterno: solo owner. */
export function canSyncAllEmail(actor: AuthUser): boolean {
  return isOwner(actor) && canSyncEmail(actor);
}
