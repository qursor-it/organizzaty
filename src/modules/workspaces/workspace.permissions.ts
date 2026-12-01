import { canAccessItem, hasModuleAccess, type AuthUser } from "@/lib/permissions";

export function canCreateWorkspace(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "workspaces", "write");
}

/**
 * Modifica di un workspace: livello "write" sul modulo, ma un workspace
 * privato resta visibile/modificabile solo al proprio creatore, oltre a chi
 * ha "manage" (owner/admin per default — bypassa sempre la privacy, come in
 * tutti i moduli, vedi canAccessItem). Prima di questa modifica un workspace
 * privato era inaccessibile anche a owner/admin.
 */
export function canEditWorkspace(
  actor: AuthUser,
  ws: { createdById: string; isPrivate: boolean },
): boolean {
  return canAccessItem(
    actor,
    "workspaces",
    { ownerId: ws.createdById, isPrivate: ws.isPrivate },
    "write",
  );
}

/** Eliminazione: il creatore oppure chi ha "manage" sul modulo. */
export function canDeleteWorkspace(
  actor: AuthUser,
  ws: { createdById: string },
): boolean {
  return ws.createdById === actor.id || hasModuleAccess(actor, "workspaces", "manage");
}
