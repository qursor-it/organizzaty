import type { AuthUser } from "@/lib/permissions";

/**
 * Le notifiche sono un dato personale (ogni utente vede solo le proprie,
 * scoping su `userId` nel service/repository): nessun MODULE_KEY dedicato,
 * il gate è semplicemente "utente autenticato e attivo".
 */
export function canUseNotifications(actor: AuthUser): boolean {
  return actor.isActive;
}
