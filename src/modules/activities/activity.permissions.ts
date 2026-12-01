import type { AuthUser } from "@/lib/permissions";

/**
 * Le attività sono personali: nessuna chiave di modulo (come i token API),
 * basta essere autenticati. Solo il proprietario le vede e le modifica, senza
 * bypass per owner/admin. Il repository filtra già per `ownerId`; questo è il
 * controllo esplicito sul singolo record.
 */
export function canAccessActivity(actor: AuthUser, activity: { ownerId: string }): boolean {
  return activity.ownerId === actor.id;
}
