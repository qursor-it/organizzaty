import { isAdmin, isOwner, type AuthUser } from "@/lib/permissions";

/** Attiva e revoca il consenso: solo l'owner (scelta 5). */
export function canManageSupportAccess(actor: AuthUser): boolean {
  return isOwner(actor);
}

/** Vede lo stato del consenso e gli ingressi: owner e admin. */
export function canViewSupportAccess(actor: AuthUser): boolean {
  return isOwner(actor) || isAdmin(actor);
}
