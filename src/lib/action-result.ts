import { messageFromError, OrganizationLockedError } from "@/lib/errors";

/**
 * Esito di una server action che il chiamante deve poter mostrare.
 *
 * In una build di produzione Next nasconde il messaggio di un errore LANCIATO
 * da una server action: al client arriva un testo generico. Per far arrivare
 * all'utente "File troppo grande" o "Spazio su disco esaurito", l'azione deve
 * RESTITUIRE l'errore, non lanciarlo.
 */
export type ActionResult = { ok: true } | { ok: false; error: string; code?: string };

/** Indirizzo della pagina a cui si manda chi lavora in un'azienda bloccata. */
export const LOCKED_PAGE_PATH = "/dashboard/bloccato";

/**
 * Fallimento con il messaggio sicuro da mostrare (vedi `messageFromError`). Se l'azienda e'
 * bloccata porta anche `code` ("ORGANIZATION_LOCKED", "ORGANIZATION_SUSPENDED" o
 * "ORGANIZATION_DELETING"): il client lo riconosce con `isOrganizationLockedResult` e porta
 * l'utente alla pagina di blocco.
 */
export function actionError(error: unknown): { ok: false; error: string; code?: string } {
  const result: { ok: false; error: string; code?: string } = { ok: false, error: messageFromError(error) };
  if (error instanceof OrganizationLockedError) result.code = error.code;
  return result;
}

/** L'esito dice che l'azienda e' bloccata (prova finita, sospesa o in cancellazione). */
export function isOrganizationLockedResult(result: { ok: boolean; code?: string }): boolean {
  return !result.ok && (result.code === "ORGANIZATION_LOCKED" || result.code === "ORGANIZATION_SUSPENDED" || result.code === "ORGANIZATION_DELETING");
}
