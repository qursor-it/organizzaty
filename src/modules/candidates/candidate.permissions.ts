import { type AuthUser, hasModuleAccess } from "@/lib/permissions";
import type { RatingRow } from "./candidate.types";

export function canReadCandidates(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "candidates", "read");
}

/** Creare e modificare candidati e colloqui, e votare. */
export function canWriteCandidates(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "candidates", "write");
}

/** Eliminare candidati e colloqui. */
export function canManageCandidates(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "candidates", "manage");
}

/**
 * I voti degli altri su un colloquio: chi può votare li vede solo dopo aver
 * dato il suo, per non farsi influenzare. Chi non vota (sola lettura) li vede
 * subito: non ha un giudizio da proteggere.
 */
export function ratingsVisibleTo(
  actor: AuthUser,
  ratings: Pick<RatingRow, "userId">[],
): boolean {
  if (!canWriteCandidates(actor)) return true;
  return ratings.some((r) => r.userId === actor.id);
}
