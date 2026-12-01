import { PermissionDeniedError } from "@/lib/errors";
import { type AuthUser, isOwner } from "@/lib/permissions";

/**
 * Esportare l'azienda: solo l'owner. L'archivio contiene tutti i dati
 * dell'azienda, economici e di persone comprese, e un ripristino altrove.
 */
export function canExportOrganization(actor: AuthUser): boolean {
  return isOwner(actor);
}

/**
 * Avviare e scaricare l'esportazione e' un gesto della sessione: un token API
 * (e quindi il connettore MCP) non porta fuori tutti i dati dell'azienda.
 */
export function isSessionActor(actor: AuthUser): boolean {
  return actor.via === "ui";
}

/** L'unica fonte del rifiuto ai token: la chiamano i service e le rotte. */
export function requireSessionActor(actor: AuthUser): void {
  if (!isSessionActor(actor)) {
    throw new PermissionDeniedError("L'esportazione dell'azienda si fa solo dall'app, non con un token");
  }
}
