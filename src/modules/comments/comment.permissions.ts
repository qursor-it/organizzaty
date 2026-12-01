import { hasModuleAccess, type AuthUser } from "@/lib/permissions";

/** Leggere i commenti: livello "read" sul modulo (bastano per vederli, non per scriverne). */
export function canReadComments(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "comments", "read");
}

/** Scrivere commenti: livello "write" sul modulo. */
export function canComment(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "comments", "write");
}

/**
 * L'autore può cancellare il proprio commento; chi ha "manage" qualsiasi.
 * Non è un caso di privacy (vedi canAccessItem/OwnableItem, riservato a item
 * davvero privati come Task/Workspace): qui l'item resta visibile a tutti,
 * solo la cancellazione è ristretta a autore-o-manage.
 */
export function canDeleteComment(actor: AuthUser, authorId: string | null): boolean {
  return hasModuleAccess(actor, "comments", "manage") || authorId === actor.id;
}
