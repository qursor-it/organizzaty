import { OrganizationLockedError } from "@/lib/errors";
import { getDeletion, getSubscriptionStatus } from "@/modules/org-deletion/org-deletion.repository";

/**
 * Il cancello della Partenza (C2): se la cancellazione dell'azienda e' partita (`startedAt` scritto) un'esportazione
 * non si avvia piu'. Legge `OrganizationDeletion` direttamente, mai le entitlement in cache 15 secondi: la Partenza
 * scrive `startedAt` prima di cercare i job vivi, quindi o lei vede il job o il job vede `startedAt`.
 */
export async function assertDeletionNotStarted(organizationId: string): Promise<void> {
  const deletion = await getDeletion(organizationId);
  if (deletion?.startedAt) throw new OrganizationLockedError("deleting", null);
  // Fallisce chiuso come la guardia: un'azienda in `deleting` senza la sua riga non esporta (locked e suspended invece si').
  if (!deletion && (await getSubscriptionStatus(organizationId)) === "deleting") throw new OrganizationLockedError("deleting", null);
}

export const DELETION_STARTED_MESSAGE = "La cancellazione dell'azienda è iniziata: l'esportazione non è più possibile.";
