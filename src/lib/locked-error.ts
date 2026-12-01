import { BLOCKED_MESSAGES } from "@/lib/errors";

/**
 * Riconosce, lato client, un `OrganizationLockedError` arrivato a un error boundary.
 * In sviluppo il nome e il messaggio sopravvivono; in produzione Next sostituisce un errore
 * lanciato da un server component con uno generico (solo `digest`), quindi li' non si
 * riconosce. Per questo `app/dashboard/error.tsx` davanti a ogni errore non riconosciuto
 * chiede al server lo stato dell'azienda (`isOrganizationLockedAction`): nella navigazione
 * lato client il layout non si riesegue e il suo `redirect` non scatta.
 */
export function isOrganizationLockedError(error: { name?: string; message?: string }): boolean {
  if (error.name === "OrganizationLockedError") return true;
  return Object.values(BLOCKED_MESSAGES).some((message) => error.message === message);
}
