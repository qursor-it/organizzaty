import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError, UnauthorizedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/access-control/core";

/**
 * Helper base di autorizzazione.
 *
 * La matrice ruoli è in docs/ARCHITECTURE.md. La logica specifica di ogni
 * modulo vive nel rispettivo `*.permissions.ts`; qui stanno i predicati
 * trasversali sui ruoli, più una facciata sottile sull'autorizzazione
 * granulare per modulo/item (vedi src/lib/access-control/).
 */

export const ROLES = [Role.owner, Role.admin, Role.member] as const;

export type { AuthUser, OwnableItem } from "@/lib/access-control/core";
export {
  assertCanAccessItem,
  canAccessItem,
  hasModuleAccess,
  LEVEL_RANK,
} from "@/lib/access-control/core";
export { MODULE_KEYS, moduleKeySchema, type ModuleKey } from "@/lib/access-control/modules";

export function isOwner(user: AuthUser): boolean {
  return user.role === Role.owner;
}

export function isAdmin(user: AuthUser): boolean {
  return user.role === Role.admin;
}

/**
 * Garantisce che l'utente sia autenticato e attivo, altrimenti lancia.
 * Un utente disattivato non accede.
 */
export function requireActiveUser(user: AuthUser | null | undefined): AuthUser {
  if (!user) throw new UnauthorizedError();
  if (!user.isActive) throw new UnauthorizedError("Utente disattivato");
  return user;
}

/** Lancia PermissionDeniedError se la condizione non è soddisfatta. */
export function requirePermission(allowed: boolean, message?: string): void {
  if (!allowed) throw new PermissionDeniedError(message);
}
