"use server";

import { signOut } from "@/auth";
import { actionError, type ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { leaveOrganization } from "@/modules/member-exit/member-exit.service";

/**
 * Il membro lascia l'azienda. Passa anche da `/bloccato` (azienda bloccata, sospesa o in cancellazione), quindi
 * `allowLocked` e `allowDeleting`. Se riesce chiude la sessione (come il logout) e porta a /login?uscito=1;
 * altrimenti restituisce l'errore da mostrare.
 */
export async function leaveOrganizationAction(input: {
  confirmEmail: string;
  password?: string;
  code?: string;
  exportConfirmed: boolean;
  skipExport: boolean;
}): Promise<ActionResult> {
  let redirectTo: string;
  try {
    const actor = await requireUser({ allowLocked: true, allowDeleting: true });
    redirectTo = (await leaveOrganization(actor, input)).redirectTo;
  } catch (error) {
    return actionError(error);
  }
  // Fuori dal try: signOut lancia il redirect.
  await signOut({ redirectTo });
  return { ok: true };
}
