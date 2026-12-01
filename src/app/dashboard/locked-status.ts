"use server";

import { getCurrentUser } from "@/lib/auth";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";

/**
 * Dice all'error boundary della dashboard se l'azienda e' bloccata. In produzione l'errore
 * lanciato da un server component arriva al client senza nome ne' messaggio (solo `digest`),
 * e nella navigazione lato client il layout non si riesegue: senza questa lettura l'utente
 * vedrebbe "Qualcosa non ha funzionato" invece della pagina di blocco. Non usa `requireUser`
 * (lancerebbe proprio l'errore che si vuole spiegare) e non scrive niente.
 */
export async function isOrganizationLockedAction(): Promise<boolean> {
  const actor = await getCurrentUser();
  if (!actor) return false;
  return !(await getEntitlements(actor.organizationId)).writable;
}
