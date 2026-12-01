"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { cancelOrganizationDeletion } from "@/modules/org-deletion/org-deletion.service";

/** "Annulla la cancellazione" dalla pagina di blocco. Passa `allowDeleting`: l'azienda e' in `deleting`. Se non si puo' (gia' iniziata) la pagina mostra lo stato vero. */
export async function cancelDeletionAction(): Promise<void> {
  const actor = await requireUser({ allowDeleting: true });
  try {
    await cancelOrganizationDeletion(actor);
  } catch (error) {
    console.error("[bloccato] annullo non riuscito:", error instanceof Error ? error.name : error);
    redirect("/bloccato?annullo=errore");
  }
  redirect("/dashboard");
}
